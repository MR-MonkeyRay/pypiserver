#! /usr/bin/env py.test

# Builtin imports
import os
import pathlib
import xmlrpc.client as xmlrpclib
from html import unescape
from urllib.parse import urlparse

# Third party imports
import pytest
import webtest

from pypiserver import __main__, _app, bottle_wrapper
from pypiserver.backend import CachingFileBackend

# Local Imports
from tests.test_pkg_helpers import files, invalid_files

# Enable logging to detect any problems with it
##

__main__.init_logging()


@pytest.fixture
def app(tmpdir):
    from pypiserver import app

    return app(
        roots=[pathlib.Path(tmpdir.strpath)],
        authenticate=[],
        password_file=".",
        backend_arg="simple-dir",
    )


@pytest.fixture
def testapp(app):
    """Return a webtest TestApp initiated with pypiserver app"""
    bottle_wrapper.debug(True)
    return webtest.TestApp(app)


@pytest.fixture
def root(tmpdir):
    """Return a pytest temporary directory"""
    return tmpdir


@pytest.fixture
def priv(app):
    b = bottle_wrapper.Bottle()
    b.mount("/priv/", app)
    return b


@pytest.fixture
def testpriv(priv):
    return webtest.TestApp(priv)


@pytest.fixture
def search_xml():
    """Return an xml dom suitable for passing to search"""
    xml = "<xml><methodName>search</methodName><string>test</string></xml>"
    return xml


@pytest.fixture(
    params=[
        "  ",  # Mustcontain test below fails when string is empty.
        "Hey there!",
        "<html><body>Hey there!</body></html>",
    ]
)
def welcome_file_no_vars(request, root):
    """Welcome file fixture

    :param request: pytest builtin fixture
    :param root: root temporary directory
    """
    wfile = root.join("testwelcome.html")
    wfile.write(request.param)

    return wfile


@pytest.fixture()
def welcome_file_all_vars(request, root):
    msg = """
    {{URL}}
    {{VERSION}}
    {{NUMPKGS}}
    {{PACKAGES}}
    {{SIMPLE}}
    """
    wfile = root.join("testwelcome.html")
    wfile.write(msg)

    return wfile


@pytest.fixture
def add_file_to_root(app):
    def file_adder(root, filename, content=""):
        root.join(filename).write(content)
        # bottle has deprecated the use of attribute access
        # in configdicts
        try:
            backend = app.config.backend
            if isinstance(backend, CachingFileBackend):
                backend.cache_manager.invalidate_root_cache(root)
        except AttributeError:
            pass

    return file_adder


def test_root_count(root, testapp, add_file_to_root):
    """Test that the welcome page count updates with added packages

    :param root: root temporary directory fixture
    :param testapp: webtest TestApp
    """
    resp = testapp.get("/")
    resp.mustcontain("PyPI compatible package index serving 0 packages")
    add_file_to_root(root, "Twisted-11.0.0.tar.bz2")
    resp = testapp.get("/")
    resp.mustcontain("PyPI compatible package index serving 1 packages")


@pytest.mark.parametrize(
    "url", ["/", "/simple/", "/projects.json", "/projects.json?names=1"]
)
def test_public_index_validators(testapp, root, url):
    first = testapp.get(url)
    assert first.headers["Cache-Control"] == "public, no-cache"
    headers = {"If-None-Match": first.headers["ETag"]}
    hit = testapp.get(url, headers=headers, status=304)
    assert not hit.body
    if url == "/":
        assert hit.headers["Vary"] == first.headers["Vary"]
        assert set(hit.headers["Vary"].split(", ")) == {
            "X-Forwarded-Host",
            "X-Forwarded-Prefix",
            "X-Forwarded-Proto",
        }
        proxied = testapp.get(
            url, headers={**headers, "X-Forwarded-Host": "repo.test/prefix"}
        )
        proxied.mustcontain("/prefix/simple/")
        assert proxied.headers["Vary"] == first.headers["Vary"]
    root.join("demo-1.zip").write("data")
    updated = testapp.get(url, headers=headers)
    assert updated.headers["ETag"] != first.headers["ETag"]


def test_root_hostname(testapp):
    resp = testapp.get("/", headers={"Host": "systemexit.de"})
    resp.mustcontain(
        "easy_install --index-url http://systemexit.de/simple/ PACKAGE"
    )
    # go("http://systemexit.de/")


def test_root_welcome_msg_no_vars(root, welcome_file_no_vars):
    from pypiserver import app

    app = app(root=root.strpath, welcome_file=welcome_file_no_vars.strpath)
    testapp = webtest.TestApp(app)
    resp = testapp.get("/")
    from pypiserver import __version__ as pver

    resp.mustcontain(welcome_file_no_vars.read(), no=pver)


def test_root_welcome_msg_all_vars(root, welcome_file_all_vars):
    from pypiserver import app

    app = app(root=root.strpath, welcome_file=welcome_file_all_vars.strpath)
    testapp = webtest.TestApp(app)
    resp = testapp.get("/")

    from pypiserver import __version__ as pver

    resp.mustcontain(pver)


def test_root_welcome_msg_antiXSS(testapp):
    """https://github.com/pypiserver/pypiserver/issues/77"""
    resp = testapp.get("/?<alert>Red</alert>", headers={"Host": "somehost.org"})
    resp.mustcontain("alert", "somehost.org", no="<alert>")


def test_root_remove_not_found_msg_antiXSS(testapp):
    """https://github.com/pypiserver/pypiserver/issues/77"""
    resp = testapp.post(
        "/",
        expect_errors=True,
        headers={"Host": "somehost.org"},
        params={
            ":action": "remove_pkg",
            "name": "<alert>Red</alert>",
            "version": "1.1.1",
        },
    )
    resp.mustcontain("alert", "somehost.org", no="<alert>")


def test_packages_redirect(testapp):
    resp = testapp.get("/packages")
    assert resp.status_code >= 300
    assert resp.status_code < 400
    assert resp.location.endswith("/packages/")


def test_packages_stream_in_order_without_hashing_ahead(
    app, root, monkeypatch
):
    for version in range(300):
        root.join(f"demo-{version}.zip").write("")
    backend = app._pypiserver_config.backend.backend
    hashed = []

    def digest(pkg):
        hashed.append(pkg.relfn)
        if pkg.version == "270":
            raise PermissionError(pkg.fn)
        if pkg.version == "271":
            raise IsADirectoryError(pkg.fn)
        return "sha256=example"

    monkeypatch.setattr(backend, "digest", digest)
    environ = webtest.TestRequest.blank("/packages/").environ
    body = app(environ, lambda status, headers, exc_info=None: None)
    try:
        chunks = iter(body)
        first = next(chunks)
        assert 0 < len(hashed) < 300
        complete = first + b"".join(chunks)
        assert hashed == [f"demo-{i}.zip" for i in range(300)]
        assert complete.count(b"#sha256=example") == 298
        assert b"demo-270.zip" not in complete
        assert b"demo-271.zip" not in complete
        assert b"demo-299.zip" in complete
        assert complete.rstrip().endswith(b"</html>")
    finally:
        body.close()


def test_archive_skips_unreadable_page_without_losing_later_files(
    app, root, monkeypatch
):
    for version in range(257):
        root.join(f"demo-{version}.zip").write("")

    def digest(pkg):
        if pkg.version != "256":
            raise FileNotFoundError(pkg.fn)
        return "sha256=available"

    monkeypatch.setattr(app._pypiserver_config.backend.backend, "digest", digest)
    body = webtest.TestApp(app).get("/packages/").body
    assert body.count(b"<a href=") == 1
    assert b"demo-256.zip#sha256=available" in body
    assert body.rstrip().endswith(b"</html>")


def test_cached_archive_order_updates_versions_and_digests(tmp_path):
    from io import BytesIO

    from pypiserver import app

    roots = [tmp_path / "first", tmp_path / "second"]
    for root in roots:
        root.mkdir()
    (roots[1] / "demo-10.zip").touch()
    application = app(roots=roots, backend_arg="cached-dir")
    client = webtest.TestApp(application)
    backend = application._pypiserver_config.backend
    try:
        backend.add_package("demo-2.zip", BytesIO(b"a"))
        first = client.get("/packages/")
        assert [a.text for a in first.html("a")] == [
            "demo-2.zip",
            "demo-10.zip",
        ]
        backend.add_package("demo-2.zip", BytesIO(b"b"))
        second = client.get("/packages/")
        assert first.html("a")[0]["href"] != second.html("a")[0]["href"]
        backend.add_package("demo-7.zip", BytesIO(b"c"))
        backend.remove_package(backend.find_file("demo-2.zip"))
        assert [a.text for a in client.get("/packages/").html("a")] == [
            "demo-7.zip",
            "demo-10.zip",
        ]
    finally:
        backend.backend.cache_manager.close()


def test_packages_empty(testapp):
    resp = testapp.get("/packages/")
    assert len(resp.html("a")) == 0


def test_metrics_count_full_get_and_include_partial_bytes_only(tmp_path):
    import json
    import subprocess
    import sys

    (tmp_path / "demo-1.zip").write_bytes(b"abcdef")
    script = """
import sys, webtest
from pypiserver import app
from pypiserver._metrics import metrics
client = webtest.TestApp(app(roots=[sys.argv[1]], backend_arg='cached-dir'))
client.get('/')
client.head('/')
client.post('/', {':action': 'file_upload'}, status=401)
client.get('/simple/demo/?private-value')
client.get('/simple/demo/')
url = '/packages/demo-1.zip'
client.head(url)
client.get(url)
client.get(url, headers={'Range': 'bytes=1-2'}, status=206)
client.get(url, headers={'Range': 'bytes=-1'}, status=206)
if metrics is not None:
    metrics._next_log = 0
client.get('/health')
client.app._pypiserver_config.backend.backend.cache_manager.close()
"""
    for enabled in ("0", "1"):
        result = subprocess.run(
            [sys.executable, "-c", script, str(tmp_path)],
            env={**os.environ, "PYPISERVER_METRICS": enabled},
            capture_output=True,
            text=True,
            timeout=10,
            check=True,
        )
        lines = [
            line.split("pypiserver_metrics ", 1)[1]
            for line in result.stderr.splitlines()
            if "pypiserver_metrics " in line
        ]
        if enabled == "0":
            assert not lines
            continue
        assert len(lines) == 2
        assert "private-value" not in result.stderr
        counts = json.loads(lines[-1])
        assert counts["requests"] == 10
        assert counts["home_requests"] == 2
        assert counts["responses_401"] == 1
        assert counts["project_requests"] == 2
        assert counts["download_requests"] == 4
        assert 0 < counts["project_request_seconds"] <= counts["request_seconds"]
        assert "demo" not in lines[-1]
        assert counts["responses_206"] == 2
        assert counts["downloads"] == 1
        assert counts["download_bytes"] == 9
        assert counts["page_misses"] == counts["page_hits"] == 1


def test_health_default_endpoint(testapp):
    resp = testapp.get("/health")
    assert resp.status_int == 200
    assert "Ok" in resp


def test_health_customized_endpoint(root):
    from pypiserver import app

    _app = app(root=root.strpath, health_endpoint="/healthz")
    testapp = webtest.TestApp(_app)
    resp = testapp.get("/healthz")
    assert resp.status_int == 200
    assert "Ok" in resp


def test_health_invalid_customized_endpoint(root):
    from pypiserver import app

    with pytest.raises(RuntimeError, match="overlaps with existing routes"):
        app(root=root.strpath, health_endpoint="/simple")


def test_favicon(testapp):
    testapp.get("/favicon.ico", status=404)


