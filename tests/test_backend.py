import errno
import os
import sys
import time
from io import BytesIO
from pathlib import Path

import pytest

from pypiserver import app
from pypiserver.backend import (
    SimpleFileBackend,
    all_listed_files,
    digest_file,
    listdir,
    write_file,
)
from tests.doubles import Namespace


def create_path(root: Path, path: Path):
    if path.is_absolute():
        raise ValueError(
            "Only test using relative paths"
            " to prevent leaking outside test environment"
        )
    fullpath = root / path
    if not fullpath.parent.exists():
        fullpath.parent.mkdir(parents=True)
    fullpath.touch()


@pytest.mark.parametrize("overwrite", [False, True])
@pytest.mark.parametrize("interrupt", [False, True])
def test_publish_only_complete_archives(tmp_path, overwrite, interrupt):
    target = tmp_path / "demo-1.zip"
    if overwrite:
        target.write_bytes(b"old")
        target.chmod(0o664)
    contents = b"x" * (2**20 + 1)

    class Upload(BytesIO):
        def read(self, size=-1):
            if self.tell() > 1:
                if overwrite:
                    assert target.read_bytes() == b"old"
                else:
                    assert not target.exists()
                    assert not list(listdir(tmp_path))
                if interrupt:
                    raise OSError("interrupted")
            return super().read(size)

    stream = Upload(b"_" + contents)
    stream.seek(1)
    if interrupt:
        with pytest.raises(OSError, match="interrupted"):
            write_file(stream, target, overwrite=overwrite)
        if overwrite:
            assert target.read_bytes() == b"old"
        else:
            assert not target.exists()
    else:
        write_file(stream, target, overwrite=overwrite)
        assert target.read_bytes() == contents
        if overwrite and os.name == "posix":
            assert target.stat().st_mode & 0o777 == 0o664
    assert stream.tell() == 1
    assert not list(tmp_path.glob(".upload-*"))


@pytest.mark.skipif(os.name != "posix", reason="POSIX hard-link publication")
def test_cleanup_error_does_not_reject_published_file(tmp_path, monkeypatch):
    target = tmp_path / "demo-1.zip"

    def denied(self, **kwargs):
        raise PermissionError(self)

    with monkeypatch.context() as patch:
        patch.setattr(Path, "unlink", denied)
        write_file(BytesIO(b"published"), target, overwrite=False)
    assert target.read_bytes() == b"published"
    with pytest.raises(FileExistsError):
        write_file(BytesIO(b"retry"), target, overwrite=False)
    assert target.read_bytes() == b"published"


valid_paths = ["direct-in-root.zip", "some/nested/pkg.zip"]


@pytest.mark.parametrize("path_name", valid_paths)
def test_listdir_generates_pkgfile_for_valid_package(tmp_path, path_name):
    path = Path(path_name)
    create_path(tmp_path, path)
    assert len(list(listdir(tmp_path))) == 1


invalid_paths = [
    ".hidden-pkg.zip",
    ".hidden/dir/pkg.zip",
    "in/between/.hidden/pkg.zip",
    "invalid-wheel.whl",
]


@pytest.mark.parametrize("path_name", invalid_paths)
def test_listdir_doesnt_generate_pkgfile_for_invalid_file(tmp_path, path_name):
    path = Path(path_name)
    create_path(tmp_path, path)
    assert not list(listdir(tmp_path))


@pytest.mark.skipif(os.name == "nt", reason="Requires POSIX symlinks and FIFO")
def test_scan_and_conflict_checks_preserve_visibility(tmp_path):
    root = tmp_path / "root"
    root.mkdir()
    outside = tmp_path / "outside"
    outside.mkdir()
    (outside / "external.zip").touch()
    (root / "linked-dir").symlink_to(outside, target_is_directory=True)
    (root / "linked.zip").symlink_to(outside / "external.zip")
    (root / "loop.zip").symlink_to(root / "loop.zip")
    os.mkfifo(root / "pipe.zip")
    for path in ("nested/b.zip", "nested/bad.whl", "a.zip", ".hidden/c.zip"):
        create_path(root, Path(path))
    backend = SimpleFileBackend(Namespace(roots=[root], hash_algo=None))
    assert {p.name for p in all_listed_files(root)} == {
        "a.zip",
        "b.zip",
        "bad.whl",
        "linked.zip",
    }
    names = [p.relfn_unix for p in backend.get_all_packages()]
    assert set(names[:-1]) == {"a.zip", "linked.zip"}
    assert names[-1] == "nested/b.zip"
    for name in ("a.zip", "b.zip", "bad.whl", "linked.zip"):
        assert backend.exists(name)
    for name in ("c.zip", "external.zip", "loop.zip", "pipe.zip"):
        assert not backend.exists(name)


