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
    created = []
    head = "a" * 40
    tagged = bool(existing or has_image)

    def request(req):
        if req.method == "GET" and req.url.path == "/releases/tags/v1.2.3":
            return httpx.Response(200 if existing else 404, json=record)
        assert req.method == "POST"
        if req.url.path in ("/git/refs", "/git/tags"):
            assert not tagged
            assert req.url.path == ("/git/refs" if github else "/git/tags")
            assert json.loads(req.content) == (
                {"ref": "refs/tags/v1.2.3", "sha": head}
                if github
                else {"name": "v1.2.3", "target": head}
            )
            created.append(head)
            return httpx.Response(201)
        if req.url.path == "/releases" and not existing:
            assert tagged or created == [head]
            assert json.loads(req.content)["target_commitish"] == head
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
        if args[0] == "tag":
            return ("v1.2.3\n" if tagged else "") + "v1.2.3-rc1\nv1.2.2"
        if args[0] == "rev-parse" and args[1] in (
            "HEAD",
            "refs/tags/v1.2.3^{commit}",
        ):
            return head
        assert not existing, "A retry must preserve edited notes"
        if args[0] in ("merge-base", "rev-parse"):
            return "b" * 40
        assert "refs/tags/v1.2.2..HEAD" in args
        return "a" * 40 + " fix: correct filenames"

    monkeypatch.setattr(release, "_git", history)
    monkeypatch.setattr(release.subprocess, "run", run)
    monkeypatch.setattr(
        release, "image_digest", lambda *args: "digest" if has_image else None
    )
    monkeypatch.setattr(httpx, "put", lambda *a, **kw: httpx.Response(200))
    monkeypatch.setattr(httpx, "get", registry_get)
    with httpx.Client(
        transport=httpx.MockTransport(request), base_url="https://api.cnb.cool"
    ) as api:
        release.publish(api, github, "owner/repo", "v1.2.3", "registry", None)
    assert sorted(uploaded) == sorted(files[existing:])
    assert created == ([] if tagged else [head])
    if existing == 2 and has_image:
        assert not images
        return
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


def test_failed_install_check_prevents_tag_and_image(monkeypatch):
    def run(command, check):
        if command[0] == "uv":
            for suffix in ("-py3-none-any.whl", ".tar.gz"):
                Path(command[-1], "pypiserver-1.2.3" + suffix).touch()
        elif command[0] != "twine":
            assert command[1].name == "check_dist.py"
            raise release.subprocess.CalledProcessError(1, command)

    def request(req):
        assert req.method == "GET", "Published an unverified build"
        return httpx.Response(404)

    monkeypatch.setattr(release, "_git", lambda *args: "")
    monkeypatch.setattr(release, "image_digest", lambda *args: None)
    monkeypatch.setattr(release.subprocess, "run", run)
    with (
        httpx.Client(
            transport=httpx.MockTransport(request), base_url="https://api.test"
        ) as api,
        pytest.raises(release.subprocess.CalledProcessError),
    ):
        release.publish(api, True, "owner/repo", "v1.2.3", "ghcr.io", None)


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
        if args[0] == "merge-base":
            return "ancestor"
        if args[0] == "rev-parse":
            return "tree" if args[1].endswith("^{tree}") else "old"
        if "--first-parent" in args:
            return "other current\ntree rewritten"
        assert "rewritten..HEAD" in args
        return "abcdef123456 fix: [link](url)\n12345678 feat: 多语言"

    monkeypatch.setattr(release, "_git", history)
    notes = release._release_notes(
        True, "owner/repo", "v2.6.1", "image", "v2.5.2"
    )
    assert r"fix: \[link\](url)" in notes
    assert "feat: 多语言" in notes
    assert notes.count("/commit/") == 2


def test_skip_older_main_build(monkeypatch):
    monkeypatch.setattr(release, "_git", lambda *args: "v2.10.0\nv2.9.0")
    with httpx.Client(
        transport=httpx.MockTransport(
            lambda req: pytest.fail("published older version")
        )
    ) as api:
        release.publish(api, True, "owner/repo", "v2.9.0", "ghcr.io", None)