@pytest.mark.parametrize(
    "protocol,status", [("HTTP/1.0", 302), ("HTTP/1.1", 303)]
)
def test_fallback(testapp, monkeypatch, protocol, status):
    import socket

    def unexpected_network(*args, **kwargs):
        pytest.fail("Only the client should contact the fallback index")

    monkeypatch.setattr(socket, "getaddrinfo", unexpected_network)
    monkeypatch.setattr(socket.socket, "connect", unexpected_network)
    url = "/simple/pypiserver/"
    for method in (testapp.get, testapp.head):
        resp = method(
            url, extra_environ={"SERVER_PROTOCOL": protocol}, status=status
        )
        assert resp.headers["Location"] == "https://pypi.org/simple/pypiserver/"
        assert resp.headers["Cache-Control"] == "no-store"
        assert resp.body == b""

    testapp.post(
        "/",
        params={":action": "file_upload"},
        upload_files=[("content", "pypiserver-1.zip", b"local")],
    )
    testapp.get(url, status=200).mustcontain("pypiserver-1.zip")


@pytest.mark.parametrize(
    "headers,fallback",
    [
        ({"Host": "repo.test:80"}, "http://REPO.test/simple/"),
        ({"Host": "repo.test"}, "/simple/"),
        ({"Host": "repo.test"}, "http://repo.test/"),
        ({"X-Forwarded-Host": "repo.test/"}, "http://repo.test/simple"),
        (
            {
                "X-Forwarded-Host": "repo.test/priv/",
                "X-Forwarded-Proto": "https",
            },
            "https://repo.test:443/priv/simple/",
        ),
        (
            {"Host": "repo.test", "X-Forwarded-Prefix": "/priv/"},
            "http://repo.test/priv/simple",
        ),
    ],
)
def test_fallback_does_not_redirect_back_to_self(testapp, headers, fallback):
    testapp.app._pypiserver_config.fallback_url = fallback
    resp = testapp.get("/simple/demo/?ignored=1", headers=headers, status=404)
    assert "Location" not in resp.headers
    assert resp.headers["Cache-Control"] == "no-store"


def test_fallback_rejects_malformed_proxy_port(testapp):
    headers = {"X-Forwarded-Host": "repo.test:bad"}
    testapp.get("/simple/demo/", headers=headers, status=400)


@pytest.mark.parametrize(
    "fallback",
    ["http://repo.test/simple", "http://repo.test:8080/priv/simple"],
)
def test_fallback_allows_another_index_on_same_host(app, testpriv, fallback):
    app._pypiserver_config.fallback_url = fallback
    headers = {"Host": "repo.test"}
    resp = testpriv.get("/priv/simple/demo/", headers=headers, status=302)
    assert resp.location == f"{fallback}/demo/"
    app._pypiserver_config.fallback_url = "/priv/simple"
    testpriv.get("/priv/simple/demo/", headers=headers, status=404)


def test_health_during_fallback_lookup(app, monkeypatch):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Event

    started = Event()
    release = Event()
    backend = app._pypiserver_config.backend
    lookup = backend.find_project_packages

    def slow_lookup(*args, **kwargs):
        started.set()
        assert release.wait(5)
        return lookup(*args, **kwargs)

    monkeypatch.setattr(backend, "find_project_packages", slow_lookup)
    with ThreadPoolExecutor(max_workers=2) as pool:
        pending = pool.submit(webtest.TestApp(app).get, "/simple/demo/")
        try:
            assert started.wait(5)
            probe = pool.submit(webtest.TestApp(app).get, "/health")
            assert probe.result(timeout=2).body == b"Ok"
        finally:
            release.set()
        assert pending.result().location == "https://pypi.org/simple/demo/"


def test_slow_index_does_not_pin_fallback_waiters(tmp_path, monkeypatch):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Event

    from pypiserver import app

    application = app(roots=[tmp_path], backend_arg="cached-dir")
    storage = application._pypiserver_config.backend.backend
    scan = storage._initial_listing
    started = Event()
    release = Event()

    def slow_scan(root):
        started.set()
        assert release.wait(8)
        return scan(root)

    monkeypatch.setattr(storage, "_initial_listing", slow_scan)
    client = webtest.TestApp(application)
    try:
        with ThreadPoolExecutor(max_workers=3) as pool:
            first = pool.submit(client.get, "/simple/new/")
            try:
                assert started.wait(3)
                waiting = [
                    pool.submit(
                        webtest.TestApp(application).get, path, status=503
                    )
                    for path in ("/simple/missing/", "/packages/")
                ]
                probe = pool.submit(webtest.TestApp(application).get, "/health")
                assert probe.result(timeout=3).body == b"Ok"
                for pending in waiting:
                    response = pending.result(timeout=3)
                    assert response.headers["Retry-After"] == "1"
                    assert "Location" not in response.headers
                (tmp_path / "new-1.zip").touch()
            finally:
                release.set()
            first.result().mustcontain("new-1.zip")
        client.get("/simple/missing/", status=302)
    finally:
        storage.cache_manager.close()


def test_no_fallback(testapp):
    testapp.app._pypiserver_config.disable_fallback = True
    for url in ("/simple/pypiserver/", "/packages/pypiserver-1.zip"):
        resp = testapp.get(url, status=404)
        assert resp.headers["Cache-Control"] == "no-store"


def test_serve_no_dotfiles(root, testapp):
    root.join(".foo-1.0.zip").write("secret")
    testapp.get("/packages/.foo-1.0.zip", status=404)


def test_packages_list_no_dotfiles(root, testapp):
    root.join(".foo-1.0.zip").write("secret")
    resp = testapp.get("/packages/")
    assert "foo" not in resp


def test_simple_redirect(testapp):
    resp = testapp.get("/simple")
    assert resp.status_code >= 300
    assert resp.status_code < 400
    assert resp.location.endswith("/simple/")


def test_simple_list_no_dotfiles(root, testapp):
    root.join(".foo-1.0.zip").write("secret")
    resp = testapp.get("/simple/")
    assert "foo" not in resp


def test_simple_list_no_dotfiles2(root, testapp):
    root.join(".foo-1.0.zip").write("secret")
    resp = testapp.get("/simple/")
    assert resp.html("a") == []


def test_serve_no_dotdir(root, testapp):
    root.mkdir(".subdir").join("foo-1.0.zip").write("secret")
    testapp.get("/packages/.subdir/foo-1.0.zip", status=404)


def test_packages_list_no_dotdir(root, testapp):
    root.mkdir(".subdir").join("foo-1.0.zip").write("secret")
    resp = testapp.get("/packages/")
    assert "foo" not in resp


def test_simple_list_no_dotdir(root, testapp):
    root.mkdir(".subdir").join("foo-1.0.zip").write("secret")
    resp = testapp.get("/simple/")
    assert "foo" not in resp


def test_simple_list_no_dotdir2(root, testapp):
    root.mkdir(".subdir").join("foo-1.0.zip").write("secret")
    resp = testapp.get("/simple/foo/")
    assert resp.html("a") == []


def test_simple_name_redirect(testapp):
    resp = testapp.get("/simple/foobar")
    assert resp.status_code >= 300
    assert resp.status_code < 400
    assert resp.location.endswith("/simple/foobar/")


@pytest.mark.parametrize(
    "package,normalized",
    [
        ("FooBar", "foobar"),
        ("Foo.Bar", "foo-bar"),
        ("foo_bar", "foo-bar"),
        ("Foo-Bar", "foo-bar"),
        ("foo--_.bar", "foo-bar"),
    ],
)
def test_simple_normalized_name_redirect(testapp, package, normalized):
    resp = testapp.get("/simple/{0}/".format(package))
    assert resp.status_code >= 300
    assert resp.status_code < 400
    assert resp.location.endswith("/simple/{0}/".format(normalized))


@pytest.mark.parametrize(
    ("path", "location"),
    [
        ("/simple/Foo.Bar/", "http://forward.ed/priv/simple/foo-bar/"),
        ("/Foo.Bar/json", "http://forward.ed/priv/foo-bar/json"),
    ],
)
def test_normalized_name_redirect_preserves_proxy_prefix(
    testapp, path, location
):
    resp = testapp.get(path, headers={"X-Forwarded-Host": "forward.ed/priv/"})
    assert resp.location == location


@pytest.mark.parametrize(
    ("path", "location"),
    [
        ("/priv/simple/Foo.Bar/", "/priv/simple/foo-bar/"),
        ("/priv/Foo.Bar/json", "/priv/foo-bar/json"),
    ],
)
def test_normalized_name_redirect_preserves_server_base_url(
    testpriv, path, location
):
    resp = testpriv.get(path, headers={"Host": "pypi.example"})
    assert resp.location == f"http://pypi.example{location}"


def test_simple_index(root, testapp):
    root.join("foobar-1.0.zip").write("")
    root.join("foobar-1.1.zip").write("")
    root.join("foobarbaz-1.1.zip").write("")
    root.join("foobar.baz-1.1.zip").write("")

    resp = testapp.get("/simple/foobar/")
    assert len(resp.html("a")) == 2


def test_simple_index_list(root, testapp):
    root.join("foobar-1.0.zip").write("")
    root.join("foobar-1.1.zip").write("")
    root.join("foobarbaz-1.1.zip").write("")
    root.join("foobar.baz-1.1.zip").write("")

    resp = testapp.get("/simple/")
    assert len(resp.html("a")) == 3


def test_projects_json_reports_latest_version_and_representative_facts(
    tmp_path,
):
    from pypiserver import app

    source = tmp_path / "Foo.Bar-1.0.tar.gz"
    source.write_bytes(b"source")
    os.utime(source, (1704067200, 1704067200))
    (tmp_path / "Foo.Bar-1.0-py3-none-linux.whl").write_bytes(b"binary wheel")
    (tmp_path / "Foo.Bar-2.0rc1-py3-none-any.whl").write_bytes(b"rc")
    (tmp_path / "Foo.Bar-1.0.tar.gz.asc").write_bytes(b"sig")
    (tmp_path / "other-3.0-py3-none-any.whl").write_bytes(b"wheel")
    (tmp_path / "other-3.0.tar.gz").touch()
    (tmp_path / "other-3.0-py3-none-any.whl.asc").touch()
    (tmp_path / "build-3.1.1-2-py3-none-any.whl").touch()
    (tmp_path / "demo-2.0rc1-1abc-py3-none-any.whl").touch()
    (tmp_path / "demo-1.0.zip").touch()
    (tmp_path / "pre-1.0rc1.zip").touch()
    (tmp_path / "pre-2.0.dev1.zip").touch()
    (tmp_path / "integer-2.zip").touch()
    (tmp_path / "integer-3rc1.zip").touch()
    (tmp_path / "legacy-1.0custom.zip").touch()
    (tmp_path / "legacy-2.0rc1.zip").touch()
    (tmp_path / "signed-1.zip.asc").touch()
    (tmp_path / "projects.json-1.zip").touch()
    client = webtest.TestApp(app(roots=[tmp_path], backend_arg="simple-dir"))

    result = client.get("/projects.json").json["projects"]
    assert list(result) == [a.text for a in client.get("/simple/").html("a")]
    assert result["build"]["version"] == "3.1.1-2"
    assert "3.1.1-2" in client.get("/build/json").json["releases"]
    assert result["demo"]["version"] == "1.0"
    assert "2.0rc1-1abc" in client.get("/demo/json").json["releases"]
    assert result["pre"]["version"] == "2.0.dev1"
    assert result["integer"]["version"] == "2"
    assert result["legacy"]["version"] == "1.0custom"
    assert result["signed"] == {"version": "1", "versions": 1}
    assert result["projects-json"]["version"] == "1"
    client.get("/projects.json/json", status=301)
    assert result["foo-bar"]["version"] == "1.0"
    assert result["foo-bar"]["versions"] == 2
    assert result["foo-bar"]["size"] == 6
    assert (
        result["foo-bar"]["upload_time_iso_8601"]
        == "2024-01-01T00:00:00.000000Z"
    )
    assert result["other"]["version"] == "3.0"
    assert result["other"]["size"] == 5