@pytest.mark.parametrize("trust_links", ["0", "1"])
def test_live_conflicts_across_flat_and_nested_roots(
    tmp_path, monkeypatch, trust_links
):
    monkeypatch.setenv("PYPISERVER_TRUST_DIR_LINKS", trust_links)
    roots = [tmp_path / "first", tmp_path / "second"]
    for root in roots:
        root.mkdir()
    backend = SimpleFileBackend(Namespace(roots=roots, hash_algo=None))
    name = "new-1.zip"
    assert not backend.exists(name)
    path = roots[1] / name
    path.touch()
    assert backend.exists(name)
    path.unlink()
    assert not backend.exists(name)
    create_path(roots[1], Path("nested") / name)
    assert backend.exists(name)
    (roots[1] / "nested" / name).unlink()
    assert not backend.exists(name)


@pytest.mark.skipif(os.name != "posix", reason="POSIX project layout")
@pytest.mark.parametrize("backend", ["simple-dir", "cached-dir"])
def test_organized_conflicts_are_live_across_roots(
    tmp_path, monkeypatch, backend
):
    monkeypatch.setenv("PYPISERVER_TRUST_PROJECT_LAYOUT", "1")
    roots = [tmp_path / "first", tmp_path / "second"]
    for root in roots:
        (root / "aaa-bbb").mkdir(parents=True)
    proxy = app(
        roots=roots, auto_subdir=True, backend_arg=backend
    )._pypiserver_config.backend
    name = "aaa_bbb_0.0.1.tar.gz"
    assert not proxy.exists(name)
    with monkeypatch.context() as patch:
        patch.setattr(os, "scandir", lambda _: pytest.fail("rescanned tree"))
        for folder in (roots[1], roots[0] / "aaa-bbb", roots[1] / "aaa-bbb"):
            for filename in (name, name + ".asc"):
                path = folder / filename
                path.touch()
                assert proxy.exists(filename)
                path.unlink()
                assert not proxy.exists(filename)


@pytest.mark.parametrize("trusted", ["0", "1"])
def test_mixed_layout_keeps_recursive_conflicts(tmp_path, monkeypatch, trusted):
    monkeypatch.setenv("PYPISERVER_TRUST_PROJECT_LAYOUT", trusted)
    create_path(tmp_path, Path("legacy/sub/demo-1.zip"))
    backend = SimpleFileBackend(
        Namespace(roots=[tmp_path], hash_algo=None, auto_subdir=True)
    )
    assert not backend.exists("demo-2.zip")
    assert backend.exists("demo-1.zip")
    create_path(tmp_path, Path("legacy/other/demo-2.zip"))
    assert backend.exists("demo-2.zip")


def test_upload_check_does_not_ignore_unreadable_directory(
    tmp_path, monkeypatch
):
    backend = SimpleFileBackend(Namespace(roots=[tmp_path], hash_algo=None))
    original = os.scandir
    subdir = tmp_path / "nested"
    subdir.mkdir()
    (subdir / "existing.zip").touch()

    def scan(path):
        if path == str(subdir):
            raise PermissionError(path)
        return original(path)

    monkeypatch.setattr(os, "scandir", scan)
    with pytest.raises(PermissionError):
        backend.exists("existing.zip")


@pytest.mark.parametrize("failure", [errno.EMFILE, errno.EACCES, errno.EIO])
@pytest.mark.parametrize("nested", [False, True])
def test_failed_scan_is_not_cached(tmp_path, monkeypatch, failure, nested):
    from pypiserver.backend import _scan_listing
    from pypiserver.cache import CacheManager

    (tmp_path / "root-1.zip").touch()
    create_path(tmp_path, Path("sub/demo-1.zip"))
    directory = tmp_path / "sub" if nested else tmp_path
    cache = CacheManager()
    scan = os.scandir

    def fail(path):
        if path == str(directory):
            raise OSError(failure, os.strerror(failure), path)
        return scan(path)

    try:
        cache.listdir(tmp_path, _scan_listing)
        cache.invalidate_root_cache(tmp_path)
        with monkeypatch.context() as patch:
            patch.setattr(os, "scandir", fail)
            with pytest.raises(OSError) as exc:
                cache.listdir(tmp_path, _scan_listing)
            assert exc.value.errno == failure
        listing = cache.listdir(tmp_path, _scan_listing)
        assert set(listing.files) == {"root-1.zip", "sub/demo-1.zip"}
    finally:
        cache.close()


