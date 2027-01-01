"""A release retry must not replace files or a tagged container."""

import importlib.util
import json
from pathlib import Path

import httpx
import pytest

spec = importlib.util.spec_from_file_location(
    "release", Path(__file__).parents[1] / "bin" / "release.py"
)
release = importlib.util.module_from_spec(spec)
spec.loader.exec_module(release)


@pytest.mark.parametrize("github", [True, False])
@pytest.mark.parametrize("existing", [0, 1, 2])
@pytest.mark.parametrize("has_image", [True, False])
def test_publish_missing(monkeypatch, github, existing, has_image):
    files = ["pypiserver-1.2.3.tar.gz", "pypiserver-1.2.3-py3-none-any.whl"]
    record = {
        "id": 1,
        "assets": [
            {"name": name, "state": "uploaded", "size": 123}
            for name in files[:existing]
        ],
        "upload_url": "https://uploads.github.com/assets{?name,label}",
    }
    uploaded = []
    images = []

    def request(req):
        if req.method == "GET" and req.url.path == "/releases/tags/v1.2.3":
            return httpx.Response(200 if existing else 404, json=record)
        assert req.method == "POST"
        if req.url.path == "/releases" and not existing:
            notes = json.loads(req.content)["body"]
            assert "Container image: `registry/owner/repo:v1.2.3`" in notes
            assert "## Commits since v1.2.2" in notes
            assert "fix: correct filenames" in notes
            host = (
                "github.com/owner/repo" if github else "cnb.cool/owner/repo/-"
            )
            assert f"https://{host}/commit/{'a' * 40}" in notes
            return httpx.Response(201, json=record)
        if github and req.url.path == "/assets":
            uploaded.append(req.url.params["name"])
            return httpx.Response(201)
        if not github and req.url.path == "/releases/1/asset-upload-url":
            form = json.loads(req.content)
            assert not form["overwrite"]
            return httpx.Response(
                201,
                json={
                    "upload_url": "https://storage.example/put",
                    "verify_url": f"https://api.cnb.cool/{form['asset_name']}",
                },
            )
        assert not github
        uploaded.append(req.url.path[1:])
        return httpx.Response(200)

    def registry_get(url, **kwargs):
        req = httpx.Request("GET", url)
        if req.url.path == "/service/token":
            return httpx.Response(200, request=req, json={"token": "test"})
        assert req.url.path == "/v2/owner/repo/tags/list"
        return httpx.Response(
            200, request=req, json={"tags": ["latest", "v1.2.3", "v2.0.0-rc1"]}
        )

    def run(command, check):
        if command[0] == "uv":
            assert existing < 2
            for name in files:
                Path(command[-1], name).write_bytes(b"package")
        if command[0] == "docker":
            if command[2] == "imagetools":
                assert sorted(uploaded) == sorted(files[existing:])
            images.append(command)

    def history(*args):
        assert not existing, "A retry must preserve edited notes"
        if args[0] == "tag":
            return "v1.2.4\nv1.2.3\nv1.2.3-rc1\nv1.2.2"
        if args[0] in ("merge-base", "rev-parse"):
            return "b" * 40
        assert "refs/tags/v1.2.2..refs/tags/v1.2.3" in args
        return "a" * 40 + " fix: correct filenames"

    monkeypatch.setattr(release, "_git", history)
    monkeypatch.setattr(release.subprocess, "run", run)
    monkeypatch.setattr(release, "image_exists", lambda *args: has_image)
    monkeypatch.setattr(httpx, "put", lambda *a, **kw: httpx.Response(200))
    monkeypatch.setattr(httpx, "get", registry_get)
    with httpx.Client(
        transport=httpx.MockTransport(request), base_url="https://api.cnb.cool"
    ) as api:
        release.publish(api, github, "owner/repo", "v1.2.3", "registry", None)
    assert sorted(uploaded) == sorted(files[existing:])
    assert images.pop() == [
        "docker",
        "buildx",
        "imagetools",
        "create",
        "--tag=registry/owner/repo:latest",
        "registry/owner/repo:v1.2.3",
    ]
    assert len(images) == int(not has_image)
    if images:
        assert "--tag=registry/owner/repo:v1.2.3" in images[0]
        assert "--platform=linux/amd64,linux/arm64" in images[0]


@pytest.mark.parametrize("registry", ["ghcr.io", "docker.cnb.cool"])
def test_old_release_cannot_roll_back_latest(monkeypatch, registry):
    def get(url, **kwargs):
        req = httpx.Request("GET", url)
        if req.url.path.endswith("/token"):
            return httpx.Response(200, request=req, json={"token": "test"})
        assert kwargs["headers"]["Authorization"] == "Bearer test"
        if not req.url.query:
            return httpx.Response(
                200,
                request=req,
                json={"tags": ["latest", "v2.9.0"]},
                headers={"Link": '<?last=v2.9.0>; rel="next"'},
            )
        return httpx.Response(200, request=req, json={"tags": ["v2.10.0"]})

    monkeypatch.setattr(httpx, "get", get)
    monkeypatch.setattr(
        release.subprocess, "run", lambda *a, **kw: pytest.fail("downgrade")
    )
    release._promote_latest(registry, "owner/repo", "v2.9.0", None)


