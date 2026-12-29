import os
import select
import sqlite3
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import nullcontext
from threading import Barrier, Event

import pytest

from pypiserver._digests import batch_digests
from pypiserver.backend import digest_file, listdir
from pypiserver.cache import CacheManager


@pytest.fixture
def cache(tmp_path, monkeypatch):
    monkeypatch.setenv("PYPISERVER_CACHE_DIR", str(tmp_path / "cache"))
    manager = CacheManager()
    try:
        yield manager
    finally:
        manager.close()


@pytest.mark.skipif(os.name == "nt", reason="Requires POSIX change times")
def test_digest_shared_across_processes(cache, tmp_path):
    path = tmp_path / "package.zip"
    path.write_bytes(b"content")
    expected = cache.digest_file(str(path), "sha256", digest_file)
    script = """
import sys
from pypiserver.cache import CacheManager

def unexpected_read(*args):
    raise AssertionError('Worker recomputed the cached digest')

manager = CacheManager()
print(manager.digest_file(sys.argv[1], 'sha256', unexpected_read))
manager.close()
"""
    result = subprocess.check_output(
        [sys.executable, "-c", script, str(path)], text=True, timeout=10
    )
    assert result.strip() == expected


@pytest.mark.skipif(os.name != "posix", reason="Requires POSIX change times")
def test_batches_publish_only_current_digests(cache, tmp_path):
    paths = [tmp_path / f"demo-{i}.zip" for i in range(130)]
    for path in paths:
        path.touch()
    with batch_digests():
        for path in paths:
            cache.digest_file(str(path), "sha256", digest_file)
        cache.invalidate_file(paths[-1])
        db = sqlite3.connect(tmp_path / "cache" / "digests.sqlite3")
        try:
            assert db.execute("SELECT COUNT(*) FROM digests").fetchone() == (
                128,
            )
        finally:
            db.close()
    db = sqlite3.connect(tmp_path / "cache" / "digests.sqlite3")
    try:
        assert {row[0] for row in db.execute("SELECT path FROM digests")} == {
            os.fsencode(p) for p in paths[:-1]
        }
    finally:
        db.close()


@pytest.mark.skipif(not hasattr(os, "posix_fadvise"), reason="POSIX readahead")
def test_unavailable_readahead_keeps_valid_files(cache, tmp_path, monkeypatch):
    paths = [str(tmp_path / f"demo-{i}.zip") for i in range(3)]
    for path in paths[:2]:
        with open(path, "wb") as f:
            f.write(b"content")

    def unsupported(fd, offset, size, advice):
        raise OSError("unsupported by filesystem")

    monkeypatch.setattr(os, "posix_fadvise", unsupported)
    with batch_digests(paths):
        for path in paths[:2]:
            assert cache.digest_file(path, "sha256", digest_file) == digest_file(
                path, "sha256"
            )
        with pytest.raises(FileNotFoundError):
            cache.digest_file(paths[2], "sha256", digest_file)


@pytest.mark.skipif(os.name != "posix", reason="Shared SQLite cache")
def test_prefetched_digests_follow_replacements_and_algorithms(cache, tmp_path):
    paths = [str(tmp_path / f"demo-{i}.zip") for i in range(3)]
    for path in paths:
        with open(path, "wb") as f:
            f.write(b"old")
        for algo in ("sha256", "sha512"):
            cache.digest_file(path, algo, digest_file)
    cache.close()

    def unexpected(*args):
        pytest.fail("a valid shared digest was recomputed")

    with batch_digests(iter(paths)):
        for algo in ("sha256", "sha512"):
            assert cache.digest_file(paths[0], algo, unexpected) == digest_file(
                paths[0], algo
            )
        replacement = tmp_path / "replacement"
        replacement.write_bytes(b"new")
        replacement.replace(paths[1])
        updated = cache.digest_file(paths[1], "sha256", digest_file)
        assert updated == digest_file(paths[1], "sha256")
        os.unlink(paths[2])
        with pytest.raises(FileNotFoundError):
            cache.digest_file(paths[2], "sha256", unexpected)


@pytest.mark.skipif(os.name != "posix", reason="Requires shared SQLite cache")
def test_shared_cache_upgrades_existing_prune_window(cache, tmp_path):
    directory = tmp_path / "cache"
    directory.mkdir()
    db = sqlite3.connect(directory / "digests.sqlite3")
    try:
        db.executescript(
            "CREATE TABLE digests (path BLOB, algo TEXT, version TEXT, "
            "digest TEXT, PRIMARY KEY(path, algo));"
            "CREATE TRIGGER prune AFTER INSERT ON digests "
            "WHEN NEW.rowid % 1024 = 0 BEGIN DELETE FROM digests "
            "WHERE rowid <= NEW.rowid - 65536; END;"
            "INSERT INTO digests VALUES ('first','sha256','v','retained');"
        )
        path = tmp_path / "pkg.zip"
        path.touch()
        cache.digest_file(str(path), "sha256", digest_file)
        # Sparse rowids exercise both boundaries without writing 256K rows.
        for rowid, expected in ((131072, 1), (263168, 0)):
            db.execute(
                "INSERT INTO digests(rowid, path) VALUES (?, ?)",
                (rowid, str(rowid)),
            )
            assert db.execute(
                "SELECT COUNT(*) FROM digests WHERE digest='retained'"
            ).fetchone() == (expected,)
    finally:
        db.close()