@pytest.mark.skipif(os.name != "posix", reason="Incremental POSIX scans")
def test_summary_tracks_marker_only_changes(tmp_path, monkeypatch):
    from pypiserver import app, cache

    monkeypatch.delenv("PYPISERVER_CACHE_DIR", raising=False)
    monkeypatch.setattr(cache._Directory, "dispatch", lambda *_: None)
    for version in (1, 2):
        (tmp_path / f"demo-{version}.zip").touch()
    marker = tmp_path / "demo-2.zip.yanked"
    client = webtest.TestApp(app(roots=[tmp_path], backend_arg="cached-dir"))
    manager = client.app._pypiserver_config.backend.backend.cache_manager
    try:
        page = client.get("/projects.json")
        assert page.json["projects"]["demo"]["version"] == "2"
        for expected in ("1", "2"):
            if expected == "1":
                marker.write_text("broken")
            else:
                marker.unlink()
            manager.invalidate_file(marker)
            # The detail request consumes the event before the next summary.
            releases = client.get("/projects/demo/releases").json
            assert releases["latest"] == expected
            page = client.get(
                "/projects.json", headers={"If-None-Match": page.headers["ETag"]}
            )
            assert page.json["projects"]["demo"]["version"] == expected
    finally:
        manager.close()


@pytest.mark.skipif(os.name != "posix", reason="Incremental POSIX scans")
def test_summary_refreshes_only_changed_projects(tmp_path, monkeypatch):
    from io import BytesIO

    from pypiserver import app, cache

    monkeypatch.delenv("PYPISERVER_CACHE_DIR", raising=False)
    # Test synchronous invalidations independently of watchdog scheduling.
    monkeypatch.setattr(cache._Directory, "dispatch", lambda *_: None)
    first, second = tmp_path / "a", tmp_path / "b"
    first.mkdir()
    second.mkdir()
    (first / "unchanged-1.zip").touch()
    (second / "Demo_pkg-1.zip").write_bytes(b"old")
    client = webtest.TestApp(
        app(roots=[first, second], backend_arg="cached-dir")
    )
    backend = client.app._pypiserver_config.backend
    manager = backend.backend.cache_manager
    url = "/projects.json"
    try:
        initial = client.get(url)
        assert initial.content_length == len(initial.body)
        assert client.head(url).content_length == len(initial.body)
        assert initial.json["projects"]["demo-pkg"]["size"] == 3
        headers = {"If-None-Match": initial.headers["ETag"]}
        stat = os.stat

        def limited(path, *args, **kwargs):
            assert path != str(first / "unchanged-1.zip")
            return stat(path, *args, **kwargs)

        with monkeypatch.context() as patch:
            patch.setattr(os, "stat", limited)
            client.get(url, headers=headers, status=304)
            backend.add_package("demo_pkg-2.zip", BytesIO(b"two"))
            client.get("/demo-pkg/json")  # Consume the event and restore order.
            newer = client.get(url, headers=headers)
            entry = newer.json["projects"]["demo-pkg"]
            assert (entry["version"], entry["versions"]) == ("2", 2)
            backend.add_package("demo_pkg-2.zip", BytesIO(b"longer"))
            client.get("/projects.json?names=1")
            replaced = client.get(
                url, headers={"If-None-Match": newer.headers["ETag"]}
            )
            assert replaced.json["projects"]["demo-pkg"]["size"] == 6
            backend.remove_package(backend.find_file("demo_pkg-2.zip"))
            assert client.get(url).body == initial.body
            backend.remove_package(backend.find_file("Demo_pkg-1.zip"))
            assert list(client.get(url).json["projects"]) == ["unchanged"]
            for name in ("zulu", "alpha"):
                backend.add_package(f"{name}-1.zip", BytesIO(b"1"))
            expected = ["alpha", "unchanged", "zulu"]
            assert list(client.get(url).json["projects"]) == expected
            assert client.get(url + "?names=1").json["names"] == expected
    finally:
        manager.close()


def test_summary_revalidates_after_watch_reset_with_preload(
    tmp_path, monkeypatch
):
    from pypiserver import app

    monkeypatch.setenv("PYPISERVER_PRELOAD_METADATA", "1")
    path = tmp_path / "demo-1.zip"
    path.touch()
    client = webtest.TestApp(app(roots=[tmp_path], backend_arg="cached-dir"))
    manager = client.app._pypiserver_config.backend.backend.cache_manager
    try:
        before = client.get("/projects.json")
        path.write_bytes(b"changed")
        manager.invalidate_root_cache(tmp_path)
        headers = {"If-None-Match": before.headers["ETag"]}
        after = client.get("/projects.json", headers=headers)
        assert after.json["projects"]["demo"]["size"] == 7
    finally:
        manager.close()


def test_project_names_do_not_stat_representatives(root, testapp, monkeypatch):
    paths = set()
    for name in ("Zulu-1.zip", "Foo.bar-1.zip", "Foo_bar-2.zip"):
        path = root.join(name)
        path.write("data")
        paths.add(path.strpath)
    stat = os.stat

    def no_package_stat(filename, *args, **kwargs):
        assert filename not in paths
        return stat(filename, *args, **kwargs)

    monkeypatch.setattr(os, "stat", no_package_stat)
    result = testapp.get("/projects.json?names=1")
    assert result.json == {"names": ["foo-bar", "zulu"]}


@pytest.mark.parametrize("url", ["/projects.json", "/demo/json"])
def test_json_validators_track_size_and_mtime_independently(testapp, root, url):
    path = root.join("demo-1.zip")
    headers = {}
    for size, time, stamp in (
        (1, 1704067200, "2024-01-01T00:00:00.000000Z"),
        (2, 1704067200, "2024-01-01T00:00:00.000000Z"),
        (2, 1704067201, "2024-01-01T00:00:01.000000Z"),
    ):
        path.write("x" * size)
        os.utime(path, (time, time))
        result = testapp.get(url, headers=headers)
        headers = {"If-None-Match": result.headers["ETag"]}
        testapp.get(url, headers=headers, status=304)
        data = result.json
        if url == "/projects.json":
            entry = data["projects"]["demo"]
        else:
            entry = data["releases"]["1"][0]
        assert entry["size"] == size
        assert entry["upload_time_iso_8601"] == stamp


def test_json_omits_unavailable_facts_after_listing(testapp, root, monkeypatch):
    path = root.join("demo-1.zip")
    path.write("x")
    stat = os.stat

    def deny(filename, *args, **kwargs):
        if filename == path.strpath:
            raise PermissionError
        return stat(filename, *args, **kwargs)

    monkeypatch.setattr(os, "stat", deny)
    summary = testapp.get("/projects.json").json["projects"]["demo"]
    assert summary == {"version": "1", "versions": 1}
    release = testapp.get("/demo/json").json["releases"]["1"][0]
    assert set(release) == {"url"}


def test_list_auth_protects_conditional_responses(tmp_path):
    from pypiserver import app

    client = webtest.TestApp(
        app(
            roots=[tmp_path],
            backend_arg="simple-dir",
            authenticate=["list"],
            auther=lambda user, password: user == "reader" and password == "pw",
        )
    )
    (tmp_path / "demo-1.zip").touch()
    assert client.get("/").headers["Cache-Control"] == "public, no-cache"
    for url in (
        "/projects.json",
        "/projects.json?names=1",
        "/simple/",
        "/simple/demo/",
        "/demo/json",
        "/projects/demo/json",
        "/projects/demo/releases",
        "/projects/demo/releases/1/files",
    ):
        client.authorization = ("Basic", ("reader", "pw"))
        first = client.get(url)
        assert first.headers["Cache-Control"] == "private, no-cache"
        headers = {"If-None-Match": first.headers["ETag"]}
        hit = client.get(url, headers=headers, status=304)
        assert hit.headers["Cache-Control"] == "private, no-cache"
        client.authorization = None
        client.get(url, headers=headers, status=401)


def test_background_reads_require_auth_without_prompting(tmp_path):
    from pypiserver import app

    (tmp_path / "demo-1.zip").touch()
    client = webtest.TestApp(
        app(
            roots=[tmp_path],
            backend_arg="simple-dir",
            authenticate=["download", "update"],
            auther=lambda user, password: user == "reader" and password == "pw",
        )
    )
    url = "/packages/demo-1.zip"
    xhr = {"X-Requested-With": "XMLHttpRequest"}
    for read in (client.get, client.head):
        challenge = read(url, status=401)
        assert challenge.headers["WWW-Authenticate"] == 'Basic realm="pypi"'
        denied = read(url, headers=xhr, status=403)
        assert "WWW-Authenticate" not in denied.headers
        assert denied.headers["Cache-Control"] == "no-store"
    challenge = client.post("/", headers=xhr, status=401)
    assert "WWW-Authenticate" in challenge.headers
    client.authorization = ("Basic", ("reader", "pw"))
    client.get(url, headers=xhr)


def test_cached_index_tracks_roots_and_auth(tmp_path):
    from pypiserver import app

    roots = [tmp_path / "a", tmp_path / "b"]
    for root in roots:
        root.mkdir()
    (roots[1] / "Other-1.zip").touch()
    application = app(roots=roots, backend_arg="cached-dir")
    client = webtest.TestApp(application)
    config = application._pypiserver_config
    backend = config.backend
    try:
        initial = client.get("/simple/")
        initial.mustcontain('href="other/"')
        other = client.get("/simple/", headers={"Host": "other.test"})
        assert other.body == initial.body
        etag = initial.headers["ETag"]
        client.get(
            "/simple/", headers={"If-None-Match": '"old,*,value"'}, status=200
        )
        headers = {"If-None-Match": f'"old", W/{etag}'}
        hit = client.get("/simple/", headers=headers, status=304)
        assert not hit.body and hit.headers["ETag"] == etag
        assert hit.headers["Cache-Control"] == "public, no-cache"
        client.head("/simple/", headers={"If-None-Match": "*"}, status=304)
        config.authenticate = ["list"]
        client.get("/simple/", headers=headers, status=401)
        config.authenticate = []
        client.post(
            "/",
            params={":action": "file_upload"},
            upload_files=[("content", "New_pkg-1.zip", b"data")],
        )
        updated = client.get("/simple/", headers=headers, status=200)
        updated.mustcontain('href="new-pkg/"', 'href="other/"')
        assert updated.headers["ETag"] != etag
        summary = client.get("/projects.json")
        client.post(
            "/",
            params={":action": "file_upload"},
            upload_files=[("content", "New_pkg-2.zip", b"next")],
        )
        client.get(
            "/simple/",
            headers={"If-None-Match": updated.headers["ETag"]},
            status=304,
        )
        refreshed = client.get(
            "/projects.json",
            headers={"If-None-Match": summary.headers["ETag"]},
        )
        assert refreshed.json["projects"]["new-pkg"]["version"] == "2"
        (pkg,) = backend.find_project_packages("other")
        backend.remove_package(pkg)
        client.get("/simple/").mustcontain(
            'href="new-pkg/"', no=['href="other/"']
        )
    finally:
        backend.backend.cache_manager.close()