@pytest.fixture
def indexed(tmp_path, monkeypatch):
    monkeypatch.delenv("PYPISERVER_CACHE_DIR", raising=False)
    roots = [tmp_path / "first", tmp_path / "second"]
    for root in roots:
        root.mkdir()
        create_path(root, Path("nested/Demo_pkg-1.0.zip"))
    create_path(roots[1], Path("demo.pkg-2.0.zip"))
    create_path(roots[0], Path(".hidden/demo.pkg-3.0.zip"))
    create_path(roots[0], Path("bad.whl"))
    application = app(roots=roots, backend_arg="cached-dir")
    backend = application._pypiserver_config.backend
    try:
        yield backend
    finally:
        backend.backend.cache_manager.close()


def test_preload_reuses_only_visible_paths(tmp_path, monkeypatch):
    from pypiserver import backend

    monkeypatch.setenv("PYPISERVER_PRELOAD_METADATA", "1")
    retained = tmp_path / "Demo_pkg-1.0.zip"
    removed = tmp_path / "old-2.zip"
    retained.write_bytes(b"before")
    removed.touch()
    scanned = []
    scan = backend._scan_listing

    def record_scan(root, preloaded=None):
        scanned.append(root)
        return scan(root, preloaded)

    monkeypatch.setattr(backend, "_scan_listing", record_scan)
    application = app(roots=[tmp_path], backend_arg="cached-dir")
    assert scanned == [tmp_path.resolve()]
    proxy = application._pypiserver_config.backend
    removed.unlink()
    retained.write_bytes(b"replacement")
    (tmp_path / "new-3.zip").touch()
    parse = backend.guess_pkgname_and_version

    def parse_new(name):
        assert name != retained.name, "reparsed a preloaded filename"
        return parse(name)

    monkeypatch.setattr(backend, "guess_pkgname_and_version", parse_new)
    try:
        assert proxy.get_projects() == {"demo-pkg", "new"}
        pkg = next(iter(proxy.find_project_packages("demo-pkg")))
        assert pkg.fname_and_hash == retained.name + "#" + digest_file(
            retained, "sha256"
        )
    finally:
        proxy.backend.cache_manager.close()


def test_preloaded_links_follow_live_digest_and_watch_renewal(
    tmp_path, monkeypatch
):
    monkeypatch.setenv("PYPISERVER_PRELOAD_METADATA", "1")
    path = tmp_path / "demo-1.zip"
    path.write_bytes(b"before")
    application = app(roots=[tmp_path], backend_arg="cached-dir")
    proxy = application._pypiserver_config.backend
    cache = proxy.backend.cache_manager
    try:
        (pkg,) = proxy.get_all_packages()
        before = pkg.fname_and_hash
        with monkeypatch.context() as patch:
            patch.setattr(proxy.backend, "digest", lambda p: "sha256=custom")
            assert pkg.fname_and_hash == path.name + "#sha256=custom"
        path.write_bytes(b"after")
        cache.invalidate_root_cache(tmp_path)
        (current,) = proxy.get_sorted_packages()
        assert current.fname_and_hash != before
        assert current.fname_and_hash == path.name + "#" + digest_file(
            path, "sha256"
        )
        path.unlink()
        cache.invalidate_root_cache(tmp_path)
        assert not list(proxy.get_sorted_packages())
    finally:
        cache.close()


