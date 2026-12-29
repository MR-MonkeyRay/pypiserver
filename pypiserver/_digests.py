"""File-versioned package digests, optionally shared on the same host."""

from __future__ import annotations

import logging
import os
import struct
import sys
import threading
import time
from collections.abc import Callable, Iterable, Iterator
from contextlib import contextmanager, nullcontext, suppress
from contextvars import ContextVar
from dataclasses import dataclass
from pathlib import Path
from zlib import crc32

from ._metrics import metrics

if os.name == "posix":
    import fcntl

try:
    import sqlite3
except ImportError:  # Optional in some Python builds.
    sqlite3 = None

log = logging.getLogger(__name__)

_BATCH_SIZE = 128
_LARGE_FILE = 2**20
_VERSION = struct.Struct("=QQQqq")


class _Batch:
    def __init__(self, paths: Iterable[str]) -> None:
        self.paths = tuple(paths)
        self.writes: dict[DigestCache, list] = {}
        self.reads: dict[tuple[DigestCache, str], dict] = {}
        self.advised = False

    def advise(self, cache: DigestCache, algo: str) -> None:
        # Overlap disk reads only on a cold page, never across response chunks.
        self.advised = True
        if not hasattr(os, "posix_fadvise") or self.reads.get((cache, algo)):
            return
        with cache._lock:
            missing = [p for p in self.paths if p not in cache._files]
        for path in missing:
            # A removed file or unsupported hint must not affect normal hashing.
            with suppress(OSError):
                fd = os.open(path, os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW)
                try:
                    os.posix_fadvise(fd, 0, 65536, os.POSIX_FADV_WILLNEED)
                finally:
                    os.close(fd)


_batches: ContextVar[_Batch | None] = ContextVar("digest_batches", default=None)


def _metric(name: str, value: float = 1) -> None:
    if metrics is not None:
        metrics.add(name, value)


def _busy(exc: BaseException) -> bool:
    return isinstance(exc, sqlite3.OperationalError) and (
        getattr(exc, "sqlite_errorcode", 0) & 0xFF in (5, 6)
        or "locked" in str(exc).lower()
        or "busy" in str(exc).lower()
    )


@contextmanager
def batch_digests(paths: Iterable[str] = ()) -> Iterator[None]:
    """Batch writes and optionally prefetch one bounded archive page."""
    batch = _Batch(paths)
    token = _batches.set(batch)
    try:
        yield
    finally:
        _batches.reset(token)
        for cache, rows in batch.writes.items():
            cache._flush(rows)


def _version(path: str) -> tuple[int, ...]:
    st = os.stat(path)
    return st.st_dev, st.st_ino, st.st_size, st.st_mtime_ns, st.st_ctime_ns


def _compact(version: tuple[int, ...]) -> bytes | tuple[int, ...]:
    try:
        return _VERSION.pack(*version)
    except struct.error:
        # Windows file IDs and some filesystem timestamps exceed 64 bits.
        return version


@dataclass(slots=True)
class _Entry:
    """One file version, normally requested with just one algorithm."""

    version: bytes | tuple[int, ...]
    algo: str
    digest: str | None = None
    others: dict[str, str] | None = None

    def get(self, algo: str) -> str | None:
        if algo == self.algo:
            return self.digest
        return self.others.get(algo) if self.others else None

    def store(self, algo: str, digest: str) -> None:
        if algo == self.algo:
            self.digest = digest
        elif self.others is None:
            self.others = {algo: digest}
        else:
            self.others[algo] = digest


def gevent_patched() -> bool:
    # Gunicorn can patch threading after preloading this module.
    if "gevent.monkey" not in sys.modules:
        return False
    from gevent.monkey import is_module_patched

    return is_module_patched("threading")


