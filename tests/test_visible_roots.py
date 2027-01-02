import os
from hashlib import sha256
from io import BytesIO
from urllib.parse import urlsplit

import pytest
import webtest

from pypiserver import app


@pytest.fixture(params=["simple-dir", "cached-dir"])
def repository(tmp_path, request):
    roots = [tmp_path / "first", tmp_path / "second"]
    for root in roots:
        root.mkdir()
    application = app(roots=roots, backend_arg=request.param)
    backend = application._pypiserver_config.backend.backend
    try:
        yield webtest.TestApp(application), backend, roots
    finally:
        if request.param == "cached-dir":
            backend.cache_manager.close()


def test_metadata_and_digests_follow_download_winner(repository):
    client, backend, (first, second) = repository
    name = "demo-1.zip"
    path = "/packages/" + name
    (first / name).write_bytes(b"first")
    (second / name).write_bytes(b"shadowed")
    marker = first / (name + ".yanked")
    marker.write_text("broken")
    os.utime(first / name, (1000000000, 1000000000))
    os.utime(second / name, (1100000000, 1100000000))

    def check(payload, updated, yanked=None):
        assert client.get(path).body == payload
        href = path + "#sha256=" + sha256(payload).hexdigest()
        for url in ("/packages/", "/simple/demo/?full=1"):
            link, = client.get(url).html("a")
            assert link["href"] == href
            if url.startswith("/simple/"):
                assert link.get("data-yanked") == yanked
        for url in ("/demo/json", "/projects/demo/json"):
            entry, = client.get(url).json["releases"]["1"]
            assert urlsplit(entry["url"]).path == path
            assert entry["size"] == len(payload)
            assert entry["upload_time_iso_8601"] == updated
        detail = client.get("/projects/demo/releases").json
        version, = detail["versions"]
        assert version["files"] == 1
        assert version["updated"] == updated
        assert version["status"] == ("yanked" if yanked else "stable")
        latest = None if yanked else "1"
        assert detail["latest"] == latest
        summary = client.get("/projects.json").json["projects"]["demo"]
        assert summary["version"] == latest
        assert summary.get("size") == (None if yanked else len(payload))
        file, = client.get("/projects/demo/releases/1/files").json["files"]
        assert file["href"] == href
        assert file.get("yanked") == yanked
        assert file["size"] == len(payload)
        assert file["upload_time_iso_8601"] == updated

    check(b"first", "2001-09-09T01:46:40.000000Z", "broken")
    marker.unlink()
    if hasattr(backend, "cache_manager"):
        backend.cache_manager.invalidate_file(marker)
    check(b"first", "2001-09-09T01:46:40.000000Z")
    backend.remove_package(backend.find_file(name))
    check(b"shadowed", "2004-11-09T11:33:20.000000Z")
    backend.add_package(name, BytesIO(b"replacement"))
    file, = client.get("/projects/demo/releases/1/files").json["files"]
    assert file["size"] == len(b"replacement")
    assert client.get(path).body == b"replacement"


@pytest.mark.parametrize(
    "url", ["/simple/demo/", "/packages/", "/projects/demo/releases/1/files"]
)
def test_winner_vanishes_during_digest(repository, monkeypatch, url):
    client, backend, (first, second) = repository
    name = "demo-1.zip"
    (first / name).write_bytes(b"gone")
    (second / name).write_bytes(b"backup")
    (second / (name + ".yanked")).write_text("withdrawn")
    digest = backend.digest

    def remove_before_hash(pkg):
        if pkg.fn == str(first / name):
            (first / name).unlink()
        return digest(pkg)

    monkeypatch.setattr(backend, "digest", remove_before_hash)
    response = client.get(url, status=200)
    path = "/packages/" + name
    href = path + "#sha256=" + sha256(b"backup").hexdigest()
    if url.endswith("/files"):
        file, = response.json["files"]
        assert file["href"] == href
        assert file["size"] == 6
        assert file["yanked"] == "withdrawn"
    else:
        link, = response.html("a")
        assert link["href"] == href
        if url.startswith("/simple/"):
            assert link["data-yanked"] == "withdrawn"
    assert client.get(path).body == b"backup"


def test_distinct_paths_survive_and_exact_path_beats_alias(repository):
    client, backend, (first, second) = repository
    name = "demo-1.zip"
    for root in first, second:
        (root / "demo").mkdir()
        (root / "demo" / name).write_bytes(root.name.encode())
    (second / name).write_bytes(b"flat")
    files = client.get("/projects/demo/releases/1/files").json["files"]
    paths = [urlsplit(file["href"]).path for file in files]
    assert sorted(paths) == [f"/packages/{name}", f"/packages/demo/{name}"]
    assert client.get(f"/packages/{name}").body == b"flat"
    assert client.get(f"/packages/demo/{name}").body == b"first"
    backend.remove_package(backend.find_file(name))
    assert client.get(f"/packages/{name}").body == b"first"