@pytest.mark.parametrize("change", ["replace", "reorder", "remove", "nested"])
def test_preload_checks_live_order_and_contents(tmp_path, monkeypatch, change):
    from pypiserver import backend

    monkeypatch.setenv("PYPISERVER_PRELOAD_METADATA", "1")
    for name in ("demo-1.zip", "demo-2.zip", "bad.whl", ".hidden-1.zip"):
        (tmp_path / name).touch()
    application = app(roots=[tmp_path], backend_arg="cached-dir")
    proxy = application._pypiserver_config.backend
    paths = [Path(pkg.fn) for pkg in listdir(tmp_path)]
    if change == "reorder":
        entries = backend._listed_entries

        def reversed_entries(*args, **kwargs):
            yield from reversed(list(entries(*args, **kwargs)))

        monkeypatch.setattr(backend, "_listed_entries", reversed_entries)
        paths.reverse()
    elif change == "remove":
        paths.pop().unlink()
    elif change == "nested":
        (tmp_path / "sub").mkdir()
        paths[-1] = paths[-1].rename(tmp_path / "sub/demo-3.zip")
    else:
        paths[0].write_bytes(b"different bytes")
    try:
        matches = list(proxy.find_project_packages("demo"))
        assert [Path(pkg.fn) for pkg in matches] == paths
        assert proxy.package_count() == len(paths)
        assert all(proxy.find_file(p.relfn_unix) is p for p in matches)
        digest = digest_file(paths[0], "sha256")
        assert matches[0].fname_and_hash.endswith(digest)
        proxy.add_package("other-1.zip", BytesIO(b"new"))
        assert proxy.get_projects() == {"demo", "other"}
    finally:
        proxy.backend.cache_manager.close()


@pytest.mark.skipif(os.name != "posix", reason="POSIX byte filenames")
def test_preload_exact_path_boundaries(tmp_path, monkeypatch):
    monkeypatch.setenv("PYPISERVER_PRELOAD_METADATA", "1")
    original = os.fsdecode(b"demo-\xff.zip.tar.gz")
    replacement = os.fsdecode(b"demo-\xff.zip")
    (tmp_path / original).touch()
    application = app(roots=[tmp_path], backend_arg="cached-dir")
    proxy = application._pypiserver_config.backend
    (tmp_path / original).rename(tmp_path / replacement)
    try:
        assert proxy.find_file(original) is None
        assert proxy.find_file(replacement).relfn == replacement
    finally:
        proxy.backend.cache_manager.close()


def test_simple_sorted_packages_observe_external_edits(tmp_path):
    application = app(roots=[tmp_path], backend_arg="simple-dir")
    proxy = application._pypiserver_config.backend
    old = tmp_path / "demo-10.zip"
    old.touch()
    (pkg,) = proxy.get_sorted_packages()
    assert pkg.fname_and_hash == old.name + "#" + digest_file(old, "sha256")
    (tmp_path / "demo-2.zip").touch()
    assert [p.version for p in proxy.get_sorted_packages()] == ["2", "10"]
    old.unlink()
    assert [p.version for p in proxy.get_sorted_packages()] == ["2"]


def test_sorted_packages_preserve_ties_and_follow_version_edits(indexed):
    first, second = indexed.backend.roots
    nested = "nested/Demo_pkg-1.0.zip"
    original = list(indexed.get_sorted_packages())
    assert [Path(p.fn) for p in original] == [
        second / "demo.pkg-2.0.zip",
        first / nested,
        second / nested,
    ]
    indexed.add_package("demo.pkg-10.zip", BytesIO(b"ten"))
    assert [p.version for p in indexed.get_sorted_packages()] == [
        "2.0",
        "10",
        "1.0",
        "1.0",
    ]
    indexed.remove_package(original[1])
    remaining = list(indexed.get_sorted_packages())
    assert [p.version for p in remaining] == ["2.0", "10", "1.0"]
    assert Path(remaining[-1].root) == second
    before = remaining[1].fname_and_hash
    indexed.add_package("demo.pkg-10.zip", BytesIO(b"replacement"))
    current = list(indexed.get_sorted_packages())
    assert current[1].fname_and_hash != before
    assert current[1].fname_and_hash == "demo.pkg-10.zip#" + digest_file(
        first / "demo.pkg-10.zip", "sha256"
    )


def test_index_keeps_order_and_visibility(indexed):
    assert indexed.package_count() == 3
    assert indexed.get_projects() == {"demo-pkg"}
    matches = list(indexed.find_version("Demo...Pkg", "1.0"))
    assert [Path(p.root).name for p in matches] == ["first", "second"]
    assert indexed.find_file("nested/Demo_pkg-1.0.zip") is matches[0]
    assert indexed.find_file(".hidden/demo.pkg-3.0.zip") is None
    assert indexed.find_file("bad.whl") is None
    assert indexed.exists("bad.whl")
    indexed.remove_package(matches[0])
    assert indexed.find_file("nested/Demo_pkg-1.0.zip").root == matches[1].root
    assert indexed.package_count() == 2


