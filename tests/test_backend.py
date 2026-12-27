import os
from io import BytesIO
from pathlib import Path

import pytest

from pypiserver import app
from pypiserver.backend import (
    SimpleFileBackend,
    all_listed_files,
    digest_file,
    listdir,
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
