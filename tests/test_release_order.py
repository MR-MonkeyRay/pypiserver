import pytest
import webtest

from pypiserver import app


@pytest.fixture(params=["simple-dir", "cached-dir"])
def catalog(tmp_path, request):
    backend = request.param

    def load(*files):
        for name in files:
            (tmp_path / f"demo-{name}").touch()
        client = webtest.TestApp(app(roots=[tmp_path], backend_arg=backend))
        if backend == "cached-dir":
            manager = client.app._pypiserver_config.backend.backend.cache_manager
            request.addfinalizer(manager.close)
        summary = client.get("/projects.json").json["projects"]["demo"]
        details = client.get("/projects/demo/releases").json
        return summary, details

    return load


def test_epoch_local_and_post_releases_sort_before_legacy(catalog):
    summary, details = catalog(
        "2014.04.zip",
        "1!1.0.zip",
        "1!1.0+local.2.zip",
        "1!1.0+local.10.zip",
        "1!1.0.post1.zip",
        "1!2.0rc1.zip",
        "1!2.0.dev1.zip",
        "9999.0custom.zip",
    )
    assert [row["version"] for row in details["versions"]] == [
        "1!2.0rc1",
        "1!2.0.dev1",
        "1!1.0.post1",
        "1!1.0+local.10",
        "1!1.0+local.2",
        "1!1.0",
        "2014.04",
        "9999.0custom",
    ]
    assert summary["version"] == details["latest"] == "1!1.0.post1"
    assert "status" not in details["versions"][-1]


def test_wheel_build_is_a_tiebreaker_not_a_post_release(catalog):
    summary, details = catalog(
        "1.0-10a-py3-none-any.whl",
        "1.0-2-py3-none-any.whl",
        "1.0-10b-py3-none-any.whl",
        "1.0.zip",
        "1.0-1.tar.gz",
        "1.0.post2.zip",
    )
    assert summary["version"] == details["latest"] == "1.0.post2"
    rows = details["versions"]
    assert [(row["version"], row.get("release")) for row in rows] == [
        ("1.0.post2", None),
        ("1.0-1", None),
        ("1.0-10b", "1.0"),
        ("1.0-10a", "1.0"),
        ("1.0-2", "1.0"),
        ("1.0", None),
    ]


def test_yanked_build_does_not_mask_source_post_release(catalog):
    wheel = "1.0-3-py3-none-any.whl"
    summary, details = catalog(
        wheel, wheel + ".yanked", "1.0-3.tar.gz", "1.0.post2.zip"
    )
    assert summary["version"] == details["latest"] == "1.0-3"
    assert "release" not in details["versions"][0]


@pytest.mark.parametrize(
    ("files", "version", "status"),
    [
        (["1.0custom.zip", "2.0rc1.zip"], "1.0custom", None),
        (
            ["2.0rc1-5-py3-none-any.whl", "1.0.dev1.zip"],
            "2.0rc1-5",
            "prerelease",
        ),
        (["1.0.zip", "1.0.zip.yanked"], None, "yanked"),
        (["1.0.zip", "1.0.zip.yanked", "1.0.tar.gz"], "1.0", None),
    ],
)
def test_recommendation_skips_signatures_and_yanked_files(
    catalog, files, version, status
):
    summary, details = catalog("3!1.zip.asc", *files)
    assert summary["version"] == details["latest"] == version
    assert summary.get("status") == status
    assert details["versions"][0]["unavailable"]
    if version is None:
        assert "size" not in summary


def test_signature_only_keeps_display_version_but_not_install_target(catalog):
    summary, details = catalog("1!1.zip.asc", "2014.04.zip.asc")
    assert summary == {"version": "1!1", "versions": 2}
    assert details["latest"] is None
    assert all(row["unavailable"] for row in details["versions"])