@pytest.mark.skipif(os.name != "posix", reason="Incremental POSIX scans")
def test_addition_respects_reordered_unrelated_releases(indexed, monkeypatch):
    root = indexed.backend.roots[0]
    for name in ("other-1.zip", "other-1.tar.gz"):
        (root / name).touch()
    old = [p.relfn for p in indexed.find_project_packages("other")]
    indexed.add_package("fresh-1.zip", BytesIO(b"x"))
    original = os.listdir

    def reordered(directory):
        if directory == str(root):
            return ["fresh-1.zip", *reversed(old), "nested"]
        return original(directory)

    monkeypatch.setattr(os, "listdir", reordered)
    current = [p.relfn for p in indexed.find_project_packages("other")]
    assert current == old[::-1]


@pytest.mark.skipif(os.name != "posix", reason="Incremental POSIX scans")
def test_flat_index_defers_order_until_needed(tmp_path, monkeypatch):
    first = tmp_path / "demo-1.zip"
    first.touch()
    application = app(roots=[tmp_path], backend_arg="cached-dir")
    proxy = application._pypiserver_config.backend
    try:
        original = next(iter(proxy.find_project_packages("demo")))
        old = proxy.find_file(first.name)
        assert original is old
        real_listdir = os.listdir
        calls = []

        def record(path):
            calls.append(path)
            return real_listdir(path)

        monkeypatch.setattr(os, "listdir", record)
        proxy.add_package("demo-2.zip", BytesIO(b"two"))
        assert proxy.find_file("demo-2.zip").version == "2"
        (old_version,) = proxy.find_version("demo", "1", ordered=False)
        proxy.remove_package(old_version)
        proxy.add_package("extra-1.zip", BytesIO(b"three"))
        assert proxy.package_count() == 2
        assert proxy.get_projects() == {"demo", "extra"}
        assert proxy.find_file(first.name) is None
        assert [
            p.version
            for p in proxy.find_project_packages("demo", ordered=False)
        ] == ["2"]
        assert calls == []
        expected = real_listdir(tmp_path)
        assert [p.relfn for p in proxy.get_all_packages()] == expected
        assert [p.relfn for p in proxy.get_all_packages()] == expected
        assert calls == [tmp_path.resolve()]
        assert proxy.find_file("demo-2.zip").version == "2"
        proxy.remove_package(proxy.find_file("extra-1.zip"))
        assert [p.relfn for p in proxy.get_all_packages()] == ["demo-2.zip"]
    finally:
        proxy.backend.cache_manager.close()


@pytest.mark.skipif(os.name != "posix", reason="Incremental POSIX scans")
@pytest.mark.parametrize("nested", [False, True])
def test_version_only_upload_keeps_index_after_ordered_read(tmp_path, nested):
    folder = tmp_path / "nested" if nested else tmp_path
    folder.mkdir(exist_ok=True)
    (folder / "demo-1.zip").touch()
    application = app(roots=[tmp_path], backend_arg="cached-dir")
    backend = application._pypiserver_config.backend
    try:
        assert backend.get_projects() == {"demo"}
        revision = backend.project_revision()
        backend.add_package("demo-2.zip", BytesIO(b"two"))
        assert {p.version for p in backend.get_all_packages()} == {"1", "2"}
        assert backend.project_revision() == revision
        backend.add_package("demo-3.zip", BytesIO(b"three"))
        assert backend.project_revision() == revision
        backend.add_package("extra-1.zip", BytesIO(b"new project"))
        assert backend.project_revision() != revision
        assert backend.get_projects() == {"demo", "extra"}
    finally:
        backend.backend.cache_manager.close()


def test_scan_keeps_distinct_spellings_and_versions(tmp_path):
    from pypiserver.backend import _scan_listing

    expected = {
        "Demo_pkg-1.0.zip": ("Demo_pkg", "1.0"),
        "demo-pkg-1.0.0-py3-none-any.whl": ("demo-pkg", "1.0.0"),
        "Demo_pkg-1.0.tar.gz": ("Demo_pkg", "1.0"),
    }
    for name in expected:
        (tmp_path / name).touch()
    listing = _scan_listing(tmp_path)
    assert {
        p.relfn: (p.pkgname, p.version) for p in listing.projects["demo-pkg"]
    } == expected