def test_incomplete_release_cannot_mix_commits(monkeypatch):
    def history(*args):
        if args[0] == "tag":
            return "v1.2.3"
        return "new" if args[1] == "HEAD" else "original"

    monkeypatch.setattr(release, "_git", history)
    monkeypatch.setattr(release, "image_digest", lambda *args: None)
    with (
        httpx.Client(
            transport=httpx.MockTransport(lambda req: httpx.Response(404)),
            base_url="https://api.github.com",
        ) as api,
        pytest.raises(SystemExit, match="original main build"),
    ):
        release.publish(api, True, "owner/repo", "v1.2.3", "ghcr.io", None)


def test_repair_latest_without_rebuilding(monkeypatch):
    monkeypatch.setattr(release, "_git", lambda *args: "v1.2.3")
    monkeypatch.setattr(
        release, "image_digest", lambda registry, repo, tag, auth: tag
    )
    promoted = []
    monkeypatch.setattr(
        release, "_promote_latest", lambda *args: promoted.append(args[2])
    )
    assets = [
        {"name": f"pypiserver-1.2.3{suffix}", "size": 42, "state": "uploaded"}
        for suffix in (".tar.gz", "-py3-none-any.whl")
    ]

    def request(req):
        assert req.method == "GET"
        return httpx.Response(200, json={"assets": assets})

    with httpx.Client(
        transport=httpx.MockTransport(request),
        base_url="https://api.github.com",
    ) as api:
        release.publish(api, True, "owner/repo", "v1.2.3", "ghcr.io", None)
    assert promoted == ["v1.2.3"]


def test_incomplete_github_asset(monkeypatch):
    monkeypatch.setattr(release, "_git", lambda *args: "v1.2.3")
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
@pytest.mark.parametrize(
    "event,branch,version,expected",
    [
        ("push", "main", "2.6.4", ["v2.6.4"]),
        ("push", "develop", "2.6.4", []),
        ("push", "feature/main", "2.6.4", []),
        ("pull_request", "main", "2.6.4", []),
        ("workflow_dispatch", "main", "2.6.4", []),
        ("tag_push", "v2.6.4", "2.6.4", []),
        ("push", "main", "2.6.4rc1", []),
    ],
)
def test_only_stable_main_push_publishes(
    monkeypatch, github, event, branch, version, expected
):
    ref = f"refs/heads/{branch}"
    if github and event == "tag_push":
        event, ref = "push", f"refs/tags/{branch}"
    for key, value in {
        "GITHUB_ACTIONS": str(github).lower(),
        "GITHUB_EVENT_NAME": event,
        "GITHUB_REF": ref,
        "GITHUB_REPOSITORY": "owner/repo",
        "GITHUB_ACTOR": "owner",
        "GH_TOKEN": "test",
        "CNB_EVENT": event,
        "CNB_BRANCH": branch,
        "CNB_REPO_SLUG_LOWERCASE": "owner/repo",
        "CNB_TOKEN": "test",
    }.items():
        monkeypatch.setenv(key, value)
    published = []
    monkeypatch.setattr(release, "version", lambda package: version)
    monkeypatch.setattr(
        release, "publish", lambda *args: published.append(args[3])
    )
    release.main()
    assert published == expected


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
    assert release.image_digest(registry, "owner/repo", "v1.2.3", None) is None


@pytest.mark.parametrize("status", [401, 403, 429, 500])
def test_registry_failure_is_not_a_missing_image(monkeypatch, status):
    def get(url, **kwargs):
        req = httpx.Request("GET", url)
        if url.endswith("/token"):
            return httpx.Response(200, request=req, json={"token": "test"})
        return httpx.Response(status, request=req)

    monkeypatch.setattr(httpx, "get", get)
    with pytest.raises(httpx.HTTPStatusError):
        release.image_digest("ghcr.io", "owner/repo", "v1.2.3", None)