def test_digest_changes_after_replacement(cache, tmp_path):
    path = tmp_path / "package.zip"
    path.write_bytes(b"before")
    previous = cache.digest_file(str(path), "sha256", digest_file)
    replacement = tmp_path / "new"
    replacement.write_bytes(b"after!")
    os.utime(replacement, ns=(0, path.stat().st_mtime_ns))
    replacement.replace(path)
    current = cache.digest_file(str(path), "sha256", digest_file)
    assert previous != current == digest_file(path, "sha256")
    assert cache.digest_file(str(path), "md5", digest_file) == digest_file(
        path, "md5"
    )


def test_wide_file_ids_detect_replacements(cache, tmp_path, monkeypatch):
    from pypiserver import _digests

    path = tmp_path / "demo.zip"
    path.write_bytes(b"old")
    inode = 2**96 + 1
    monkeypatch.setattr(_digests, "_version", lambda _: (1, inode, 3, -1, 2))
    old = cache.digest_file(str(path), "sha256", digest_file)
    path.write_bytes(b"new")
    inode += 2**64
    current = cache.digest_file(str(path), "sha256", digest_file)
    assert old != current == digest_file(path, "sha256")


def test_concurrent_algorithms_follow_one_file_version(
    cache, tmp_path, monkeypatch
):
    monkeypatch.delenv("PYPISERVER_CACHE_DIR")
    path = tmp_path / "demo.zip"
    path.write_bytes(b"first")
    barrier = Barrier(2, timeout=5)

    def compute(filename, algo):
        barrier.wait()
        return digest_file(filename, algo)

    def unexpected(*args):
        pytest.fail("recomputed an unchanged digest")

    algorithms = ("sha256", "sha512")
    with ThreadPoolExecutor(max_workers=2) as pool:
        futures = [
            pool.submit(cache.digest_file, str(path), algo, compute)
            for algo in algorithms
        ]
        for algo, future in zip(algorithms, futures):
            assert future.result() == digest_file(path, algo)
    for algo in algorithms:
        assert cache.digest_file(str(path), algo, unexpected) == digest_file(
            path, algo
        )

    replacement = tmp_path / "new"
    replacement.write_bytes(b"other")
    os.utime(replacement, ns=(0, path.stat().st_mtime_ns))
    replacement.replace(path)
    for algo in algorithms:
        assert cache.digest_file(str(path), algo, digest_file) == digest_file(
            path, algo
        )


def test_invalidation_during_digest_discards_pending_result(cache, tmp_path):
    path = tmp_path / "demo.zip"
    path.touch()
    calls = []

    def compute(filename, algo):
        calls.append(algo)
        if len(calls) == 1:
            cache.invalidate_file(path)
            cache.digest_file(filename, "sha512", digest_file)
        return digest_file(filename, algo)

    with batch_digests():
        cache.digest_file(str(path), "sha256", compute)
    cache.digest_file(str(path), "sha256", compute)
    assert calls == ["sha256", "sha256"]


def test_file_replaced_during_digest(cache, tmp_path):
    path = tmp_path / "package.zip"
    path.write_bytes(b"before")

    def replace_once(filename, algo):
        digest = digest_file(filename, algo)
        if path.stat().st_size == 6:
            path.write_bytes(b"new")
        return digest

    assert cache.digest_file(str(path), "sha256", replace_once) == digest_file(
        path, "sha256"
    )


def test_unavailable_shared_cache(cache, tmp_path):
    (tmp_path / "cache").touch()
    path = tmp_path / "package.zip"
    path.write_bytes(b"content")
    assert cache.digest_file(str(path), "sha256", digest_file) == digest_file(
        path, "sha256"
    )


@pytest.mark.skipif(os.name == "nt", reason="Requires POSIX change times")
def test_shared_cache_recovers_after_write_lock(cache, tmp_path):
    path = tmp_path / "demo.zip"
    path.touch()
    cache.digest_file(str(path), "sha256", digest_file)
    db = sqlite3.connect(tmp_path / "cache" / "digests.sqlite3")
    try:
        db.execute("BEGIN IMMEDIATE")
        cache.digest_file(str(path), "sha512", digest_file)
        db.rollback()
        expected = cache.digest_file(str(path), "md5", digest_file)
        row = db.execute("SELECT digest FROM digests WHERE algo='md5'")
        assert row.fetchone() == (expected,)
    finally:
        db.close()


