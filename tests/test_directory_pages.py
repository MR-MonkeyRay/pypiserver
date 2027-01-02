import os

import pytest
import webtest

from pypiserver import app


@pytest.fixture(params=["simple-dir", "cached-dir"])
def directory(tmp_path, request):
    for i, name in enumerate(("my-demo", "demo-other", "demo", "extra")):
        file = tmp_path / f"{name}-1.zip"
        file.write_bytes(b"x" * i)
        os.utime(file, (1000 + i, 1000 + i))
    (tmp_path / "demo-other-2.zip").touch()
    (tmp_path / "empty-1.zip.asc").touch()
    client = webtest.TestApp(app(roots=[tmp_path], backend_arg=request.param))
    try:
        yield client
    finally:
        if request.param == "cached-dir":
            client.app._pypiserver_config.backend.backend.cache_manager.close()


@pytest.mark.parametrize(
    "backend,count,paged",
    [
        ("cached-dir", 1, False),
        ("cached-dir", 180, True),
        ("simple-dir", 180, False),
    ],
)
def test_directory_initial_response(tmp_path, backend, count, paged):
    names = [f"{'x' * 190}{i:03}" for i in range(count)]
    for name in names:
        (tmp_path / f"{name}-1.zip").touch()
    client = webtest.TestApp(app(roots=[tmp_path], backend_arg=backend))
    try:
        url = "/projects.json?view=directory"
        response = client.get(url)
        if paged:
            assert response.json == {"names": names}
        else:
            assert "names" not in response.json
            assert list(response.json["projects"]) == names
        client.get(
            url, headers={"If-None-Match": response.headers["ETag"]}, status=304
        )
    finally:
        if backend == "cached-dir":
            client.app._pypiserver_config.backend.backend.cache_manager.close()


def test_global_search_sort_and_paging(directory):
    def names(query):
        return list(directory.get("/projects.json?" + query).json["projects"])

    url = "/projects.json?q=Demo&limit=1&offset=1"
    result = directory.get(url)
    assert result.json["total"] == 3
    assert list(result.json["projects"]) == ["demo-other"]
    directory.get(
        url, headers={"If-None-Match": result.headers["ETag"]}, status=304
    )
    assert names("q=MY.__DEMO") == ["my-demo"]
    assert names("q=demo&sort=-name") == ["my-demo", "demo-other", "demo"]
    assert names("sort=-versions&limit=1") == ["demo-other"]
    assert names("sort=-size&offset=1&limit=2") == ["demo", "demo-other"]
    assert names("sort=size")[0] == "demo-other"
    assert names("sort=time")[-1] == "empty"
    assert names("sort=-time")[-1] == "empty"
    assert names("offset=100") == []
    assert names("q=no-match") == []
    assert "total" not in directory.get("/projects.json").json
    for query in (
        "limit=0",
        "limit=501",
        "offset=-1",
        "offset=bad",
        "sort=random",
    ):
        directory.get("/projects.json?" + query, status=400)