@pytest.mark.parametrize("backend", ["simple-dir", "cached-dir"])
@pytest.mark.parametrize("url", ["/simple/demo/", "/demo/json"])
def test_project_validators_follow_content_prefix_and_auth(
    tmp_path, backend, url
):
    from io import BytesIO

    from pypiserver import app

    application = app(
        roots=[tmp_path], backend_arg=backend, disable_fallback=True
    )
    client = webtest.TestApp(application)
    config = application._pypiserver_config
    storage = config.backend
    try:
        storage.add_package("demo-1.zip", BytesIO(b"old"))
        first = client.get(url)
        etag = first.headers["ETag"]
        headers = {"If-None-Match": f'"older", W/{etag}'}
        hit = client.get(url, headers=headers, status=304)
        assert hit.body == b"" and hit.headers["ETag"] == etag
        assert hit.headers["Cache-Control"] == "public, no-cache"
        assert hit.headers["Vary"] == first.headers["Vary"]
        client.head(url, headers={"If-None-Match": "*"}, status=304)
        config.authenticate = ["list"]
        client.get(url, headers=headers, status=401)
        config.authenticate = []
        proxied = client.get(
            url, headers={**headers, "X-Forwarded-Host": "repo.test/prefix"}
        )
        proxied.mustcontain("/prefix/packages/demo-1.zip")
        assert proxied.headers["ETag"] != etag
        if url.endswith("json"):
            other = client.get(url, headers={**headers, "Host": "elsewhere"})
            other.mustcontain("http://elsewhere/packages/demo-1.zip")
            client.get(url + "?unused=1", headers=headers, status=304)
        storage.add_package("demo-1.zip", BytesIO(b"replacement"))
        replaced = client.get(url, headers=headers, status=200)
        assert replaced.body != first.body
        assert replaced.headers["ETag"] != etag
        storage.add_package("demo-2.zip", BytesIO(b"two"))
        updated = client.get(url, headers=headers, status=200)
        updated.mustcontain("demo-1.zip", "demo-2.zip")
        for pkg in list(storage.find_project_packages("demo")):
            storage.remove_package(pkg)
        client.get(url, headers={"If-None-Match": "*"}, status=404)
    finally:
        if backend == "cached-dir":
            storage.backend.cache_manager.close()


@pytest.mark.parametrize("url", ["/simple/demo/", "/demo/json"])
def test_project_etag_across_apps_without_hashes(tmp_path, url):
    from pypiserver import app

    (tmp_path / "demo-1.zip").touch()
    options = dict(roots=[tmp_path], backend_arg="simple-dir", hash_algo=None)
    first = webtest.TestApp(app(**options)).get(url)
    second = webtest.TestApp(app(**options))
    headers = {"If-None-Match": first.headers["ETag"]}
    second.get(url, headers=headers, status=304)
    (tmp_path / "demo-2.zip").touch()
    second.get(url, headers=headers, status=200).mustcontain("demo-2.zip")


@pytest.mark.parametrize("backend", ["simple-dir", "cached-dir"])
def test_simple_template_keeps_links_and_validators(tmp_path, backend):
    from pypiserver import app

    page = pathlib.Path(__file__).with_name("sample_simple.html").read_text()
    for name in ("demo-1.zip", "demo-10.zip", "demo-2.zip", "Other_pkg-1.zip"):
        (tmp_path / name).write_text(name)
    options = dict(roots=[tmp_path], backend_arg=backend)
    apps = [app(**options), app(**options, simple_template=page)]
    default, custom = map(webtest.TestApp, apps)

    def links(resp, selector):
        return [(a.text, a["href"]) for a in resp.html.select(selector)]

    try:
        for url, title in (
            ("/simple/", "Mirror "),
            ("/simple/demo/", "Mirror demo"),
        ):
            for headers in ({}, {"X-Forwarded-Host": "repo.test/prefix"}):
                expected = default.get(url, headers=headers)
                resp = custom.get(url, headers=headers)
                assert links(resp, "#links a") == links(expected, "a")
                assert resp.html.title.text == title
                resp.mustcontain(
                    "% this is not a template {{ language }}",
                    no=["{{LINKS}}", "{{PROJECT}}"],
                )
                etag = resp.headers["ETag"]
                assert etag != expected.headers["ETag"]
                head = custom.head(url, headers=headers)
                assert head.content_length == len(resp.body)
                assert head.headers["ETag"] == etag
                headers = {**headers, "If-None-Match": etag}
                custom.get(url, headers=headers, status=304)
        for url in ("/", "/packages/", "/demo/json"):
            assert custom.get(url).body == default.get(url).body
        custom.get("/simple/missing/", status=302)
    finally:
        if backend == "cached-dir":
            for application in apps:
                proxy = application._pypiserver_config.backend
                proxy.backend.cache_manager.close()


@pytest.mark.parametrize("backend", ["simple-dir", "cached-dir"])
def test_simple_template_is_not_sent_to_installers(tmp_path, backend):
    from pypiserver import app

    (tmp_path / "demo-1.zip").write_text("demo")
    options = dict(roots=[tmp_path], backend_arg=backend)
    page = "<h1>custom</h1>{{LINKS}}"
    apps = [app(**options), app(**options, simple_template=page)]
    default, custom = map(webtest.TestApp, apps)
    installers = (
        "application/vnd.pypi.simple.v1+json, "
        "application/vnd.pypi.simple.v1+html; q=0.1, text/html; q=0.01"
    )
    try:
        for url in ("/simple/", "/simple/demo/"):
            plain = default.get(url)
            assert "Accept" not in plain.headers.get("Vary", "")
            vary = {"Accept"}
            if url == "/simple/demo/":
                vary.update(
                    {
                        "X-Forwarded-Host",
                        "X-Forwarded-Prefix",
                        "X-Forwarded-Proto",
                    }
                )
            # Take turns, so that a cached page cannot reach the other side.
            for _ in range(2):
                for accept in ("text/html,*/*;q=0.8", "*/*", None):
                    headers = {"Accept": accept} if accept else {}
                    resp = custom.get(url, headers=headers)
                    resp.mustcontain("<h1>custom</h1>")
                    assert set(resp.headers["Vary"].split(", ")) == vary
                headers = {"Accept": installers}
                resp = custom.get(url, headers=headers)
                assert resp.body == plain.body
                assert set(resp.headers["Vary"].split(", ")) == vary
                assert resp.headers["ETag"] == plain.headers["ETag"]
                known = {"If-None-Match": resp.headers["ETag"]}
                hit = custom.get(url, headers={**headers, **known}, status=304)
                assert hit.headers["Vary"] == resp.headers["Vary"]
                custom.get(url, headers=known, status=200)
    finally:
        if backend == "cached-dir":
            for application in apps:
                proxy = application._pypiserver_config.backend
                proxy.backend.cache_manager.close()


def test_custom_template_changes_and_literal_placeholders(tmp_path):
    from pypiserver import app

    folder = tmp_path / "{{PROJECT}}"
    folder.mkdir()
    (folder / "demo-1.zip").touch()
    page = "<p>{{PROJECT}}</p>{{LINKS}}<p>{{PROJECT}}</p>"
    client = webtest.TestApp(
        app(roots=[tmp_path], backend_arg="simple-dir", simple_template=page)
    )
    url = "/simple/demo/"
    first = client.get(url)
    assert first.text.count("<p>demo</p>") == 2
    first.mustcontain("/packages/{{PROJECT}}/demo-1.zip")
    client.app._pypiserver_config.simple_template = "updated" + page
    changed = client.get(url, headers={"If-None-Match": first.headers["ETag"]})
    assert changed.text == "updated" + first.text


def test_modern_theme_renders_with_every_link(tmp_path):
    from pypiserver import app

    theme = pathlib.Path(__file__).parents[1] / "themes" / "modern"
    (tmp_path / "demo-1.zip").write_text("demo")
    options = dict(roots=[tmp_path], backend_arg="simple-dir")
    default = webtest.TestApp(app(**options))
    themed = webtest.TestApp(
        app(
            **options,
            welcome_msg=(theme / "welcome.html").read_text("utf-8"),
            simple_template=(theme / "simple.html").read_text("utf-8"),
        )
    )
    home = themed.get("/", headers={"X-Forwarded-Host": "repo.test/prefix"})
    assert home.html.body["data-simple"] == "/prefix/simple/"
    assert home.html.body["data-copyright"] == ""
    assert "{{" not in home.html.body.main.text

    branded = webtest.TestApp(
        app(**options, theme="modern", copyright="Acme <Infra>")
    )
    assert branded.get("/").html.body["data-copyright"] == "Acme <Infra>"
    assert (
        branded.get("/simple/demo/").html.body["data-copyright"]
        == "Acme <Infra>"
    )
    for url in ("/simple/", "/simple/demo/"):
        links = themed.get(url).html.select("#links a")
        expected = default.get(url).html("a")
        assert [(a.text, a["href"]) for a in links] == [
            (a.text, a["href"]) for a in expected
        ]


@pytest.mark.parametrize("kind", ["cached-dir", "simple-dir"])
def test_browser_shell_and_release_files(tmp_path, kind, monkeypatch):
    from pypiserver import app

    (tmp_path / "demo-1.0.zip").write_bytes(b"history")
    (tmp_path / "demo-3.0rc1.zip").touch()
    (tmp_path / "demo-2.0-3-py3-none-any.whl").write_bytes(b"wheel")
    (tmp_path / "demo-2.0-3-py3-none-any.whl.asc").touch()
    application = app(
        roots=[tmp_path],
        theme="modern",
        backend_arg=kind,
        disable_fallback=True,
    )
    client = webtest.TestApp(application)
    backend = application._pypiserver_config.backend.backend
    hashed = []
    digest = backend.digest

    def track(pkg):
        hashed.append(pkg.relfn)
        return digest(pkg)

    monkeypatch.setattr(backend, "digest", track)
    browser = {"Sec-Fetch-Dest": "document", "Accept": "text/html"}
    url = "/simple/demo/"
    try:
        directory = client.get("/simple/", headers=browser)
        assert "Sec-Fetch-Dest" in directory.headers["Vary"]
        assert directory.html.select_one("#links a")["href"] == "?full=1"
        plain = client.get("/simple/?full=1", headers=browser)
        assert plain.html.select_one("a[href='demo/']").text == "demo"
        legacy = client.get("/simple/", headers={"Accept": "text/html"})
        assert legacy.html.select_one("#links a[href='demo/']")
        install = {**browser, "Accept": "application/vnd.pypi.simple.v1+html"}
        assert client.get("/simple/", headers=install).html.select_one(
            "a[href='demo/']"
        )
        shell = client.get(url, headers=browser)
        assert "Sec-Fetch-Dest" in shell.headers["Vary"]
        assert shell.html.select_one("#links a")["href"] == "?full=1"
        assert b"demo-1.0.zip" not in shell.body
        client.get("/simple/absent/", headers=browser, status=404)
        index = client.get("/projects/demo/releases")
        assert index.json["latest"] == "2.0-3"
        versions = index.json["versions"]
        assert [v["version"] for v in versions] == ["3.0rc1", "2.0-3", "1.0"]
        assert [v["status"] for v in versions] == [
            "prerelease",
            "stable",
            "stable",
        ]
        assert versions[1]["release"] == "2.0"
        assert versions[1]["files"] == 2
        assert versions[1]["updated"].endswith("Z")
        assert not hashed
        files = client.get("/projects/demo/releases/1.0/files").json["files"]
        assert hashed == ["demo-1.0.zip"]
        assert len(files) == 1 and files[0]["size"] == 7
        assert files[0]["href"].startswith("/packages/demo-1.0.zip#")
        client.get("/projects/demo/releases/9/files", status=404)
        client.get("/projects/Demo/releases/1.0/files", status=404)
        client.get("/projects/none/releases", status=404)
        plain = client.get(url + "?full=1", headers=browser)
        assert len(plain.html.select("a")) == 4
        legacy = client.get(url, headers={"Accept": "text/html"})
        assert len(legacy.html.select("#links a")) == 4
        headers = {**browser, "Accept": "application/vnd.pypi.simple.v1+html"}
        assert client.get(url, headers=headers).body == plain.body
    finally:
        if kind == "cached-dir":
            backend.cache_manager.close()