def test_registry_pagination_cannot_forward_token(monkeypatch):
    def get(url, **kwargs):
        req = httpx.Request("GET", url)
        assert req.url.host == "ghcr.io"
        if req.url.path == "/token":
            return httpx.Response(200, request=req, json={"token": "test"})
        return httpx.Response(
            200,
            request=req,
            json={"tags": ["v1.0.0"]},
            headers={"Link": '<https://other.example/>; rel="next"'},
        )

    monkeypatch.setattr(httpx, "get", get)
    with pytest.raises(SystemExit, match="pagination"):
        release._promote_latest("ghcr.io", "owner/repo", "v1.0.0", None)


@pytest.mark.parametrize("status", [403, 429, 500])
def test_registry_listing_failure_does_not_move_latest(monkeypatch, status):
    def get(url, **kwargs):
        req = httpx.Request("GET", url)
        if req.url.path == "/token":
            return httpx.Response(200, request=req, json={"token": "test"})
        return httpx.Response(status, request=req)

    monkeypatch.setattr(httpx, "get", get)
    monkeypatch.setattr(
        release.subprocess, "run", lambda *a, **kw: pytest.fail("moved latest")
    )
    with pytest.raises(httpx.HTTPStatusError):
        release._promote_latest("ghcr.io", "owner/repo", "v1.0.0", None)


def test_rewritten_history_uses_equivalent_release_tree(monkeypatch):
    def history(*args):
        if args[0] == "tag":
            return "v2.6.1\nv2.5.2"
        if args[0] == "merge-base":
            return "ancestor"
        if args[0] == "rev-parse":
            return "tree" if args[1].endswith("^{tree}") else "old"
        if "--first-parent" in args:
            return "other current\ntree rewritten"
        assert "rewritten..refs/tags/v2.6.1" in args
        return "abcdef123456 fix: [link](url)\n12345678 feat: 多语言"

    monkeypatch.setattr(release, "_git", history)
    notes = release._release_notes(True, "owner/repo", "v2.6.1", "image")
    assert r"fix: \[link\](url)" in notes
    assert "feat: 多语言" in notes
    assert notes.count("/commit/") == 2


def test_incomplete_github_asset():
    asset = {"name": "pypiserver-1.2.3.tar.gz", "state": "starter", "size": 0}
    transport = httpx.MockTransport(
        lambda req: httpx.Response(200, json={"assets": [asset]})
    )
    with httpx.Client(
        transport=transport, base_url="https://api.github.com"
    ) as api:
        with pytest.raises(SystemExit, match="Incomplete release asset"):
            release.publish(api, True, "owner/repo", "v1.2.3", "ghcr.io", None)


@pytest.mark.parametrize("github", [True, False])
@pytest.mark.parametrize("tag", ["v0.0.0", "v1.2.3-rc", "v1.2.3;echo"])
def test_invalid_tags_do_not_publish(monkeypatch, github, tag):
    for key, value in {
        "GITHUB_ACTIONS": str(github).lower(),
        "GITHUB_EVENT_NAME": "push",
        "GITHUB_REF_TYPE": "tag",
        "GITHUB_REF_NAME": tag,
        "GITHUB_REPOSITORY": "owner/repo",
        "GITHUB_ACTOR": "owner",
        "GH_TOKEN": "test",
        "CNB_EVENT": "tag_push",
        "CNB_BRANCH": tag,
        "CNB_REPO_SLUG_LOWERCASE": "owner/repo",
        "CNB_TOKEN": "test",
    }.items():
        monkeypatch.setenv(key, value)
    monkeypatch.setattr(
        release, "publish", lambda *args: pytest.fail("published")
    )
    if tag == "v0.0.0":
        with pytest.raises(SystemExit, match="does not match"):
            release.main()
    else:
        release.main()


@pytest.mark.parametrize(
    "registry,code",
    [("ghcr.io", "MANIFEST_UNKNOWN"), ("docker.cnb.cool", "NOT_FOUND")],
)
def test_missing_manifest(monkeypatch, registry, code):
    def get(url, **kwargs):
        req = httpx.Request("GET", url)
        if url.endswith("/token"):
            return httpx.Response(200, request=req, json={"token": "test"})
        return httpx.Response(
            404, request=req, json={"errors": [{"code": code}]}
        )

    monkeypatch.setattr(httpx, "get", get)
    assert not release.image_exists(registry, "owner/repo", "v1.2.3", None)


@pytest.mark.parametrize("status", [401, 403, 429, 500])
def test_registry_failure_is_not_a_missing_image(monkeypatch, status):
    def get(url, **kwargs):
        req = httpx.Request("GET", url)
        if url.endswith("/token"):
            return httpx.Response(200, request=req, json={"token": "test"})
        return httpx.Response(status, request=req)

    monkeypatch.setattr(httpx, "get", get)
    with pytest.raises(httpx.HTTPStatusError):
        release.image_exists("ghcr.io", "owner/repo", "v1.2.3", None)
