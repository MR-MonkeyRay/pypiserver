import os

import webtest

from pypiserver import app, cache


def test_release_stat_budget_and_summary_refresh(tmp_path, monkeypatch):
    # Consume file changes explicitly so the stats are independent of watchdog.
    monkeypatch.setattr(cache._Directory, "dispatch", lambda *_: None)
    first = tmp_path / "demo-1.zip"
    source = tmp_path / "demo-1.tar.gz"
    other = tmp_path / "demo-2.zip"
    for path, timestamp in (
        (first, 1000000000),
        (source, 1000000002),
        (other, 1000000004),
    ):
        path.write_bytes(b"archive")
        os.utime(path, (timestamp, timestamp))
    client = webtest.TestApp(app(roots=[tmp_path], backend_arg="cached-dir"))
    manager = client.app._pypiserver_config.backend.backend.cache_manager
    base = "/projects/demo/releases"
    files = base + "/1/files"
    paths = {str(first), str(source), str(other)}
    reads = set()
    stat = os.stat

    def track(path, *args, **kwargs):
        if not isinstance(path, int) and os.fspath(path) in paths:
            reads.add(os.fspath(path))
        return stat(path, *args, **kwargs)

    def timestamps(response):
        return {
            row["version"]: row["updated"] for row in response.json["versions"]
        }

    try:
        monkeypatch.setattr(os, "stat", track)
        page = client.get(files)
        assert reads == {str(first), str(source)}
        reads.clear()
        client.get(base + "/404/files", status=404)
        file_headers = {"If-None-Match": page.headers["ETag"]}
        client.get(files, headers=file_headers, status=304)
        assert not reads
        summary = client.get(base)
        assert reads == {str(other)}
        assert timestamps(summary) == {
            "1": "2001-09-09T01:46:42.000000Z",
            "2": "2001-09-09T01:46:44.000000Z",
        }
        reads.clear()
        summary_headers = {"If-None-Match": summary.headers["ETag"]}
        client.get(base, headers=summary_headers, status=304)
        assert not reads
        first.write_bytes(b"new")
        os.utime(first, (1000000010, 1000000010))
        manager.invalidate_file(first)
        latest = client.get(files, headers=file_headers)
        assert sorted(f["size"] for f in latest.json["files"]) == [3, 7]
        changed = client.get(base, headers=summary_headers)
        assert timestamps(changed)["1"] == "2001-09-09T01:46:50.000000Z"
        if os.name == "posix":  # Only incremental scans reuse other versions.
            assert str(other) not in reads
    finally:
        manager.close()
