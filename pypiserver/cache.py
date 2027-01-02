"""Process-local package indexes for the optional watchdog backend."""

import errno
import logging
import os
import random
import sys
import threading
import time
import typing as t
from collections.abc import Mapping
from contextlib import contextmanager
from functools import cached_property
from pathlib import Path

from ._changes import Changes
from ._digests import DigestCache, gevent_patched
from ._metrics import metrics
from ._releases import ReleaseCache
from .pkg_helpers import YANKED_SUFFIX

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
        self.scan_revision = object()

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


def _scan(root, impl_fn):
    packages = impl_fn(Path(root))
    if isinstance(packages, PackageListing):
        return packages
    return PackageListing(packages)


class IndexBusy(TimeoutError):
    """Another request is already building this worker's package index."""


@contextmanager
def _index_lock(lock):
    # Bound the queue behind a slow scan without cancelling its owner.
    if not lock.acquire(timeout=0.5):
        raise IndexBusy("Package index is being refreshed")
    try:
        yield
    finally:
        lock.release()


class _Directory:
    def __init__(self, digests: DigestCache, changes: Changes | None) -> None:
        self.lock = threading.Lock()
        self.changes = changes
        self.cursor = b"", 0
        self.listing: PackageListing | None = None
        self.digests = digests
        self.changed_dirs: set[str] = set()
        self.changed_files: set[str] = set()
        # Other endpoints can consume file events before the next summary.
        # None means the reader needs a new baseline, not an empty delta.
        self.summary_changes: set[str] | None = None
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

    def record_summary_changes(self, root, old, new):
        dirty = self.summary_changes
        if dirty is None:
            return
        if not new.incremental or (new is not old and not new.needs_order):
            self.summary_changes = None  # Refresh fell back to a full scan.
            return
        prefix = len(os.path.join(root, ""))
        for path in self.changed_files:
            key = path[prefix:].removesuffix(YANKED_SUFFIX)
            pkg = new.files.get(key) or old.files.get(key)
            if pkg is not None:
                dirty.add(pkg.pkgname_norm)
        if len(dirty) > 1024:
            self.summary_changes = None

    def changed(self, path: str) -> None:
        with self.lock:
            if self.listing is not None:
                self.changed_files.add(path)
                if len(self.changed_files) > 1024:
                    self.listing = None
                    self.changed_files.clear()

    def sync(self) -> None:
        if self.changes is None:
            return
        try:
            self.cursor, valid = self.changes.read(
                self.cursor, self.changed_files
            )
        except OSError as exc:
            log.warning("Cannot read package notifications: %s", exc)
            valid = False
        if not valid:
            if self.listing is not None:
                self.digests.invalidate_directories(
                    {os.path.dirname(self.changes.prefix)}
                )
            self.listing = None
            self.changed_files.clear()
        else:
            for path in self.changed_files:
                self.digests.invalidate(path)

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
            if self.changes is not None:
                self.changes.publish()
            else:
                self.invalidate()
            return
        for path in (event.src_path, event.dest_path):
            if path:
                if self.changes is not None:
                    if not os.path.basename(path).startswith(".upload-"):
                        self.changes.publish(path)
                else:
                    self.digests.invalidate(path)
                    self.changed(path)