@pytest.mark.skipif(os.name != "posix", reason="Incremental POSIX scans")
def test_snapshot_after_batched_removals_and_republication(tmp_path):
    from pypiserver.backend import _refresh_listing, _scan_listing

    original = tmp_path / "original-1.zip"
    original.touch()
    old = _scan_listing(tmp_path)
    assert set(old.projects) == {"original"}
    paths = [tmp_path / f"pkg{i}-1.zip" for i in range(1025)]
    for path in paths:
        path.touch()
    first = _refresh_listing(tmp_path, old, {str(p) for p in paths[:600]})
    original.unlink()
    second = _refresh_listing(
        tmp_path, first, {str(original), *(str(p) for p in paths[600:])}
    )
    assert len(second) == len(second.files) == len(second.projects) == 1025
    assert original.name not in second.files
    assert {p.fn for p in second} == {str(p) for p in paths}
    original.touch()
    paths[0].unlink()
    third = _refresh_listing(tmp_path, second, {str(original), str(paths[0])})
    assert third.files[original.name].pkgname == "original"
    assert "pkg0" not in third.projects and "pkg0" in second.projects
    assert set(first.projects) == {"original", *(f"pkg{i}" for i in range(600))}
    assert list(old.files) == [original.name]


@pytest.mark.skipif(os.name != "posix", reason="Incremental POSIX scans")
def test_nested_index_defers_order_and_keeps_snapshots(indexed, monkeypatch):
    backend = indexed.backend
    root = backend.roots[0]
    old = next(backend._listings())
    original = old.projects["demo-pkg"][0]
    assert old.files[original.relfn_unix] is original
    path = root / "nested" / "Demo_pkg-2.zip"
    with monkeypatch.context() as patch:
        patch.setattr(os, "listdir", lambda _: pytest.fail("ordered too soon"))
        path.touch()
        backend.cache_manager.invalidate_file(path)
        new = indexed.find_file("nested/Demo_pkg-2.zip")
        assert new.version == "2"
        assert indexed.package_count() == 4
        indexed.remove_package(original)
        matches = indexed.find_version("demo-pkg", "2", ordered=False)
        assert list(matches) == [new]
        assert indexed.package_count() == 3
    assert list(old) == [original]
    assert old.projects["demo-pkg"] == [original]
    assert [p.fn for p in indexed.get_all_packages()] == [
        p.fn for folder in backend.roots for p in listdir(folder)
    ]


@pytest.mark.skipif(not sys.platform.startswith("linux"), reason="inotify")
def test_external_mkdir_and_subsequent_writes_keep_watch(tmp_path):
    application = app(roots=[tmp_path], backend_arg="cached-dir")
    backend = application._pypiserver_config.backend
    cache = backend.backend.cache_manager
    try:
        assert backend.package_count() == 0
        worker = cache._worker()
        directory = worker.watch(str(tmp_path))
        folder = tmp_path / "new"
        folder.mkdir()
        for name in ("new-1.zip", "new-2.zip"):
            (folder / name).touch()
            deadline = time.monotonic() + 5
            while backend.find_file("new/" + name) is None:
                if time.monotonic() >= deadline:
                    pytest.fail(f"Missing new file {name}")
                time.sleep(0.01)
            assert worker.watch(str(tmp_path)) is directory
        assert [p.fn for p in backend.get_all_packages()] == [
            p.fn for p in listdir(tmp_path)
        ]
    finally:
        cache.close()