class DigestCache:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._files: dict[str, _Entry] = {}
        self._pending: dict[tuple[str, str], threading.Event] = {}
        self._db_lock = threading.Lock()
        self._db: sqlite3.Connection | None = None
        self._directory = os.environ.get("PYPISERVER_CACHE_DIR")
        if self._directory and (sqlite3 is None or os.name != "posix"):
            # Windows ctime is creation time and cannot detect offline writes.
            log.warning("Shared digest cache requires SQLite and POSIX ctime")
            self._directory = None

    def close(self) -> None:
        with self._db_lock:
            if self._db is not None:
                self._db.close()
                self._db = None
        with self._lock:
            self._files.clear()

    def _connect(self) -> sqlite3.Connection:
        if self._db is None:
            assert self._directory is not None
            directory = Path(self._directory)
            directory.mkdir(mode=0o700, parents=True, exist_ok=True)
            db = sqlite3.connect(
                directory / "digests.sqlite3",
                timeout=0,
                isolation_level=None,
                check_same_thread=False,
            )
            try:
                db.execute("PRAGMA synchronous=NORMAL")
                db.execute("PRAGMA journal_mode=WAL")
                # Avoid repeated synchronous checkpoints during a cold listing.
                db.execute("PRAGMA wal_autocheckpoint=8192")
                db.execute(
                    "CREATE TABLE IF NOT EXISTS digests ("
                    "path BLOB, algo TEXT, version TEXT, digest TEXT, "
                    "PRIMARY KEY(path, algo))"
                )
                # Replace the old 64K window once, atomically across workers.
                if db.execute("PRAGMA user_version").fetchone()[0] == 0:
                    db.executescript(
                        "BEGIN IMMEDIATE;"
                        "DROP TRIGGER IF EXISTS prune;"
                        "CREATE TRIGGER prune AFTER INSERT ON digests "
                        "WHEN NEW.rowid % 1024 = 0 BEGIN DELETE FROM digests "
                        "WHERE rowid <= NEW.rowid - 262144; END;"
                        "PRAGMA user_version=1; COMMIT;"
                    )
            except sqlite3.Error:
                db.close()
                raise
            self._db = db
        return self._db

    def _query(self, sql: str, params: tuple) -> list[tuple] | None:
        with self._db_lock:
            if not self._directory:
                return None
            try:
                return self._connect().execute(sql, params).fetchall()
            except (OSError, sqlite3.Error) as exc:
                if _busy(exc):
                    _metric("sqlite_busy")
                    raise
                log.warning("Shared digest cache unavailable: %s", exc)
                self._directory = None
                return None

    def invalidate(self, path: str) -> None:
        with self._lock:
            self._files.pop(path, None)

    def invalidate_directories(self, changed: set[str]) -> None:
        # Walk the ancestors once per cached file, not the entire cache once
        # per directory in a moved tree.
        with self._lock:
            stale = []
            for path in self._files:
                parent = os.path.dirname(path)
                while parent not in changed:
                    ancestor = os.path.dirname(parent)
                    if ancestor == parent:
                        break
                    parent = ancestor
                else:
                    stale.append(path)
            for path in stale:
                del self._files[path]

    @contextmanager
    def _claim(self, key: tuple) -> Iterator[bool]:
        # Only lock cache files, never package files or a SQLite transaction.
        directory = self._directory
        if not directory:
            yield False
            return
        slot = crc32(repr(key).encode())
        lock = Path(directory) / f"pending-{slot:x}"
        deadline = time.monotonic() + 2
        while time.monotonic() < deadline:
            try:
                handle = lock.open("a")
            except OSError:
                break
            with handle:
                try:
                    fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
                except BlockingIOError:
                    started = time.monotonic()
                    time.sleep(0.01)
                    _metric(
                        "digest_lock_wait_seconds", time.monotonic() - started
                    )
                    continue
                except OSError:
                    break
                # An earlier owner may have unlinked this inode since open().
                if not os.fstat(handle.fileno()).st_nlink:
                    continue
                try:
                    yield True
                finally:
                    try:
                        lock.unlink()
                    except OSError as exc:
                        log.warning("Cannot remove digest lock: %s", exc)
                return
        yield False

    def _shared(self, key: tuple, *, prefetch: bool = False) -> str | None:
        batch = _batches.get() if prefetch else None
        try:
            if batch is not None and batch.paths:
                # Only query SQLite on the first memory miss in this page.
                path, algo, version = key
                hits = batch.reads.get((self, algo))
                if hits is None:
                    placeholders = ",".join(["?"] * len(batch.paths))
                    rows = self._query(
                        "SELECT path, version, digest FROM digests "
                        f"WHERE algo=? AND path IN ({placeholders})",
                        (algo, *map(os.fsencode, batch.paths)),
                    )
                    hits = {(p, v): d for p, v, d in rows or ()}
                    batch.reads[self, algo] = hits
                digest = hits.get((path, version))
            else:
                rows = self._query(
                    "SELECT digest FROM digests "
                    "WHERE path=? AND algo=? AND version=?",
                    key,
                )
                digest = rows[0][0] if rows else None
        except sqlite3.OperationalError:  # Busy: compute locally instead.
            return None
        if digest is not None:
            _metric("digest_shared_hits")
        return digest

    def _flush(self, rows: list) -> None:
        if not self._directory or not rows:
            return
        for retry in (False, True):
            params = []
            candidates = rows
            if retry:
                candidates = []
                for row in rows:
                    path, entry, _, _ = row
                    try:
                        if _compact(_version(path)) == entry.version:
                            candidates.append(row)
                    except OSError:
                        continue  # Cannot verify the file after the wait.
            with self._lock:
                for path, entry, key, digest in candidates:
                    # A replacement or invalidation detaches the entire version.
                    if self._files.get(path) is entry:
                        params.extend(key)
                        params.append(digest)
            if not params:
                break
            values = ",".join(["(?,?,?,?)"] * (len(params) // 4))
            try:
                self._query(
                    f"INSERT OR REPLACE INTO digests VALUES {values}",
                    tuple(params),
                )
            except sqlite3.OperationalError:
                if not retry:
                    # Yield outside both locks, including in gevent workers.
                    time.sleep(0.01)
                    continue
                _metric("sqlite_write_failures")
            else:
                if not self._directory:
                    _metric("sqlite_write_failures")
            break
        rows.clear()

    def get(
        self, path: str, algo: str, compute: Callable[[str, str], str]
    ) -> str:
        # Reuse the listing's path string when it is already normalized.
        absolute = os.path.abspath(path)
        if path != absolute:
            path = absolute
        retry = False
        while True:
            version = _version(path)
            compact = _compact(version)
            with self._lock:
                entry = self._files.get(path)
                if entry is None or entry.version != compact:
                    entry = self._files[path] = _Entry(compact, algo)
                elif (hit := entry.get(algo)) is not None:
                    _metric("digest_memory_hits")
                    return hit
                request = path, algo
                pending = self._pending.get(request)
                if pending is None:
                    key = None
                    if self._directory:
                        key = os.fsencode(path), algo, str(version)
                    owner = None
                    if version[2] >= _LARGE_FILE and gevent_patched():
                        import gevent

                        # The owner outlives a cancelled HTTP request.
                        owner = gevent.spawn(
                            self._read,
                            request,
                            version,
                            entry,
                            key,
                            compute,
                            retry,
                            offload=True,
                        )
                    self._pending[request] = threading.Event()
            if pending is not None:
                started = time.monotonic()
                pending.wait()
                _metric("digest_lock_wait_seconds", time.monotonic() - started)
                continue
            if owner is not None:
                digest = owner.get()
            else:
                digest = self._read(
                    request, version, entry, key, compute, retry
                )
            if digest is not None:
                return digest
            retry = True

    def _read(
        self,
        request: tuple[str, str],
        version: tuple[int, ...],
        entry: _Entry,
        key: tuple | None,
        compute: Callable[[str, str], str],
        retry: bool,
        *,
        offload: bool = False,
    ) -> str | None:
        path, algo = request
        try:
            digest = (
                self._shared(key, prefetch=version[2] < _LARGE_FILE)
                if key is not None
                else None
            )
            claim = (
                self._claim(key)
                if digest is None
                and key is not None
                and version[2] >= _LARGE_FILE
                else nullcontext(False)
            )
            with claim as acquired:
                if acquired and key is not None:
                    digest = self._shared(key)
                if digest is not None:
                    if _version(path) == version:
                        with self._lock:
                            if self._files.get(path) is entry:
                                entry.store(algo, digest)
                        return digest
                    if not retry:
                        return None
                batch = _batches.get()
                if batch is not None and batch.paths and not batch.advised:
                    batch.advise(self, algo)
                _metric("digest_computations")
                if offload:
                    from gevent import get_hub

                    digest = get_hub().threadpool.apply(compute, request)
                else:
                    digest = compute(path, algo)
                if _version(path) != version:
                    return digest if retry else None
                with self._lock:
                    if self._files.get(path) is not entry:
                        return digest
                    entry.store(algo, digest)
                if key is not None and self._directory:
                    row = path, entry, key, digest
                    if batch is not None and version[2] < _LARGE_FILE:
                        rows = batch.writes.setdefault(self, [])
                        rows.append(row)
                        if len(rows) == _BATCH_SIZE:
                            self._flush(rows)
                    else:
                        # Publish before releasing a large-file claim.
                        self._flush([row])
                return digest
        finally:
            with self._lock:
                self._pending.pop(request).set()