@pytest.mark.skipif(os.name != "posix", reason="Shared SQLite cache")
@pytest.mark.parametrize("size", [32, 2**20])
def test_shared_write_retry_reuses_only_current_digests(
    cache, tmp_path, size, monkeypatch
):
    from types import SimpleNamespace

    from pypiserver import _digests

    path = tmp_path / "demo.zip"
    path.write_bytes(b"x" * size)
    other = tmp_path / "other.zip"
    other.touch()
    cache.digest_file(str(path), "sha256", digest_file)
    db = sqlite3.connect(tmp_path / "cache" / "digests.sqlite3")
    db.execute("BEGIN IMMEDIATE")

    def release_writer(_delay):
        # The retried batch must not replace a newer worker's row.
        other.write_bytes(b"replacement")
        db.rollback()

    clock = SimpleNamespace(sleep=release_writer, monotonic=time.monotonic)
    monkeypatch.setattr(_digests, "time", clock)
    try:
        with batch_digests() if size < 2**20 else nullcontext():
            if size < 2**20:
                cache.digest_file(str(other), "sha512", digest_file)
            expected = cache.digest_file(str(path), "sha512", digest_file)
        assert not db.in_transaction
        assert db.execute(
            "SELECT path FROM digests WHERE algo='sha512'"
        ).fetchall() == [(os.fsencode(path),)]
    finally:
        db.close()

    def unexpected(*args):
        pytest.fail("cold worker recomputed digest")

    cold = CacheManager()
    try:
        assert cold.digest_file(str(path), "sha512", unexpected) == expected
    finally:
        cold.close()


@pytest.mark.parametrize("shared", [False, True])
def test_simultaneous_requests_share_one_read(
    cache, tmp_path, monkeypatch, shared
):
    if not shared:
        monkeypatch.delenv("PYPISERVER_CACHE_DIR")
    path = tmp_path / "package.zip"
    path.write_bytes(b"content")
    started = Event()
    release = Event()
    calls = []

    def compute(filename, algo):
        calls.append(filename)
        started.set()
        assert release.wait(5)
        return digest_file(filename, algo)

    with ThreadPoolExecutor(max_workers=2) as pool:
        first = pool.submit(cache.digest_file, str(path), "sha256", compute)
        assert started.wait(5)
        pending = cache._worker().digests._pending[str(path), "sha256"]
        waiting = Event()
        original_wait = pending.wait

        def wait():
            waiting.set()
            return original_wait(timeout=5)

        monkeypatch.setattr(pending, "wait", wait)
        second = pool.submit(cache.digest_file, str(path), "sha256", compute)
        assert waiting.wait(5)
        release.set()
        assert first.result() == second.result() == digest_file(path, "sha256")
    assert calls == [str(path)]


@pytest.mark.skipif(os.name != "posix", reason="Requires local file locks")
def test_workers_share_in_progress_digest(cache, tmp_path):
    path = tmp_path / "package.zip"
    path.write_bytes(b"x" * 2**20)
    script = """
import fcntl, sys
from pypiserver.cache import CacheManager

original = fcntl.flock

def report_contention(*args):
    try:
        original(*args)
    except BlockingIOError:
        print('waiting', flush=True)
        raise

fcntl.flock = report_contention
manager = CacheManager()
print(manager.digest_file(sys.argv[1], 'sha256', lambda *_: 'duplicate'))
manager.close()
"""
    processes = []

    def compute(filename, algo):
        child = subprocess.Popen(
            [sys.executable, "-c", script, filename],
            stdout=subprocess.PIPE,
            text=True,
        )
        processes.append(child)
        assert select.select([child.stdout], [], [], 5)[0]
        assert child.stdout.readline().strip() == "waiting"
        return digest_file(filename, algo)

    try:
        expected = cache.digest_file(str(path), "sha256", compute)
        (child,) = processes
        assert child.wait(timeout=5) == 0
        assert child.stdout.read().splitlines()[-1] == expected
    finally:
        for child in processes:
            child.kill()
            child.wait()
            child.stdout.close()


