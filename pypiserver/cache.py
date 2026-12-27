"""Process-local package indexes for the optional watchdog backend."""

import os
import threading
import typing as t
from functools import cached_property
from pathlib import Path

from ._digests import DigestCache

try:
    from watchdog.version import VERSION_MAJOR

    ENABLE_CACHING = VERSION_MAJOR >= 6
except ImportError:
    ENABLE_CACHING = False

if t.TYPE_CHECKING:
    from pypiserver.core import PkgFile


class PackageListing(list["PkgFile"]):
    @cached_property
    def projects(self) -> dict[str, list["PkgFile"]]:
        projects: dict[str, list[PkgFile]] = {}
        for pkg in self:
            projects.setdefault(pkg.pkgname_norm, []).append(pkg)
        return projects

    @cached_property
    def files(self) -> dict[str, "PkgFile"]:
        files: dict[str, PkgFile] = {}
        for pkg in self:
            if pkg.relfn_unix is not None:
                files.setdefault(pkg.relfn_unix, pkg)
        return files


class _Directory:
    def __init__(self, digests: DigestCache) -> None:
        self.lock = threading.Lock()
        self.listing: PackageListing | None = None
        self.digests = digests
        self.changed_dirs: set[str] = set()
        self.watch = None

    def invalidate(self):
        with self.lock:
            self.listing = None

    def dispatch(self, event):
        # Linux inotify doesn't attach watches inside a moved-in subtree.
        if event.is_directory:
            self.changed_dirs.add(event.src_path)
            if event.dest_path:
                self.changed_dirs.add(event.dest_path)
        self.invalidate()
        if not event.is_directory:
            self.digests.invalidate(event.src_path)
            if event.dest_path:
                self.digests.invalidate(event.dest_path)


class _Worker:
    def __init__(self):
        self.observer = None
        self.directories: dict[str, _Directory] = {}
        self.watch_lock = threading.Lock()
        self.digests = DigestCache()

    def watch(self, root: str) -> _Directory:
        directory = self.directories.get(root)
        if directory is not None and not directory.changed_dirs:
            return directory

        # watchdog defines thread classes at import time. Import it only
        # after Gunicorn has forked and patched threading for gevent.
        from watchdog import events
        from watchdog.observers import Observer

        with self.watch_lock:
            directory = self.directories.get(root)
            if directory is None or directory.changed_dirs:
                if directory is not None:
                    self.observer.unschedule(directory.watch)
                    del self.directories[root]
                    # Coalesce subtree events into one pass over cached paths.
                    self.digests.invalidate_directories(directory.changed_dirs)
                directory = _Directory(self.digests)
                if not os.path.isdir(root):
                    return directory
                if self.observer is None:
                    self.observer = Observer()
                    self.observer.start()
                # Exclude read-only opens/closes even at the inotify source.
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
                self.directories[root] = directory
            return self.directories[root]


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
    ) -> PackageListing:
        directory = self._worker().watch(str(root))
        with directory.lock:
            if directory.listing is None:
                directory.listing = PackageListing(impl_fn(Path(root)))
            return directory.listing

    def digest_file(
        self, fpath: str, hash_algo: str, impl_fn: t.Callable[[str, str], str]
    ) -> str:
        return self._worker().digests.get(fpath, hash_algo, impl_fn)

    def invalidate_file(self, path: Path | str) -> None:
        self._worker().digests.invalidate(str(path))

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
