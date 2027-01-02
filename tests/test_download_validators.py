import os

import webtest

from pypiserver import app


def test_resume_requires_the_same_archive(tmp_path):
    path = tmp_path / "demo-1.zip"
    path.write_bytes(b"abcdef")
    url = "/packages/demo-1.zip"
    client = webtest.TestApp(
        app(
            roots=[tmp_path],
            backend_arg="simple-dir",
            overwrite=True,
            cache_control=600,
        )
    )
    first = client.get(url)
    old = first.headers["ETag"]
    date = first.headers["Last-Modified"]
    assert first.headers["Cache-Control"] == "public, no-cache"
    replacement = tmp_path / ".replacement"
    replacement.write_bytes(b"123456")
    ns = path.stat().st_mtime_ns
    os.utime(replacement, ns=(ns, ns))
    replacement.replace(path)
    current = client.head(url).headers["ETag"]
    assert current != old
    for etag in (old, None):
        headers = {"If-Modified-Since": date}
        if etag:
            headers["If-None-Match"] = etag
        assert client.get(url, headers=headers).body == b"123456"
    for etag in (current, "*", f'"old", W/{current}'):
        client.get(url, headers={"If-None-Match": etag}, status=304)
    for guard in (old, date, "W/" + current, "invalid"):
        headers = {"Range": "bytes=2-", "If-Range": guard}
        assert client.get(url, headers=headers).body == b"123456"
    headers = {"Range": "bytes=2-", "If-Range": current}
    assert client.get(url, headers=headers, status=206).body == b"3456"
    assert client.head(url, headers=headers).content_length == 6
    bad = client.get(url, headers={"Range": "bytes=9-"}, status=416)
    assert bad.headers["Content-Range"] == "bytes */6"
