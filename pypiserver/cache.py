"""Process-local package indexes for the optional watchdog backend."""

import logging
import os
import random
import threading
import time
import typing as t
from collections.abc import Mapping
from functools import cached_property
from pathlib import Path

from ._digests import DigestCache
from ._metrics import metrics

try:
    from watchdog.version import VERSION_MAJOR

    ENABLE_CACHING = VERSION_MAJOR >= 6
except ImportError:
    ENABLE_CACHING = False

if t.TYPE_CHECKING:
    from pypiserver.core import PkgFile


log = logging.getLogger(__name__)
_Value = t.TypeVar("_Value")


class _Index(Mapping[str, _Value]):
    """One immutable base and a bounded change set, never a chain of snapshots."""

    def __init__(self, base: dict[str, _Value]):
        self.base = base
        self.changes: dict[str, _Value | None] = {}
        self.size = len(base)
        self.edits = 0

    def __len__(self) -> int:
        return self.size

    def __getitem__(self, key: str) -> _Value:
        if key not in self.changes:
            return self.base[key]
        value = self.changes[key]
        if value is None:
            raise KeyError(key)
        return value

    def __iter__(self) -> t.Iterator[str]:
        if not self.changes:
            yield from self.base
            return
        for key in self.base:
            if key not in self.changes or self.changes[key] is not None:
                yield key
        for key in self.changes:
            if key not in self.base:
                yield key

    def _merged(self) -> dict[str, _Value]:
        result = self.base.copy()
        for key, value in self.changes.items():
            if value is None:
                del result[key]
            else:
                result[key] = value
        return result

    def updated(
        self, changes: dict[str, _Value | None], *, edits: int
    ) -> "_Index[_Value]":
        result = _Index(self.base)
        # Count files, not keys: a single project may lose many releases.
        result.edits = self.edits + edits
        result.changes = self.changes.copy()
        result.size = self.size
        for key, value in changes.items():
            result.size += (value is not None) - (key in self)
            if value is None and key not in self.base:
                result.changes.pop(key, None)
            else:
                result.changes[key] = value
        if not result.changes:
            result.edits = 0
        elif result.edits > 1024:
            return _Index(result._merged())
        return result


class PackageListing:
    incremental = os.name == "posix"
    flat = True
    needs_order = False
    dirty_dirs: frozenset[str] | None = frozenset()

    def __init__(self, packages: t.Iterable["PkgFile"] = ()) -> None:
        self.packages = list(packages)
        # Unlike revision, the archive order token never survives an edit.
        self.file_revision = object()

    def __len__(self) -> int:
        return len(self.files) if self.needs_order else len(self.packages)

    def __iter__(self) -> t.Iterator["PkgFile"]:
        if self.needs_order:
            return iter(self.files.values())
        return iter(self.packages)

    @cached_property
    def revision(self) -> object:
        # A page can retain this token without retaining an obsolete listing.
        return object()

    @cached_property
    def projects(self) -> _Index[list["PkgFile"]]:
        projects: dict[str, list[PkgFile]] = {}
        for pkg in self:
            projects.setdefault(pkg.pkgname_norm, []).append(pkg)
        return _Index(projects)

    @cached_property
    def files(self) -> _Index["PkgFile"]:
        files: dict[str, PkgFile] = {}
        for pkg in self:
            if pkg.relfn_unix is not None:
                files.setdefault(pkg.relfn_unix, pkg)
        return _Index(files)


class _Directory:
    def __init__(self, digests: DigestCache) -> None:
        self.lock = threading.Lock()
        self.listing: PackageListing | None = None
        self.digests = digests
        self.changed_dirs: set[str] = set()
        self.changed_files: set[str] = set()
        self.watch = None
        self.emitter = None
        self.full_events = False
        # Watchdog drops inotify overflow records. Stagger reconciliation
        # across workers so missed events cannot leave a permanent snapshot.
        self.renew_at = time.monotonic() + random.uniform(600, 900)

    def invalidate(self):
        with self.lock:
            self.listing = None
            self.changed_files.clear()

    def changed(self, path: str) -> None:
        with self.lock:
            if self.listing is not None:
                self.changed_files.add(path)
                if len(self.changed_files) > 1024:
                    self.listing = None
                    self.changed_files.clear()

    def dispatch(self, event):
        if event.is_directory:
            # Inotify attaches a watch and synthesizes child events on mkdir,
            # but not on moves into the tree. Only full events distinguish them.
            if self.full_events and event.event_type == "created":
                return
            if event.src_path:
                self.changed_dirs.add(event.src_path)
            if event.dest_path:
                self.changed_dirs.add(event.dest_path)
            self.invalidate()
            return
        for path in (event.src_path, event.dest_path):
            if path:
                self.digests.invalidate(path)
                self.changed(path)