@pytest.mark.skipif(not sys.platform.startswith("linux"), reason="inotify")
def test_shared_watch_takeover_and_missed_uploads(tmp_path, monkeypatch):
    from pypiserver import _changes, cache

    root = tmp_path / "packages"
    root.mkdir()
    monkeypatch.setenv("PYPISERVER_CACHE_DIR", str(tmp_path / "state"))

    def storage():
        return app(
            roots=[root], backend_arg="cached-dir", auto_subdir=True
        )._pypiserver_config.backend

    owner, follower, writer = storage(), storage(), storage()
    first = owner.backend.cache_manager
    second = follower.backend.cache_manager
    try:
        assert owner.package_count() == follower.package_count() == 0
        assert first._worker().observer.is_alive()
        assert second._worker().observer is None
        # The uploading process need not have a listing or receive any events.
        with monkeypatch.context() as patch:
            patch.setattr(cache._Directory, "dispatch", lambda *_: None)
            writer.add_package("Demo_pkg-1.zip", BytesIO(b"first"))
            name = "demo-pkg/Demo_pkg-1.zip"
            for reader in (owner, follower):
                assert reader.find_file(name).version == "1"
            original = follower.digest(follower.find_file(name))
            writer.add_package("Demo_pkg-1.zip", BytesIO(b"second"))
            assert follower.digest(follower.find_file(name)) != original
            # Lagging readers must recover even after losing their cursor.
            patch.setattr(_changes, "_LIMIT", 1)
            writer.add_package("next-1.zip", BytesIO(b"data"))
            writer.remove_package(owner.find_file(name))
            assert follower.get_projects() == {"next"}
            assert follower.find_file(name) is None
        first.close()
        (root / "unreported-1.zip").touch()
        assert follower.get_projects() == {"next", "unreported"}
        assert second._worker().observer.is_alive()
        (root / "live-1.zip").touch()
        deadline = time.monotonic() + 5
        while follower.find_file("live-1.zip") is None:
            if time.monotonic() >= deadline:
                pytest.fail("successor did not observe external publication")
            time.sleep(0.01)
    finally:
        for reader in (owner, follower, writer):
            reader.backend.cache_manager.close()


@pytest.mark.skipif(not sys.platform.startswith("linux"), reason="inotify")
def test_independent_watches_when_locking_unavailable(tmp_path, monkeypatch):
    from pypiserver._changes import Changes
    from pypiserver.cache import CacheManager

    def unavailable(self):
        raise OSError(errno.ENOLCK, "locking unavailable")

    root = tmp_path / "packages"
    root.mkdir()
    monkeypatch.setenv("PYPISERVER_CACHE_DIR", str(tmp_path / "state"))
    monkeypatch.setattr(Changes, "claim", unavailable)
    cache = CacheManager()
    try:
        assert not cache.listdir(root, listdir)
        (root / "live-1.zip").touch()
        deadline = time.monotonic() + 5
        while "live-1.zip" not in cache.listdir(root, listdir).files:
            if time.monotonic() >= deadline:
                pytest.fail("independent watch missed a file")
            time.sleep(0.01)
    finally:
        cache.close()


@pytest.mark.skipif(not sys.platform.startswith("linux"), reason="inotify")
def test_watch_limit_does_not_freeze_index(tmp_path, monkeypatch):
    from watchdog.observers import Observer

    from pypiserver.cache import CacheManager

    def exhausted(*args, **kwargs):
        raise OSError(errno.ENOSPC, "watch limit")

    cache = CacheManager()
    try:
        with monkeypatch.context() as patch:
            patch.setattr(Observer, "schedule", exhausted)
            assert not cache.listdir(tmp_path, listdir)
            (tmp_path / "visible-1.zip").touch()
            assert "visible-1.zip" in cache.listdir(tmp_path, listdir).files
        cache._worker().directories[str(tmp_path)].renew_at = 0
        assert cache._worker().watch(str(tmp_path)).emitter.is_alive()
    finally:
        cache.close()


@pytest.mark.parametrize("failure", ["observer", "emitter", "missed"])
def test_watch_recovery_finds_unreported_files(tmp_path, failure, monkeypatch):
    from pypiserver import cache as cache_module

    events = []
    monkeypatch.setattr(cache_module, "metrics", Namespace(add=events.append))
    cache = cache_module.CacheManager()
    try:
        worker = cache._worker()
        assert not cache.listdir(tmp_path, listdir)
        directory = worker.watch(str(tmp_path))
        if failure == "missed":
            directory.renew_at = 0
        else:
            thread = (
                worker.observer if failure == "observer" else directory.emitter
            )
            thread.stop()
            thread.join(timeout=3)
            assert not thread.is_alive()
        (tmp_path / "fresh-1.zip").touch()
        assert list(cache.listdir(tmp_path, listdir).files) == ["fresh-1.zip"]
        assert worker.watch(str(tmp_path)) is not directory
        assert events.count("watcher_errors") == (failure != "missed")
    finally:
        cache.close()