def test_release_cache_invalidates_changed_versions_and_full_rescan(
    tmp_path, monkeypatch
):
    from io import BytesIO
    from pypiserver import app, cache

    monkeypatch.setenv("PYPISERVER_PRELOAD_METADATA", "1")
    monkeypatch.setattr(cache._Directory, "dispatch", lambda *_: None)
    path = tmp_path / "demo-2.zip"
    path.write_bytes(b"old")
    (tmp_path / "demo-1.zip").touch()
    client = webtest.TestApp(app(roots=[tmp_path], backend_arg="cached-dir"))
    backend = client.app._pypiserver_config.backend.backend
    manager = backend.cache_manager
    base = "/projects/demo/releases"
    files = base + "/2/files"
    try:
        first = client.get(files)
        headers = {"If-None-Match": first.headers["ETag"]}
        path.write_bytes(b"replacement")
        manager.invalidate_root_cache(tmp_path)
        fresh = client.get(files, headers=headers)
        assert fresh.json["files"][0]["size"] == 11
        prior = client.get(base + "/1/files")
        stat = os.stat

        def limited(name, *args, **kwargs):
            assert name != str(tmp_path / "demo-1.zip")
            return stat(name, *args, **kwargs)

        with monkeypatch.context() as patch:
            patch.setattr(os, "stat", limited)
            backend.add_package("demo-2.zip", BytesIO(b"new"))
            client.get("/projects.json")
            result = client.get(
                files, headers={"If-None-Match": fresh.headers["ETag"]}
            )
            assert result.json["files"][0]["size"] == 3
            assert (
                result.json["files"][0]["href"]
                != first.json["files"][0]["href"]
            )
            client.get(
                base + "/1/files",
                headers={"If-None-Match": prior.headers["ETag"]},
                status=304,
            )
            backend.add_package("demo-3.zip", BytesIO(b"3"))
            assert client.get(base).json["latest"] == "3"
            backend.remove_package(backend.find_file("demo-3.zip"))
            assert client.get(base).json["latest"] == "2"
            client.get(base + "/3/files", status=404)
    finally:
        manager.close()


def test_release_files_under_prefix_and_without_version(root, testpriv):
    root.join("demo.zip").write("")
    root.join("demo-1.0+cpu.zip").write("")
    for subpath, name in [
        ("files", "demo.zip"),
        ("1.0%2Bcpu/files", "demo-1.0+cpu.zip"),
    ]:
        entry = testpriv.get("/priv/projects/demo/releases/" + subpath).json[
            "files"
        ][0]
        assert entry["href"].startswith("/priv/packages/" + name + "#")
        assert entry["size"] == 0


def test_release_status_uses_pep440_without_wheel_build_tags(root, testapp):
    for name in (
        "demo-3.0rc1-1abc-py3-none-any.whl",
        "demo-2.dev1.zip",
        "demo-1.post1+rc1.zip",
        "demo-1.0custom.zip",
        "demo-0.zip.asc",
        "demo.zip",
    ):
        root.join(name).write("")
    versions = testapp.get("/projects/demo/releases").json["versions"]
    assert {row["version"]: row.get("status") for row in versions} == {
        "3.0rc1-1abc": "prerelease",
        "2.dev1": "prerelease",
        "1.post1+rc1": "stable",
        "1.0custom": None,
        "0": None,
        "": None,
    }


def test_release_selection_excludes_fully_yanked_versions(root, testapp):
    for name in ("demo-1.zip", "demo-2.zip", "demo-2.tar.gz"):
        root.join(name).write("archive")
    base = "/projects/demo/releases"
    root.join("demo-2.zip.yanked").write("")
    partial = testapp.get(base).json
    assert partial["latest"] == "2"
    assert partial["versions"][0]["status"] == "stable"
    root.join("demo-2.tar.gz.yanked").write("broken")
    yanked = testapp.get(base).json
    assert yanked["latest"] == "1"
    assert yanked["versions"][0]["status"] == "yanked"
    summary = testapp.get("/projects.json").json["projects"]["demo"]
    assert (summary["version"], summary["versions"]) == ("1", 2)
    files = testapp.get(base + "/2/files").json["files"]
    assert [file["yanked"] for file in files] == ["broken", ""]
    root.join("demo-1.zip.yanked").write("retired")
    assert testapp.get(base).json["latest"] is None
    assert (
        testapp.get("/projects.json").json["projects"]["demo"]["version"]
        is None
    )


def test_project_cache_isolates_origins_across_evictions(root, testapp):
    root.join("demo-1.zip").write("")
    first = testapp.get("/demo/json")
    for n in range(130):
        host = f"repo{n}.example"
        result = testapp.get("/demo/json", headers={"Host": host})
        assert result.json["releases"]["1"][0]["url"] == (
            f"http://{host}/packages/demo-1.zip"
        )
    headers = {"If-None-Match": first.headers["ETag"]}
    testapp.get("/demo/json", headers=headers, status=304)
    root.join("demo-2.zip").write("")
    testapp.get("/demo/json", headers=headers).mustcontain("demo-2.zip")


def test_simple_index_case(root, testapp):
    root.join("FooBar-1.0.zip").write("")
    root.join("FooBar-1.1.zip").write("")
    resp = testapp.get("/simple/foobar/")
    assert len(resp.html("a")) == 2


def test_simple_index_yanked_with_reason(root, testapp):
    root.join("foobar-1.0.zip").write("")
    root.join("foobar-1.0.zip.yanked").write("broken metadata\n")

    resp = testapp.get("/simple/foobar/")
    (link,) = resp.html("a")
    assert link.text == "foobar-1.0.zip"
    assert link["data-yanked"] == "broken metadata"


def test_simple_index_yanked_without_reason(root, testapp):
    root.join("foobar-1.0.zip").write("")
    root.join("foobar-1.0.zip.yanked").write("")

    resp = testapp.get("/simple/foobar/")
    (link,) = resp.html("a")
    assert link.has_attr("data-yanked")
    assert link["data-yanked"] == ""
    assert 'data-yanked=""' in resp.text


def test_simple_index_not_yanked(root, testapp):
    root.join("foobar-1.0.zip").write("")
    root.join("foobar-1.1.zip").write("")
    root.join("foobar-1.0.zip.yanked").write("")

    resp = testapp.get("/simple/foobar/")
    links = {link.text: link for link in resp.html("a")}
    assert links["foobar-1.0.zip"].has_attr("data-yanked")
    assert not links["foobar-1.1.zip"].has_attr("data-yanked")


def test_simple_index_yanked_reason_is_escaped(root, testapp):
    reason = """<script>alert("x")</script> & 'y'"""
    root.join("foobar-1.0.zip").write("")
    root.join("foobar-1.0.zip.yanked").write(reason)

    resp = testapp.get("/simple/foobar/")
    assert "<script>" not in resp.text
    assert resp.html("a")[0]["data-yanked"] == reason


def test_yank_markers_not_listed(root, testapp):
    root.join("foobar-1.0.zip").write("")
    root.join("foobar-1.0.zip.yanked").write("")
    root.join("orphan-1.0.zip.yanked").write("")

    resp = testapp.get("/simple/")
    assert [a.text for a in resp.html("a")] == ["foobar"]
    resp = testapp.get("/packages/")
    assert [a.text for a in resp.html("a")] == ["foobar-1.0.zip"]
    testapp.get("/packages/foobar-1.0.zip.yanked", status=404)


def test_yanked_package_still_downloadable(root, testapp):
    root.join("foobar-1.0.zip").write("123")
    root.join("foobar-1.0.zip.yanked").write("")

    resp = testapp.get("/packages/foobar-1.0.zip")
    assert resp.body == b"123"


def test_nonroot_root(testpriv):
    resp = testpriv.get("/priv/", headers={"Host": "nonroot"})
    resp.mustcontain(
        "easy_install --index-url http://nonroot/priv/simple/ PACKAGE"
    )


def test_nonroot_root_with_x_forwarded_host(testapp):
    resp = testapp.get("/", headers={"X-Forwarded-Host": "forward.ed/priv/"})
    resp.mustcontain(
        "easy_install --index-url http://forward.ed/priv/simple/ PACKAGE"
    )
    resp.mustcontain("""<a href="/priv/packages/">here</a>""")


def test_nonroot_root_with_x_forwarded_host_without_trailing_slash(testapp):
    resp = testapp.get("/", headers={"X-Forwarded-Host": "forward.ed/priv"})
    resp.mustcontain(
        "easy_install --index-url http://forward.ed/priv/simple/ PACKAGE"
    )
    resp.mustcontain("""<a href="/priv/packages/">here</a>""")


def test_nonroot_simple_index(root, testpriv, add_file_to_root):
    add_file_to_root(root, "foobar-1.0.zip", "123")
    resp = testpriv.get("/priv/simple/foobar/")
    links = resp.html("a")
    assert len(links) == 1
    assert links[0]["href"].startswith("/priv/packages/foobar-1.0.zip#")


def test_nonroot_simple_index_with_x_forwarded_host(
    root, testapp, add_file_to_root
):
    add_file_to_root(root, "foobar-1.0.zip", "123")

    resp = testapp.get(
        "/simple/foobar/", headers={"X-Forwarded-Host": "forwarded.ed/priv/"}
    )
    links = resp.html("a")
    assert len(links) == 1
    assert links[0]["href"].startswith("/priv/packages/foobar-1.0.zip#")


def test_nonroot_simple_packages(root, testpriv, add_file_to_root):
    add_file_to_root(root, "foobar-1.0.zip", "123")
    resp = testpriv.get("/priv/packages/")
    links = resp.html("a")
    assert len(links) == 1
    assert "/priv/packages/foobar-1.0.zip#" in links[0]["href"]


def test_nonroot_simple_packages_with_x_forwarded_host(
    root, testapp, add_file_to_root
):
    add_file_to_root(root, "foobar-1.0.zip", "123")

    resp = testapp.get(
        "/packages/", headers={"X-Forwarded-Host": "forwarded/priv/"}
    )
    links = resp.html("a")
    assert len(links) == 1
    assert "/priv/packages/foobar-1.0.zip#" in links[0]["href"]


def test_root_no_relative_paths(testpriv):
    """https://github.com/pypiserver/pypiserver/issues/25"""
    resp = testpriv.get("/priv/")
    hrefs = [x["href"] for x in resp.html("a")]
    assert hrefs == [
        "/priv/packages/",
        "/priv/simple/",
        "https://pypi.org/project/pypiserver/",
    ]


def test_nested_package_links_keep_request_prefix_and_release_order(
    root, testpriv
):
    directory = root.mkdir("builds")
    for name in ("demo-1.9.zip", "demo-1.10.zip", "demo-1.10.tar.gz"):
        directory.join(name).write("data")
    expected = "/priv/packages/builds/demo-1.10.zip"
    for url in ("/priv/simple/demo/", "/priv/packages/"):
        links = testpriv.get(url).html("a")
        assert any(a["href"].startswith(expected + "#sha256=") for a in links)
    releases = testpriv.get("/priv/demo/json?ignored=1").json
    assert list(releases["releases"]) == ["1.10", "1.9"]
    assert releases["info"]["version"] == "1.10"
    assert {urlparse(f["url"]).path for f in releases["releases"]["1.10"]} == {
        expected,
        "/priv/packages/builds/demo-1.10.tar.gz",
    }


def test_simple_index_list_no_duplicates(root, testapp):
    root.join("foo-bar-1.0.tar.gz").write("")
    root.join("foo_bar-1.0-py2.7.egg").write("")

    resp = testapp.get("/simple/")
    assert len(resp.html("a")) == 1


def test_simple_index_list_name_with_underscore(root, testapp):
    root.join("foo_bar-1.0.tar.gz").write("")
    root.join("foo_bar-1.0-py2.7.egg").write("")

    resp = testapp.get("/simple/")
    assert len(resp.html("a")) == 1
    hrefs = [x["href"] for x in resp.html("a")]
    assert hrefs == ["foo-bar/"]


def test_simple_index_egg_and_tarball(root, testapp):
    root.join("foo-bar-1.0.tar.gz").write("")
    root.join("foo_bar-1.0-py2.7.egg").write("")

    resp = testapp.get("/simple/foo-bar/")
    assert len(resp.html("a")) == 2