class _Worker:
    def __init__(self):
        self.observer = None
        self.directories: dict[str, _Directory] = {}
        self.watch_lock = threading.Lock()
        self.digests = DigestCache()

    def _current(self, root: str) -> _Directory | None:
        directory = self.directories.get(root)
        observer = self.observer
        if (
            directory is not None
            and observer is not None
            and not directory.changed_dirs
            and time.monotonic() < directory.renew_at
            and observer.is_alive()
            and directory.emitter.is_alive()
        ):
            return directory
        return None

    def watch(self, root: str) -> _Directory:
        if directory := self._current(root):
            return directory

        # watchdog defines thread classes at import time. Import it only
        # after Gunicorn has forked and patched threading for gevent.
        from watchdog import events
        from watchdog.observers import Observer

        with self.watch_lock:
            if directory := self._current(root):
                return directory
            if self.observer is not None and not self.observer.is_alive():
                if metrics is not None:
                    metrics.add("watcher_errors")
                log.warning("Restarting stopped package observer")
                self.observer.stop()
                self.directories.clear()
                self.observer = None
            directory = self.directories.pop(root, None)
            if directory is not None:
                if not directory.emitter.is_alive():
                    if metrics is not None:
                        metrics.add("watcher_errors")
                    log.warning("Restarting stopped package watch: %s", root)
                self.observer.unschedule(directory.watch)
                if directory.changed_dirs:
                    self.digests.invalidate_directories(directory.changed_dirs)
            directory = _Directory(self.digests)
            if not os.path.isdir(root):
                return directory
            directory.full_events = (
                Observer.__module__ == "watchdog.observers.inotify"
            )
            try:
                if self.observer is None:
                    observer = (
                        Observer(generate_full_events=True)
                        if directory.full_events
                        else Observer()
                    )
                    observer.start()
                    self.observer = observer
                directory.watch = self.observer.schedule(
                    directory,
                    root,
                    recursive=True,
                    event_filter=[
                        events.DirCreatedEvent,
                        events.DirDeletedEvent,
                        events.DirMovedEvent,
                        events.FileCreatedEvent,
                        events.FileDeletedEvent,
                        events.FileModifiedEvent,
                        events.FileMovedEvent,
                    ],
                )
            except (OSError, RuntimeError):
                if metrics is not None:
                    metrics.add("watcher_errors")
                log.exception("Cannot watch package directory %s", root)
                raise
            directory.emitter = next(
                e for e in self.observer.emitters if e.watch == directory.watch
            )
            self.directories[root] = directory
            return directory


class CacheManager:
    def __init__(self):
        if not ENABLE_CACHING:
            raise RuntimeError(
                "Please install the extra cache requirements by running 'pip "
                "install pypiserver[cache]' to use the CachingFileBackend"
            )
        self._workers: dict[int, _Worker] = {}

    def _worker(self) -> _Worker:
        # Gunicorn can fork after app construction. Never acquire a lock or
        # use a watcher inherited from the parent, even after a warm preload.
        pid = os.getpid()
        try:
            return self._workers[pid]
        except KeyError:
            return self._workers.setdefault(pid, _Worker())

    def listdir(
        self,
        root: Path | str,
        impl_fn: t.Callable[[Path], t.Iterable["PkgFile"]],
        refresh: t.Callable[[Path, PackageListing, set[str]], PackageListing]
        | None = None,
        *,
        order: t.Callable[[Path, PackageListing], PackageListing] | None = None,
    ) -> PackageListing:
        directory = self._worker().watch(str(root))
        with directory.lock:
            changed = directory.changed_files
            if directory.listing is None or (
                changed
                and (refresh is None or not directory.listing.incremental)
            ):
                packages = impl_fn(Path(root))
                directory.listing = (
                    packages
                    if isinstance(packages, PackageListing)
                    else PackageListing(packages)
                )
            elif changed and refresh is not None:
                if metrics is not None:
                    start = time.monotonic()
                directory.listing = refresh(
                    Path(root), directory.listing, changed
                )
                if metrics is not None:
                    metrics.add("index_refreshes")
                    metrics.add(
                        "index_refresh_seconds", time.monotonic() - start
                    )
            changed.clear()
            if order is not None and directory.listing.needs_order:
                directory.listing = order(Path(root), directory.listing)
            return directory.listing

    def digest_file(
        self, fpath: str, hash_algo: str, impl_fn: t.Callable[[str, str], str]
    ) -> str:
        return self._worker().digests.get(fpath, hash_algo, impl_fn)

    def invalidate_file(self, path: Path | str) -> None:
        worker = self._worker()
        worker.digests.invalidate(str(path))
        for root, directory in tuple(worker.directories.items()):
            if Path(path).is_relative_to(root):
                directory.changed(str(path))

    def invalidate_root_cache(self, root: Path | str):
        directory = self._worker().directories.get(str(root))
        if directory is not None:
            directory.invalidate()

    def close(self):
        worker = self._workers.pop(os.getpid(), None)
        if worker is not None:
            if worker.observer is not None:
                worker.observer.stop()
                worker.observer.join()
            worker.digests.close()
