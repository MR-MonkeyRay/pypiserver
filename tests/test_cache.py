import os
import select
import sqlite3
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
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