@pytest.mark.skipif(os.name != "posix", reason="Requires local file locks")
def test_gevent_cold_digest_survives_request_cancellation(cache, tmp_path):
    path = tmp_path / "package.zip"
    path.write_bytes(b"x" * 2**20)
    script = """
import fcntl, os, sys
from pathlib import Path
from threading import get_native_id
from pypiserver._digests import DigestCache
from pypiserver.backend import digest_file
import gevent
from gevent import monkey
from gevent.event import Event

monkey.patch_all()
cache = DigestCache()
path = Path(sys.argv[1])
main_thread = get_native_id()
loop = gevent.get_hub().loop
started = Event()
release = monkey.get_original('_thread', 'allocate_lock')()
release.acquire()

def compute(filename, algo):
    assert get_native_id() != main_thread
    loop.run_callback_threadsafe(started.set)
    assert release.acquire(timeout=5)
    return digest_file(filename, algo)

first = gevent.spawn(cache.get, str(path), 'sha256', compute)
assert started.wait(timeout=5)
pending = cache._pending[str(path), 'sha256']
second = gevent.spawn(cache.get, str(path), 'sha256', lambda *_: 'duplicate')
gevent.sleep(0)
# An unrelated request can complete while the native read is blocked.
small = path.with_suffix('.txt')
small.write_bytes(b'small')
expected = digest_file(small, 'sha256')
assert cache.get(str(small), 'sha256', digest_file) == expected
first.kill(timeout=2)
assert first.dead and not pending.is_set()
claim, = (path.parent / 'cache').glob('pending-*')
with claim.open() as handle:
    try:
        fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        pass
    else:
        raise AssertionError('Released claim before native read finished')
release.release()
assert second.get(timeout=5) == digest_file(path, 'sha256')
assert not claim.exists()

# A small file can be replaced by a large one during the first read.
def replace_once(filename, algo):
    if small.stat().st_size < 2**20:
        assert get_native_id() == main_thread
        path.replace(small)
        return 'obsolete'
    assert get_native_id() != main_thread
    return digest_file(filename, algo)

expected = digest_file(path, 'sha512')
assert cache.get(str(small), 'sha512', replace_once) == expected
cache.close()

# Without SQLite, a native read failure must reach the caller and allow retry.
del os.environ['PYPISERVER_CACHE_DIR']
cache = DigestCache()
def fail(*args):
    assert get_native_id() != main_thread
    raise OSError('read failed')

try:
    cache.get(str(small), 'sha512', fail)
except OSError as exc:
    assert str(exc) == 'read failed'
else:
    raise AssertionError('Lost native read error')
assert cache.get(str(small), 'sha512', digest_file) == expected
cache.close()
"""
    subprocess.run(
        [sys.executable, "-c", script, str(path)], check=True, timeout=15
    )


def test_failed_digest_can_be_retried(cache, tmp_path):
    path = tmp_path / "demo.zip"
    path.touch()

    def fail(*args):
        raise OSError("read failed")

    with pytest.raises(OSError, match="read failed"):
        cache.digest_file(str(path), "sha256", fail)
    assert cache.digest_file(str(path), "sha256", digest_file) == digest_file(
        path, "sha256"
    )


def test_unrelated_hashes_run_concurrently(cache, tmp_path):
    barrier = Barrier(2, timeout=5)

    def compute(path, algo):
        barrier.wait()
        return digest_file(path, algo)

    paths = [tmp_path / name for name in ("a.zip", "b.zip")]
    for path in paths:
        path.write_bytes(path.name.encode())
    with ThreadPoolExecutor(max_workers=2) as pool:
        results = [
            pool.submit(cache.digest_file, str(path), "sha256", compute)
            for path in paths
        ]
        assert [r.result() for r in results] == [
            digest_file(path, "sha256") for path in paths
        ]


def test_subtree_move_preserves_unrelated_hashes(tmp_path, monkeypatch):
    from pypiserver._digests import DigestCache

    monkeypatch.delenv("PYPISERVER_CACHE_DIR", raising=False)
    cache = DigestCache()
    moved = tmp_path / "demo"
    other = tmp_path / "demo-extra"
    calls = []

    def compute(path, algo):
        calls.append(path)
        return digest_file(path, algo)

    for directory in (moved, other):
        directory.mkdir()
        path = directory / "pkg.zip"
        path.touch()
        cache.get(str(path), "sha256", compute)
    cache.invalidate_directories({str(moved)})
    calls.clear()
    for directory in (moved, other):
        cache.get(str(directory / "pkg.zip"), "sha256", compute)
    assert calls == [str(moved / "pkg.zip")]


def test_external_changes_refresh_watched_tree(cache, tmp_path):
    root = tmp_path / "packages"
    root.mkdir()
    incoming = tmp_path / "incoming"
    incoming.mkdir()
    (incoming / "demo.zip").touch()

    def expect(files):
        deadline = time.monotonic() + 5
        while True:
            names = [p.relfn_unix for p in cache.listdir(root, listdir)]
            if names == files:
                return
            if time.monotonic() >= deadline:
                pytest.fail(f"Expected {files}, got {names}")
            time.sleep(0.01)

    expect([])
    incoming.rename(root / "subdir")
    expect(["subdir/demo.zip"])
    (root / "subdir" / "demo.zip").unlink()
    expect([])
    (root / "subdir" / "new.zip").touch()
    expect(["subdir/new.zip"])
    (root / "subdir").rename(incoming)
    expect([])