def test_simple_index_list_name_with_underscore_no_egg(root, testapp):
    root.join("foo_bar-1.0.tar.gz").write("")
    root.join("foo-bar-1.1.tar.gz").write("")

    resp = testapp.get("/simple/")
    assert len(resp.html("a")) == 1
    hrefs = set([x["href"] for x in resp.html("a")])
    assert hrefs == {"foo-bar/"}


def test_json_info(root, testapp):
    root.join("foobar-1.0.zip").write("")
    root.join("foobar-1.1.zip").write("")
    root.join("foobar-1.1-linux.zip").write("")
    root.join("foobarX-1.1.zip").write("")

    resp = testapp.get("/foobar/json")
    assert "info" in resp.json
    assert "releases" in resp.json
    assert len(resp.json["info"]) == 1
    assert len(resp.json["releases"]) == 2
    assert len(resp.json["releases"]["1.0"]) == 1
    assert len(resp.json["releases"]["1.1"]) == 2
    release = resp.json["releases"]["1.0"][0]
    assert release["size"] == 0
    assert release["upload_time_iso_8601"].endswith("Z")


@pytest.mark.parametrize("project", ["simple", "packages", "demo"])
def test_project_json_alias_preserves_download_prefix(root, testpriv, project):
    filename = f"{project}-1.zip"
    root.join(filename).write("data")
    headers = {"X-Forwarded-Host": "repo.test/prefix"}
    path = f"/priv/projects/{project}/json"
    result = testpriv.get(path, headers=headers)
    release = result.json["releases"]["1"][0]
    assert release["url"] == f"http://repo.test/prefix/priv/packages/{filename}"
    if project == "demo":
        legacy = testpriv.get("/priv/demo/json", headers=headers)
        assert result.body == legacy.body
        assert result.headers["ETag"] == legacy.headers["ETag"]


def test_json_info_package_not_existing(root, testapp):
    resp = testapp.get("/foobar/json", status=404)
    assert resp.headers["Cache-Control"] == "no-store"


def test_json_info_url_points_to_packages(root, testapp, add_file_to_root):
    add_file_to_root(root, "foobar-1.0.zip", "123")

    resp = testapp.get("/foobar/json")
    url = resp.json["releases"]["1.0"][0]["url"]
    assert urlparse(url).path == "/packages/foobar-1.0.zip"


def test_nonroot_json_info_url_stays_under_prefix(root, testpriv, add_file_to_root):
    add_file_to_root(root, "foobar-1.0.zip", "123")

    resp = testpriv.get("/priv/foobar/json")
    url = resp.json["releases"]["1.0"][0]["url"]
    assert urlparse(url).path == "/priv/packages/foobar-1.0.zip"


@pytest.mark.parametrize(
    "package,normalized",
    [
        ("FooBar", "foobar"),
        ("Foo.Bar", "foo-bar"),
        ("foo_bar", "foo-bar"),
        ("Foo-Bar", "foo-bar"),
        ("foo--_.bar", "foo-bar"),
    ],
)
def test_json_info_normalized_name_redirect(testapp, package, normalized):
    resp = testapp.get("/{0}/json".format(package))
    assert resp.status_code >= 300
    assert resp.status_code < 400
    assert resp.location.endswith("/{0}/json".format(normalized))


@pytest.mark.parametrize(
    "url, remaining, disable_fallback, status",
    [
        ("/simple/demo/", True, False, 200),
        ("/packages/", True, False, 200),
        ("/simple/demo/", False, True, 404),
        ("/simple/demo/", False, False, "3*"),
    ],
)
def test_file_removed_while_rendering_links(
    tmp_path, monkeypatch, url, remaining, disable_fallback, status
):
    from pypiserver import app

    application = app(
        roots=[tmp_path],
        backend_arg="cached-dir",
        disable_fallback=disable_fallback,
    )
    client = webtest.TestApp(application)
    backend = application._pypiserver_config.backend.backend
    removed = tmp_path / "demo-1.zip"
    removed.touch()
    if remaining:
        (tmp_path / "demo-2.zip").touch()
    original = backend.digest

    def remove_before_hash(pkg):
        if pkg.fn == str(removed):
            removed.unlink()
        return original(pkg)

    try:
        client.get(url).mustcontain(removed.name)
        monkeypatch.setattr(backend, "digest", remove_before_hash)
        response = client.get(url, status=status)
        if remaining:
            response.mustcontain("demo-2.zip", no=[removed.name])
        elif not disable_fallback:
            assert response.location.endswith("/simple/demo/")
        assert backend.package_count() == int(remaining)
    finally:
        backend.cache_manager.close()


@pytest.mark.parametrize("backend", ["simple-dir", "cached-dir"])
def test_flat_download_after_organize(tmp_path, backend):
    from pypiserver import app

    names = [
        "aaa_bbb_0.0.1.tar.gz",
        "aaa-bbb-0.0.1.tar.gz",
        "AAA_BBB-0.0.2-py3-none-any.whl",
        "AAA_BBB-0.0.2-py3-none-any.whl.asc",
    ]
    for name in names:
        (tmp_path / name).write_bytes(name.encode())
    __main__.main(["organize", "--execute", str(tmp_path)])
    application = app(roots=[tmp_path], backend_arg=backend, cache_control=60)
    config = application._pypiserver_config
    client = webtest.TestApp(application)
    try:
        page = client.get("/simple/aaa-bbb/")
        for name in names:
            old = f"/packages/{name}"
            new = f"/packages/aaa-bbb/{name}"
            page.mustcontain(new, no=[old])
            response = client.get(old, status=200)
            assert response.body == client.get(new).body == name.encode()
            assert response.headers["Cache-Control"] == "public, max-age=60"
            assert client.head(old).content_length == len(name)
            partial = client.get(old, headers={"Range": "bytes=1-3"}, status=206)
            assert partial.body == name.encode()[1:4]
            client.get(
                old,
                headers={"If-Modified-Since": response.headers["Last-Modified"]},
                status=304,
            )
        client.get(f"/packages/legacy/{names[0]}", status=404)
        client.get("/packages/aaa_bbb-0.0.1.tar.gz", status=404)
        config.authenticate = ["download"]
        client.get(f"/packages/{names[0]}", status=401)
    finally:
        if backend == "cached-dir":
            config.backend.backend.cache_manager.close()


@pytest.mark.parametrize("backend", ["simple-dir", "cached-dir"])
def test_exact_download_in_later_root_beats_archived_copy(tmp_path, backend):
    from pypiserver import app

    first, second = tmp_path / "first", tmp_path / "second"
    for root in (first, second):
        (root / "demo").mkdir(parents=True)
        (root / "demo/demo-1.zip").write_bytes(root.name.encode())
    (second / "demo-1.zip").write_bytes(b"original")
    application = app(roots=[first, second], backend_arg=backend)
    client = webtest.TestApp(application)
    try:
        assert client.get("/packages/demo-1.zip").body == b"original"
        assert client.get("/packages/demo/demo-1.zip").body == b"first"
    finally:
        if backend == "cached-dir":
            application._pypiserver_config.backend.backend.cache_manager.close()


@pytest.mark.parametrize("ranged", [False, True])
def test_download_metadata_matches_opened_archive(
    tmp_path, testapp, monkeypatch, ranged
):
    from pypiserver.bottle_wrapper import bottle

    path = tmp_path / "demo-1.zip"
    path.write_bytes(b"old")
    replacement = tmp_path / ".replacement"
    replacement.write_bytes(b"published")

    def publish_then_open(filename, mode):
        if filename == str(path) and replacement.exists():
            replacement.replace(path)
        return open(filename, mode)

    monkeypatch.setattr(bottle, "open", publish_then_open, raising=False)
    url = "/packages/demo-1.zip"
    headers = {"Range": "bytes=3-"} if ranged else {}
    result = testapp.get(url, headers=headers, status=206 if ranged else 200)
    assert result.body == (b"lished" if ranged else b"published")
    assert result.content_length == len(result.body)
    if ranged:
        assert result.headers["Content-Range"] == "bytes 3-8/9"
    assert testapp.head(url).content_length == 9
    testapp.get(url, headers={"Range": "bytes=20-"}, status=416)
    testapp.get(
        url,
        headers={"If-Modified-Since": result.headers["Last-Modified"]},
        status=304,
    )


@pytest.mark.parametrize("gevent", [True, False])
@pytest.mark.parametrize("start,stop", [(0, None), (31, None), (7, 600001)])
def test_large_download_bounds(tmp_path, app, gevent, start, stop):
    from wsgiref.util import FileWrapper

    data = bytes(range(256)) * 4096
    (tmp_path / "demo-1.zip").write_bytes(data)
    request = webtest.TestRequest.blank("/packages/demo-1.zip")
    request.environ["wsgi.file_wrapper"] = FileWrapper
    if gevent:
        socket = type("Socket", (), {"__module__": "gevent._socket3"})
        request.environ["gunicorn.socket"] = socket()
    if start:
        last = "" if stop is None else str(stop - 1)
        request.headers["Range"] = f"bytes={start}-{last}"
    result = request.get_response(app)
    assert result.status_int == (206 if start else 200)
    assert result.body == data[start:stop]
    assert result.content_length == len(result.body)


@pytest.mark.parametrize(
    "range_header, expected, content_range",
    [
        (None, b"0123456789abcdef", None),
        ("bytes=3-", b"3456789abcdef", "bytes 3-15/16"),
        ("bytes=3-8", b"345678", "bytes 3-8/16"),
    ],
)
def test_mounted_download_preserves_gunicorn_file_wrapper(
    tmp_path, app, range_header, expected, content_range
):
    data = b"0123456789abcdef"
    (tmp_path / "demo-1.zip").write_bytes(data)

    class GunicornFileWrapper:
        __module__ = "gunicorn.http.wsgi"

        def __init__(self, fp, buffer_size):
            self.fp = fp
            self.buffer_size = buffer_size

        def __iter__(self):
            while True:
                chunk = self.fp.read(self.buffer_size)
                if not chunk:
                    return
                yield chunk

        def close(self):
            self.fp.close()

    mounted = bottle_wrapper.Bottle()
    mounted.mount("/priv/", app)
    request = webtest.TestRequest.blank("/priv/packages/demo-1.zip")
    request.environ["wsgi.file_wrapper"] = GunicornFileWrapper
    if range_header:
        request.headers["Range"] = range_header

    status_headers = []
    response = mounted(
        request.environ,
        lambda status, headers: status_headers.append((status, headers)),
    )

    assert isinstance(response, GunicornFileWrapper)
    assert b"".join(response) == expected
    response.close()
    with pytest.raises(ValueError):
        response.fp.fileno()

    assert status_headers[0][0].startswith("206" if range_header else "200")
    headers = dict(status_headers[0][1])
    assert int(headers["Content-Length"]) == len(expected)
    if range_header:
        assert headers["Content-Range"] == content_range


@pytest.mark.parametrize("abort", [True, False])
def test_range_does_not_follow_growth(tmp_path, app, monkeypatch, abort):
    from pypiserver.bottle_wrapper import bottle

    path = tmp_path / "demo-1.zip"
    data = b"x" * (1024 * 1024)
    path.write_bytes(data)
    handles = []

    def record_open(*args):
        handles.append(open(*args))
        return handles[-1]

    monkeypatch.setattr(bottle, "open", record_open, raising=False)
    req = webtest.TestRequest.blank("/packages/demo-1.zip")
    req.headers["Range"] = "bytes=101-"
    result = app(req.environ, lambda status, headers: None)
    with path.open("ab") as out:
        out.write(b"added after response headers")
    if not abort:
        assert b"".join(result) == data[101:]
    result.close()
    assert handles[0].closed


def test_no_cache_control_set(root, testapp):
    assert not testapp.app._pypiserver_config.cache_control
    root.join("foo_bar-1.0.tar.gz").write("")
    resp = testapp.get("/packages/foo_bar-1.0.tar.gz")
    assert "Cache-Control" not in resp.headers