class _Worker:
    def __init__(self):
        self.observer = None
        self.directories: dict[str, _Directory] = {}
        self.watch_lock = threading.Lock()
        self.digests = DigestCache()
        self.releases = ReleaseCache()
        self.channels: dict[str, Changes | None] = {}
        self.shared = os.environ.get("PYPISERVER_CACHE_DIR")

    def channel(self, root: str) -> Changes | None:
        if not self.shared or not sys.platform.startswith("linux"):
            return None
        if root not in self.channels:
            try:
                directory = Path(self.shared).resolve()
                if directory.is_relative_to(root):
                    return None  # Watching the journal itself would feed back.
                channel = Changes(directory, root)
            except OSError as exc:
                log.warning("Using independent package watches: %s", exc)
                channel = None
            winner = self.channels.setdefault(root, channel)
            if channel is not None and channel is not winner:
                channel.file.close()
        return self.channels[root]

    def _current(self, root: str) -> _Directory | None:
        directory = self.directories.get(root)
        observer = self.observer
        if directory is None or time.monotonic() >= directory.renew_at:
            return None
        if directory.emitter is None:
            if directory.changes is None:
                return directory
            try:
                if not directory.changes.claim():
                    return directory
            except OSError:
                return None  # Retry under watch_lock or watch independently.
        elif (
            observer is not None
            and not directory.changed_dirs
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

        with _index_lock(self.watch_lock):
            if directory := self._current(root):
                return directory
            if self.observer is not None and not self.observer.is_alive():
                if metrics is not None:
                    metrics.add("watcher_errors")
                log.warning("Restarting stopped package observer")
                self.observer.stop()
                for watched in self.directories.values():
                    if watched.changes is not None:
                        watched.changes.release()
                self.directories.clear()
                self.observer = None
            directory = self.directories.pop(root, None)
            if directory is not None and directory.emitter is not None:
                if not directory.emitter.is_alive():
                    if metrics is not None:
                        metrics.add("watcher_errors")
                    log.warning("Restarting stopped package watch: %s", root)
                self.observer.unschedule(directory.watch)
                if directory.changed_dirs:
                    self.digests.invalidate_directories(directory.changed_dirs)
            changes = self.channel(root)
            directory = _Directory(self.digests, changes)
            if not os.path.isdir(root):
                if changes is not None:
                    changes.release()
                return directory
            if changes is not None:
                try:
                    if not changes.claim():
                        self.directories[root] = directory
                        return directory
                except OSError as exc:
                    log.warning("Cannot share package watch: %s", exc)
                    directory.changes = changes = None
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
            except (OSError, RuntimeError) as exc:
                if changes is not None:
                    changes.release()
                if metrics is not None:
                    metrics.add("watcher_errors")
                if isinstance(exc, OSError) and exc.errno in (
                    errno.ENOSPC,
                    errno.EMFILE,
                ):
                    log.warning(
                        "Watch limit reached; scanning %s: %s", root, exc
                    )
                    directory.changes = None
                    directory.renew_at = time.monotonic() + 30
                    self.directories[root] = directory
                    return directory
                log.exception("Cannot watch package directory %s", root)
                raise
            if changes is not None:
                # A new lease may have missed writes before registration.
                changes.publish()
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

    @property
    def releases(self) -> ReleaseCache:
        return self._worker().releases

    def listdir(
        self,
        root: Path | str,
        impl_fn: t.Callable[[Path], t.Iterable["PkgFile"]],
        refresh: t.Callable[[Path, PackageListing, set[str]], PackageListing]
        | None = None,
        *,
        order: t.Callable[[Path, PackageListing], PackageListing] | None = None,
        summary: list[set[str] | None] | None = None,
    ) -> PackageListing:
        directory = self._worker().watch(str(root))
        with _index_lock(directory.lock):
            if directory.emitter is None and directory.changes is None:
                directory.listing = None  # No active source of notifications.
            directory.sync()
            changed = directory.changed_files
            if directory.listing is None or (
                changed
                and (refresh is None or not directory.listing.incremental)
            ):
                directory.summary_changes = None
                if gevent_patched():
                    from gevent import get_hub

                    directory.listing = get_hub().threadpool.apply(
                        _scan, (root, impl_fn)
                    )
                else:
                    directory.listing = _scan(root, impl_fn)
                # A preload can reuse the same package objects after a lost
                # event. A full reconciliation must still invalidate metadata.
                directory.listing.scan_revision = object()
            elif changed and refresh is not None:
                if metrics is not None:
                    start = time.monotonic()
                old = directory.listing
                directory.listing = refresh(Path(root), old, changed)
                # Overwrites preserve the package object and listing order.
                self.releases.invalidate_files(str(root), old, changed)
                directory.record_summary_changes(root, old, directory.listing)
                if metrics is not None:
                    metrics.add("index_refreshes")
                    metrics.add(
                        "index_refresh_seconds", time.monotonic() - start
                    )
            changed.clear()
            if order is not None and directory.listing.needs_order:
                old = directory.listing
                directory.listing = order(Path(root), old)
                if (
                    directory.summary_changes is not None
                    and directory.listing.files is not old.files
                ):
                    directory.summary_changes = None  # Order required a rescan.
            if summary is not None:
                summary.append(directory.summary_changes)
                if directory.listing.incremental:
                    directory.summary_changes = set()
            return directory.listing

    def digest_file(
        self, fpath: str, hash_algo: str, impl_fn: t.Callable[[str, str], str]
    ) -> str:
        return self._worker().digests.get(fpath, hash_algo, impl_fn)

    def invalidate_file(self, path: Path | str, *, roots=()) -> None:
        worker = self._worker()
        worker.digests.invalidate(str(path))
        # The publishing worker may never have served a listing itself.
        for root in set(worker.directories).union(map(str, roots)):
            if Path(path).is_relative_to(root):
                channel = worker.channel(root)
                if channel is not None:
                    channel.publish(str(path))
                directory = worker.directories.get(root)
                if directory is not None and directory.changes is None:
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
            for channel in worker.channels.values():
                if channel is not None:
                    channel.file.close()
            worker.digests.close()