def test_refresh_keeps_previous_project_and_file_snapshots(indexed):
    backend = indexed.backend
    before = next(backend._listings())
    old_files = before.files
    old_project = before.projects["demo-pkg"]
    name = "demo.pkg-2.1.zip"
    indexed.add_package(name, BytesIO(b"new version"))
    after = next(backend._listings())
    assert name not in old_files
    assert [p.version for p in old_project] == ["1.0"]
    assert [p.version for p in after.projects["demo-pkg"]] == ["2.1", "1.0"]
    indexed.remove_package(after.files[name])
    assert name in after.files
    assert [p.version for p in after.projects["demo-pkg"]] == ["2.1", "1.0"]
    assert indexed.find_file(name) is None
    assert indexed.get_projects() == {"demo-pkg"}


def test_refresh_preserves_snapshot_and_scan_order(indexed):
    first, second = indexed.backend.roots
    old = list(indexed.get_all_packages())
    indexed.add_package("top-1.zip", BytesIO(b"a"))
    nested = first / "nested" / "extra-1.zip"
    nested.touch()
    indexed.backend.cache_manager.invalidate_file(nested)
    current = list(indexed.get_all_packages())
    assert [pkg.fn for pkg in current] == [
        pkg.fn for root in (first, second) for pkg in listdir(root)
    ]
    assert current[0].relfn == "top-1.zip"
    if os.name == "posix":
        assert indexed.find_file("nested/Demo_pkg-1.0.zip") is old[0]
    assert [pkg.pkgname_norm for pkg in old] == ["demo-pkg"] * 3
    renamed = first / ".hidden" / nested.name
    nested.rename(renamed)
    for path in (nested, renamed):
        indexed.backend.cache_manager.invalidate_file(path)
    assert indexed.find_file("nested/extra-1.zip") is None
    assert "extra" not in indexed.get_projects()


@pytest.mark.skipif(os.name != "posix", reason="Requires POSIX paths")
def test_refresh_handles_symlink_targets_and_literal_backslashes(indexed):
    root = indexed.backend.roots[0]
    target = root / ".payload"
    alias = root / "alias-1.zip"
    alias.symlink_to(target)
    (root / r"sub\file-1.zip").touch()
    assert indexed.find_file("alias-1.zip") is None
    assert indexed.find_file("sub/file-1.zip") is not None
    target.touch()
    indexed.backend.cache_manager.invalidate_file(target)
    assert indexed.find_file("alias-1.zip") is not None
    indexed.add_package("added-1.zip", BytesIO(b"new"))
    assert indexed.find_file("sub/file-1.zip") is not None
    target.unlink()
    indexed.backend.cache_manager.invalidate_file(target)
    assert indexed.find_file("alias-1.zip") is None


def test_index_updates_on_upload_and_overwrite(indexed):
    assert not list(indexed.find_project_packages("fresh"))
    name = "fresh-1.zip"
    indexed.add_package(name, BytesIO(b"one"))
    (pkg,) = indexed.find_project_packages("fresh")
    first_link = pkg.fname_and_hash
    indexed.add_package(name, BytesIO(b"changed"))
    assert pkg.fname_and_hash != first_link
    assert pkg.fname_and_hash == name + "#" + digest_file(pkg.fn, "sha256")
    assert indexed.package_count() == 4


def test_listdir_marks_yanked_package_with_reason(tmp_path):
    create_path(tmp_path, Path("pkg-1.0.zip"))
    (tmp_path / "pkg-1.0.zip.yanked").write_text("  broken build\n")

    (pkg,) = listdir(tmp_path)
    assert pkg.yanked == "broken build"


def test_listdir_marks_yanked_package_without_reason(tmp_path):
    create_path(tmp_path, Path("some/nested/pkg-1.0.zip"))
    create_path(tmp_path, Path("some/nested/pkg-1.0.zip.yanked"))

    (pkg,) = listdir(tmp_path)
    assert pkg.yanked == ""


def test_listdir_doesnt_yank_other_packages(tmp_path):
    create_path(tmp_path, Path("pkg-1.0.zip"))
    create_path(tmp_path, Path("pkg-1.1.zip"))
    create_path(tmp_path, Path("pkg-1.0.zip.yanked"))

    yanked = {pkg.version: pkg.yanked for pkg in listdir(tmp_path)}
    assert yanked == {"1.0": "", "1.1": None}


@pytest.mark.parametrize(
    "path_name",
    ["pkg-1.0.zip.yanked", "pkg-1.0-py3.8.egg.yanked", "orphan-1.0.zip.yanked"],
)
def test_listdir_doesnt_list_yank_markers(tmp_path, path_name):
    create_path(tmp_path, Path(path_name))
    assert not list(listdir(tmp_path))