def test_interleaved_requests_keep_their_own_headers():
    from greenlet import getcurrent, greenlet

    server = bottle_wrapper.Bottle()
    parent = getcurrent()

    @server.get("/:name")
    def identify(name):
        bottle_wrapper.response.set_header("X-Name", name)
        if name == "first":
            parent.switch()
        return bottle_wrapper.request.path

    def get(name):
        return webtest.TestRequest.blank("/" + name).get_response(server)

    first = greenlet(get)
    first.switch("first")
    second = greenlet(get).switch("second")
    resumed = first.switch()
    assert second.headers["X-Name"] == "second"
    assert resumed.headers["X-Name"] == "first"
    assert resumed.body == b"/first"


@pytest.mark.parametrize("age", [None, 600])
def test_private_download_revalidates_even_for_ranges(tmp_path, age):
    from pypiserver import app

    (tmp_path / "demo-1.zip").write_bytes(b"abcdef")
    client = webtest.TestApp(
        app(
            roots=[tmp_path],
            backend_arg="simple-dir",
            cache_control=age,
            authenticate=["download"],
            auther=lambda user, password: user == "reader" and password == "pw",
        )
    )
    url = "/packages/demo-1.zip"
    client.authorization = ("Basic", ("reader", "pw"))
    first = client.get(url)
    condition = {"If-Modified-Since": first.headers["Last-Modified"]}
    partial = client.get(url, headers={"Range": "bytes=1-2"}, status=206)
    assert partial.body == b"bc"
    for result in (
        first,
        partial,
        client.head(url),
        client.get(url, headers=condition, status=304),
    ):
        assert result.headers["Cache-Control"] == "private, no-cache"
    client.authorization = None
    client.get(url, headers=condition, status=401)


def test_cache_control_set(root):
    from pypiserver import app

    AGE = 86400
    app_with_cache = webtest.TestApp(app(root=root.strpath, cache_control=AGE))
    root.join("foo_bar-1.0.tar.gz").write("")
    resp = app_with_cache.get("/packages/foo_bar-1.0.tar.gz")
    assert "Cache-Control" in resp.headers
    assert resp.headers["Cache-Control"] == f"public, max-age={AGE}"


@pytest.mark.parametrize("short_body", [False, True])
@pytest.mark.parametrize("size", [7, 512 * 1024])
def test_incomplete_upload_keeps_previous_archive(root, app, short_body, size):
    from io import BytesIO

    app._pypiserver_config.overwrite = True
    target = root.join("demo-1.zip")
    target.write_binary(b"complete")
    body = (
        b'--xyz\r\nContent-Disposition: form-data; name=":action"\r\n\r\n'
        b'file_upload\r\n--xyz\r\nContent-Disposition: form-data; '
        b'name="content"; filename="demo-1.zip"\r\n\r\n' + b"x" * size
    )
    if short_body:
        body += b"\r\n--xyz--\r\n"
    req = webtest.TestRequest.blank(
        "/", method="POST", content_type="multipart/form-data; boundary=xyz"
    )
    req.environ["wsgi.input"] = BytesIO(body)
    req.content_length = len(body) + (20 if short_body else 0)
    result = req.get_response(app)
    assert result.status_int == 400
    assert target.read_binary() == b"complete"
    assert not list(pathlib.Path(root).glob(".upload-*"))


@pytest.mark.parametrize("backend", ["simple-dir", "cached-dir"])
def test_auto_subdir_upload(tmp_path, backend):
    from pypiserver import app

    application = app(
        roots=[tmp_path],
        backend_arg=backend,
        auto_subdir=True,
        authenticate=[],
        password_file=".",
    )
    client = webtest.TestApp(application)
    config = application._pypiserver_config
    flat = tmp_path / "aaa_bbb-0.0.0.tar.gz"
    flat.write_bytes(b"original")
    names = ["aaa_bbb_0.0.1.tar.gz", "aaa-bbb-0.0.1.tar.gz"]
    wheel = "AAA_BBB-0.0.2-py3-none-any.whl"
    folder = tmp_path / "aaa-bbb"

    def upload(name, data, status=200, signature=False):
        files = [("content", name, data)]
        if signature:
            files.append(("gpg_signature", name + ".asc", b"sig"))
        client.post(
            "/",
            params={":action": "file_upload"},
            upload_files=files,
            status=status,
        )

    try:
        client.get("/simple/aaa-bbb/").mustcontain(flat.name)
        for name in names:
            upload(name, name.encode())
            assert (folder / name).read_bytes() == name.encode()
            url = f"/packages/aaa-bbb/{name}"
            client.get("/simple/aaa-bbb/").mustcontain(url)
            assert client.get(url).body == name.encode()
        releases = client.get("/aaa-bbb/json").json["releases"]
        paths = {urlparse(item["url"]).path for item in releases["0.0.1"]}
        assert paths == {f"/packages/aaa-bbb/{n}" for n in names}
        upload(wheel, b"w" * 524288, signature=True)
        assert (folder / wheel).read_bytes() == b"w" * 524288
        assert (folder / (wheel + ".asc")).read_bytes() == b"sig"
        upload("AAA..__bbb-0.0.3.zip", b"third")
        assert (folder / "AAA..__bbb-0.0.3.zip").read_bytes() == b"third"
        assert len(client.get("/simple/").html("a")) == 1
        upload(names[0], b"conflict", status=409)
        upload(flat.name, b"conflict", status=409)
        assert flat.read_bytes() == b"original"
        config.overwrite = True
        upload(names[0], b"replacement")
        replaced = client.get(f"/packages/aaa-bbb/{names[0]}")
        assert replaced.body == b"replacement"
        upload(flat.name, b"updated", signature=True)
        assert client.get(f"/packages/{flat.name}").body == b"updated"
        assert (tmp_path / (flat.name + ".asc")).read_bytes() == b"sig"
        assert not (folder / flat.name).exists()
        assert not list(tmp_path.rglob(".upload-*"))
    finally:
        if backend == "cached-dir":
            config.backend.backend.cache_manager.close()


@pytest.mark.skipif(os.name == "nt", reason="Requires POSIX symlinks")
def test_auto_subdir_does_not_follow_symlinks(tmp_path):
    from pypiserver import app

    root = tmp_path / "packages"
    root.mkdir()
    (root / "aaa-bbb").symlink_to(tmp_path, target_is_directory=True)
    application = app(
        roots=[root],
        backend_arg="simple-dir",
        auto_subdir=True,
        authenticate=[],
        password_file=".",
    )
    client = webtest.TestApp(application)
    name = "aaa_bbb-1.zip"
    client.post(
        "/",
        params={":action": "file_upload"},
        upload_files=[("content", name, b"data")],
        status=409,
    )
    assert not (tmp_path / name).exists()


@pytest.mark.parametrize("conflict", [False, True])
def test_large_upload_with_signature(tmp_path, testapp, conflict):
    package = "demo-1.zip"
    payload = bytes(range(256)) * 4096 + b"\r\n--not-the-boundary\r\n"
    sig = b"signature" * 1000
    target = tmp_path / package
    if conflict:
        target.write_bytes(b"original")
    testapp.post(
        "/",
        params={":action": "file_upload"},
        upload_files=[
            ("content", package, payload),
            ("gpg_signature", package + ".asc", sig),
        ],
        status=409 if conflict else 200,
    )
    assert target.read_bytes() == (b"original" if conflict else payload)
    signature = tmp_path / (package + ".asc")
    if conflict:
        assert not signature.exists()
    else:
        assert signature.read_bytes() == sig
    assert not list(tmp_path.glob(".upload-*"))


@pytest.mark.parametrize(
    "name, suffix",
    [
        (b"demo-1.zip%0A", b""),
        (b"demo-1.zip", b"\r\n--boundary--suffix\r\nmore data"),
    ],
)
def test_malformed_streamed_upload_is_not_published(tmp_path, app, name, suffix):
    app._pypiserver_config.overwrite = True
    path = tmp_path / "demo-1.zip"
    path.write_bytes(b"previous")
    body = (
        b'--boundary\r\nContent-Disposition: form-data; name=":action"\r\n\r\n'
        b'file_upload\r\n--boundary\r\nContent-Disposition: form-data; '
        b'name="content"; filename="' + name + b'"\r\n\r\n'
    )
    body += b"x" * (256 * 1024 - len(body) - 6)
    body += suffix + b"\r\n--boundary--\r\n"
    req = webtest.TestRequest.blank(
        "/", method="POST", content_type="multipart/form-data; boundary=boundary"
    )
    req.body = body
    assert req.get_response(app).status_int == 400
    assert list(tmp_path.iterdir()) == [path]
    assert path.read_bytes() == b"previous"


@pytest.mark.parametrize("chunked", [False, True])
def test_streamed_upload_with_late_action(tmp_path, app, chunked):
    from io import BytesIO

    class ShortReads(BytesIO):
        def read(self, size):
            return super().read(min(size, 17))

    payload = b"x" * (256 * 1024) + b"\r\n--almost\r\nend"
    body = (
        b'--boundary\r\nContent-Disposition: form-data; name="content"; '
        b'filename="demo-1.zip"\r\n\r\n' + payload + b'\r\n--boundary\r\n'
        b'Content-Disposition: form-data; name=":action"\r\n\r\n'
        b'file_upload\r\n--boundary--\r\n'
    )
    req = webtest.TestRequest.blank(
        "/",
        method="POST",
        content_type='multipart/form-data; boundary="boundary"',
    )
    if chunked:
        req.headers["Transfer-Encoding"] = "chunked"
        req.environ["wsgi.input_terminated"] = True
    else:
        req.content_length = len(body)
    stream = ShortReads(body if chunked else body + b"next request")
    req.environ["wsgi.input"] = stream
    assert req.get_response(app).status_int == 200
    assert stream.tell() == len(body)
    assert (tmp_path / "demo-1.zip").read_bytes() == payload


def test_large_doc_validation_on_readonly_root(tmp_path, testapp, monkeypatch):
    import errno
    import zipfile
    from io import BytesIO

    real_open = os.open

    def readonly(path, *args, **kwargs):
        if pathlib.Path(path).parent == tmp_path:
            raise OSError(errno.EROFS, "read only")
        return real_open(path, *args, **kwargs)

    archive = BytesIO()
    with zipfile.ZipFile(archive, "w") as zf:
        zf.writestr("index.html", b"x" * (512 * 1024))
    monkeypatch.setattr(os, "open", readonly)
    testapp.post(
        "/",
        params={":action": "doc_upload"},
        upload_files=[("content", "docs.zip", archive.getvalue())],
    )
    assert not list(tmp_path.iterdir())


def test_upload_noAction(testapp):
    resp = testapp.post("/", expect_errors=1)
    assert resp.status == "400 Bad Request"
    assert "Missing ':action' field!" in unescape(resp.text)


def test_upload_badAction(testapp):
    resp = testapp.post("/", params={":action": "BAD"}, expect_errors=1)
    assert resp.status == "400 Bad Request"
    assert "Unsupported ':action' field: BAD" in unescape(resp.text)


@pytest.mark.parametrize(
    "package", [f[0] for f in files if f[1] and "/" not in f[0]]
)
def test_upload(package, root, testapp):
    resp = testapp.post(
        "/",
        params={":action": "file_upload"},
        upload_files=[("content", package, b"")],
    )
    assert resp.status_int == 200
    uploaded_pkgs = [f.basename for f in root.listdir()]
    assert len(uploaded_pkgs) == 1
    assert uploaded_pkgs[0].lower() == package.lower()


@pytest.mark.parametrize("agent,status", [("pip", 409), ("twine", 400)])
def test_concurrent_upload_cannot_overwrite(
    root, app, testapp, monkeypatch, agent, status
):
    name = "demo-1.zip"
    backend = app._pypiserver_config.backend
    exists = backend.exists

    def publish_after_check(filename):
        assert not exists(filename)
        root.join(filename).write_binary(b"first")
        return False

    monkeypatch.setattr(backend, "exists", publish_after_check)
    testapp.post(
        "/",
        params={":action": "file_upload"},
        upload_files=[("content", name, b"second")],
        headers={"User-Agent": agent},
        status=status,
    )
    assert root.join(name).read_binary() == b"first"


