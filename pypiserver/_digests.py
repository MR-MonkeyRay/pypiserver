"""File-versioned package digests, optionally shared on the same host."""

from __future__ import annotations

import logging
import os
import threading
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager, nullcontext
from contextvars import ContextVar
from pathlib import Path
from zlib import crc32

if os.name == "posix":
    import fcntl

try:
    import sqlite3
except ImportError:  # Optional in some Python builds.
    sqlite3 = None

log = logging.getLogger(__name__)

_BATCH_SIZE = 128
_batches: ContextVar[dict[DigestCache, list] | None] = ContextVar(
    "digest_batches", default=None
)


@contextmanager
def batch_digests() -> Iterator[None]:
    """Group small writes per response, without holding a transaction open."""
    batches: dict[DigestCache, list] = {}
    token = _batches.set(batches)
    try:
        yield
    finally:
        _batches.reset(token)
        for cache, rows in batches.items():
            with cache._lock:
                cache._flush(rows)


def _version(path: str) -> tuple[int, ...]:
    st = os.stat(path)
    return st.st_dev, st.st_ino, st.st_size, st.st_mtime_ns, st.st_ctime_ns


class DigestCache:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._files: dict[str, dict[str, tuple[tuple[int, ...], str]]] = {}
        self._pending: dict[tuple[str, str], threading.Event] = {}
        self._db: sqlite3.Connection | None = None
        self._directory = os.environ.get("PYPISERVER_CACHE_DIR")
        if self._directory and (sqlite3 is None or os.name != "posix"):
            # Windows ctime is creation time and cannot detect offline writes.
            log.warning("Shared digest cache requires SQLite and POSIX ctime")
            self._directory = None

    def close(self) -> None:
        with self._lock:
            if self._db is not None:
                self._db.close()
                self._db = None
            self._files.clear()

    def _connect(self) -> sqlite3.Connection:
        if self._db is None:
            assert self._directory is not None
            directory = Path(self._directory)
            directory.mkdir(mode=0o700, parents=True, exist_ok=True)
            db = sqlite3.connect(
                directory / "digests.sqlite3",
                timeout=0.05,
                isolation_level=None,
                check_same_thread=False,
            )
            try:
                db.execute("PRAGMA synchronous=NORMAL")
                db.execute("PRAGMA journal_mode=WAL")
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

    def _query(self, sql: str, params: tuple) -> tuple | None:
        try:
            return self._connect().execute(sql, params).fetchone()
        except (OSError, sqlite3.Error) as exc:
            # Python 3.10 lacks sqlite_errorcode. A competing writer should
            # only cost this operation, not disable sharing for the worker.
            if isinstance(exc, sqlite3.OperationalError) and (
                getattr(exc, "sqlite_errorcode", 0) & 0xFF in (5, 6)
                or "locked" in str(exc)
            ):
                return None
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
                    time.sleep(0.01)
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

    def _shared(self, key: tuple) -> str | None:
        row = self._query(
            "SELECT digest FROM digests WHERE path=? AND algo=? AND version=?",
            key,
        )
        return row[0] if row is not None else None

    def _flush(self, rows: list) -> None:
        if not self._directory or not rows:
            return
        params = []
        for path, entries, key, hit in rows:
            if self._files.get(path) is entries and entries.get(key[1]) is hit:
                params.extend(key)
                params.append(hit[1])
        rows.clear()
        if params:
            values = ",".join(["(?,?,?,?)"] * (len(params) // 4))
            self._query(
                f"INSERT OR REPLACE INTO digests VALUES {values}", tuple(params)
            )

    def get(
        self, path: str, algo: str, compute: Callable[[str, str], str]
    ) -> str:
        path = os.path.abspath(path)
        request = path, algo
        while True:
            version = _version(path)
            with self._lock:
                entries = self._files.setdefault(path, {})
                hit = entries.get(algo)
                if hit is not None and hit[0] == version:
                    return hit[1]
                pending = self._pending.get(request)
                if pending is None:
                    if self._directory:
                        key = os.fsencode(path), algo, str(version)
                        digest = self._shared(key)
                        if digest is not None:
                            entries[algo] = version, digest
                            return digest
                    self._pending[request] = threading.Event()
                    break
            pending.wait()

        try:
            # Small archives cost less to read than to coordinate on disk.
            claim = (
                self._claim(key)
                if self._directory and version[2] >= 2**20
                else nullcontext(False)
            )
            with claim as acquired:
                if acquired:
                    # The owner may have published or the file may have been
                    # replaced while this worker waited for the claim.
                    if _version(path) != version:
                        return compute(path, algo)
                    with self._lock:
                        if self._directory and self._files.get(path) is entries:
                            digest = self._shared(key)
                            if digest is not None:
                                entries[algo] = version, digest
                                return digest
                digest = compute(path, algo)
                if _version(path) != version:
                    return compute(path, algo)
                with self._lock:
                    # Don't republish a digest invalidated during the read.
                    if self._files.get(path) is entries:
                        entries[algo] = version, digest
                        if self._directory:
                            batches = _batches.get()
                            if batches is not None and version[2] < 2**20:
                                rows = batches.setdefault(self, [])
                                rows.append((path, entries, key, entries[algo]))
                                if len(rows) == _BATCH_SIZE:
                                    self._flush(rows)
                            else:
                                # Publish before releasing a large-file claim.
                                self._query(
                                    "INSERT OR REPLACE INTO digests VALUES (?, ?, ?, ?)",
                                    (*key, digest),
                                )
                return digest
        finally:
            with self._lock:
                self._pending.pop(request).set()