def test_upload_conflict_on_existing(root, testapp):
    package = "foo_bar-1.0.tar.gz"
    root.join("foo_bar-1.0.tar.gz").write("")

    resp = testapp.post(
        "/",
        params={":action": "file_upload"},
        upload_files=[("content", package, b"")],
        status=409,
    )

    assert resp.status_int == 409
    assert "Package 'foo_bar-1.0.tar.gz' already exists!" in unescape(resp.text)


def test_upload_conflict_on_existing_for_twine_compatibility(root, testapp):
    package = "foo_bar-1.0.tar.gz"
    root.join("foo_bar-1.0.tar.gz").write("")

    resp = testapp.post(
        "/",
        params={":action": "file_upload"},
        upload_files=[("content", package, b"")],
        headers={"User-Agent": "twine"},
        status=400,
    )
    assert resp.status_int == 400
    assert "Package 'foo_bar-1.0.tar.gz' already exists!" in unescape(resp.text)


@pytest.mark.parametrize(
    "package", [f[0] for f in files if f[1] and "/" not in f[0]]
)
def test_upload_with_signature(package, root, testapp):
    resp = testapp.post(
        "/",
        params={":action": "file_upload"},
        upload_files=[
            ("content", package, b""),
            ("gpg_signature", f"{package}.asc", b""),
        ],
    )
    assert resp.status_int == 200
    uploaded_pkgs = [f.basename.lower() for f in root.listdir()]
    assert len(uploaded_pkgs) == 2
    assert package.lower() in uploaded_pkgs
    assert f"{package.lower()}.asc" in uploaded_pkgs


@pytest.mark.parametrize("package", invalid_files)
def test_upload_badFilename(package, root, testapp):
    resp = testapp.post(
        "/",
        params={":action": "file_upload"},
        upload_files=[("content", package, b"")],
        expect_errors=1,
    )
    assert resp.status == "400 Bad Request"
    assert f"Bad filename: {package}" in resp.text


@pytest.mark.parametrize(
    "pkgs,matches",
    [
        ([], []),
        (["test-1.0.tar.gz"], [("test", "1.0")]),
        (
            ["test-1.0.tar.gz", "test-test-2.0.1.tar.gz"],
            [("test", "1.0"), ("test-test", "2.0.1")],
        ),
        (["test-1.0.tar.gz", "other-2.0.tar.gz"], [("test", "1.0")]),
        (["test-2.0-py2.py3-none-any.whl"], [("test", "2.0")]),
        (["other-2.0.tar.gz"], []),
    ],
)
def test_search(root, testapp, search_xml, pkgs, matches):
    """Test the search functionality at the RPC2 endpoint

    Calls the handle_rpc function by posting to the WebTest server with
    the string returned by the ``search_xml`` fixture as the request
    body. The result is parsed for convenience by the xmlrpc.client
    (xmlrpclib in Python 2.x). The parsed result is a 2-tuple. The
    second item is the method called, in this case always "search". The
    first item is a 1-tuple which contains a list of match information
    as dicts, e.g:

    ``(([{'version': '2.0', '_pypi_ordering': 0,
    'name': 'test', 'summary': '2.0'}],), 'search')``

    The pkgs parameter is a list of items to write to the packages
    directory, which should then be available for the subsequent
    search. The matches parameter is a list of 2-tuples of the form
    (``name``, ``version``), where ``name`` and ``version`` are the
    expected name and version matches for a search for the "test"
    package as specified by the search_xml fixture.

    :param root: root temporary directory fixture; used as packages dir
        for testapp
    :param testapp: webtest TestApp
    :param str search_xml: XML string roughly equivalent to a pip search
        for "test"
    :param pkgs: package file names to be written into packages
        directory
    :param matches: a list of 2-tuples containing expected (name,
        version) matches for the "test" query
    """
    for pkg in pkgs:
        root.join(pkg).write("")
    resp = testapp.post("/RPC2", search_xml)
    parsed = xmlrpclib.loads(resp.text)
    assert len(parsed) == 2 and parsed[1] == "search"
    if not matches:
        assert len(parsed[0]) == 1 and not parsed[0][0]
    else:
        assert len(parsed[0][0]) == len(matches) and parsed[0][0]
        for returned in parsed[0][0]:
            print(returned)
            assert returned["name"] in [match[0] for match in matches]
            assert returned["version"] in [match[1] for match in matches]


@pytest.mark.parametrize(
    "payload",
    [
        # Billion-laughs / entity-expansion DoS (issue #685).
        '<?xml version="1.0"?>'
        "<!DOCTYPE lolz ["
        '  <!ENTITY lol "AAAAAAAAAA">'
        '  <!ENTITY lol2 "&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;">'
        '  <!ENTITY lol3 "&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;">'
        "]>"
        "<methodCall><methodName>search</methodName>"
        "<params><param><value><string>&lol3;</string></value></param></params>"
        "</methodCall>",
        # External entity (XXE) attempting local file read.
        '<?xml version="1.0"?>'
        '<!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>'
        "<methodCall><methodName>search</methodName>"
        "<params><param><value><string>&xxe;</string></value></param></params>"
        "</methodCall>",
        # Plain malformed XML.
        "<not-xml",
    ],
)
def test_rpc_rejects_unsafe_or_invalid_xml(testapp, payload):
    """Unsafe (DTD/entity) and malformed XML must be rejected with 400.

    Regression test for issue #685 (CWE-776 entity expansion DoS in /RPC2).
    """
    resp = testapp.post(
        "/RPC2",
        payload,
        headers={"Content-Type": "text/xml"},
        expect_errors=True,
    )
    assert resp.status_int == 400


class TestRemovePkg:
    """The API allows removal of packages."""

    @pytest.mark.parametrize(
        "pkg, name, ver",
        (
            ("test-1.0.tar.gz", "test", "1.0"),
            ("test-1.0-py2-py3-none-any.whl", "test", "1.0"),
        ),
    )
    def test_remove_pkg(self, root, testapp, pkg, name, ver):
        """Packages can be removed via POST."""
        root.join(pkg).write("")
        assert len(os.listdir(str(root))) == 1
        params = {":action": "remove_pkg", "name": name, "version": ver}
        testapp.post("/", params=params)
        assert len(os.listdir(str(root))) == 0

    @pytest.mark.parametrize(
        "pkg, name, ver",
        (
            ("test-1.0.tar.gz", "test", "1.0"),
            ("test-1.0-py2-py3-none-any.whl", "test", "1.0"),
        ),
    )
    @pytest.mark.parametrize(
        "other",
        (
            "test-2.0.tar.gz",
            "test-2.0-py2-py3-none-any.whl",
            "other-1.0.tar.gz",
            "other-1.0-py2-py3-none-any.whl",
        ),
    )
    def test_remove_pkg_only_targeted(
        self, root, testapp, pkg, name, ver, other
    ):
        """Only the targeted package is removed."""
        root.join(pkg).write("")
        root.join(other).write("")
        assert len(os.listdir(str(root))) == 2
        params = {":action": "remove_pkg", "name": name, "version": ver}
        testapp.post("/", params=params)
        assert len(os.listdir(str(root))) == 1

    @pytest.mark.parametrize(
        "pkgs, name, ver",
        (
            (
                ("test-1.0.tar.gz", "test-1.0-py2-py3-none-any.whl"),
                "test",
                "1.0",
            ),
        ),
    )
    def test_all_instances_removed(self, root, testapp, pkgs, name, ver):
        """Test that all instances of the target are removed."""
        for pkg in pkgs:
            root.join(pkg).write("")
        assert len(os.listdir(str(root))) == len(pkgs)
        params = {":action": "remove_pkg", "name": name, "version": ver}
        testapp.post("/", params=params)
        assert len(os.listdir(str(root))) == 0

    @pytest.mark.parametrize(
        "pkgs, name, ver",
        (
            # sdist uses dashes; wheel keeps underscores — PEP 503 equates them
            (
                ("aaa-bbb-1.0.tar.gz", "aaa_bbb-1.0-py3-none-any.whl"),
                "aaa-bbb",
                "1.0",
            ),
            (
                ("aaa-bbb-1.0.tar.gz", "aaa_bbb-1.0-py3-none-any.whl"),
                "aaa_bbb",
                "1.0",
            ),
        ),
    )
    def test_remove_pkg_normalizes_underscore_hyphen(
        self, root, testapp, pkgs, name, ver
    ):
        """remove_pkg must hit both sdist and wheel name spellings (#377)."""
        for pkg in pkgs:
            root.join(pkg).write("")
        assert len(os.listdir(str(root))) == len(pkgs)
        params = {":action": "remove_pkg", "name": name, "version": ver}
        testapp.post("/", params=params)
        assert len(os.listdir(str(root))) == 0

    def test_remove_pkg_mixed_case_dot_preserves_other_version(
        self, root, testapp
    ):
        """Mixed-case/dot spelling removes only the targeted version (#377)."""
        # SiluPanda: pin PEP 503 normalization + deletion boundary together.
        v1 = ("Aaa.Bbb-1.0.tar.gz", "Aaa_Bbb-1.0-py3-none-any.whl")
        v2 = ("Aaa.Bbb-2.0.tar.gz", "Aaa_Bbb-2.0-py3-none-any.whl")
        for pkg in v1 + v2:
            root.join(pkg).write("")
        assert len(os.listdir(str(root))) == 4
        params = {":action": "remove_pkg", "name": "Aaa.Bbb", "version": "1.0"}
        testapp.post("/", params=params)
        assert sorted(os.listdir(str(root))) == sorted(v2)

    @pytest.mark.parametrize(
        ("name", "version"),
        [
            (None, None),
            (None, ""),
            ("", None),
            (None, "1"),
            ("pkg", None),
            ("", "1"),
            ("pkg", ""),
        ],
    )
    def test_remove_pkg_missingNaveVersion(self, name, version, root, testapp):
        msg = f"Missing 'name'/'version' fields: name={name}, version={version}"
        params = {":action": "remove_pkg", "name": name, "version": version}
        params = dict((k, v) for k, v in params.items() if v is not None)
        resp = testapp.post("/", expect_errors=1, params=params)

        assert resp.status == "400 Bad Request"
        assert msg in unescape(resp.text)

    def test_remove_pkg_notFound(self, root, testapp):
        resp = testapp.post(
            "/",
            expect_errors=1,
            params={":action": "remove_pkg", "name": "foo", "version": "123"},
        )
        assert resp.status == "404 Not Found"
        assert "foo (123) not found" in unescape(resp.text)


def test_redirect_project_encodes_newlines():
    """Ensure raw newlines are url encoded in the generated redirect."""
    project = "\nSet-Cookie:malicious=1;"
    request = bottle_wrapper.Request(
        {"HTTP_X_FORWARDED_PROTO": "/\nSet-Cookie:malicious=1;"}
    )
    newpath = _app.get_bad_url_redirect_path(request, project)
    assert "\n" not in newpath


def test_bad_htpasswd_hash_is_forbidden(tmpdir, caplog):
    """A malformed htpasswd hash is a 403 like a wrong password, not a 500 (#535)."""
    from pypiserver import app as make_app

    pw_file = tmpdir.join("htpasswd")
    pw_file.write("broken:$apr1$!0FWoV!!$ktvc1M9Jd8ino63jJiI5f1\n")
    testapp = webtest.TestApp(
        make_app(
            roots=[pathlib.Path(tmpdir.strpath)],
            authenticate=["list"],
            password_file=pw_file.strpath,
            backend_arg="simple-dir",
        )
    )
    testapp.authorization = ("Basic", ("broken", "whatever"))

    testapp.get("/simple/", status=403)
    assert "'broken'" in caplog.text
