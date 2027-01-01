"""Publish missing release assets and promote the newest stable image."""

import os
import re
import subprocess
from importlib.metadata import version
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import urljoin

import httpx

RELEASE_TAG = re.compile(r"v([0-9]+)\.([0-9]+)\.([0-9]+)")


def _registry_token(registry, repo, auth):
    if registry == "ghcr.io":
        endpoint, service = "/token", registry
    else:
        endpoint, service = "/service/token", "cnb-registry"
    response = httpx.get(
        f"https://{registry}{endpoint}",
        auth=auth,
        params={"service": service, "scope": f"repository:{repo}:pull,push"},
        timeout=30,
    ).raise_for_status()
    return "Bearer " + response.json()["token"]


def image_exists(registry, repo, tag, auth):
    manifest = httpx.get(
        f"https://{registry}/v2/{repo}/manifests/{tag}",
        headers={
            "Authorization": _registry_token(registry, repo, auth),
            "Accept": (
                "application/vnd.oci.image.index.v1+json, "
                "application/vnd.oci.image.manifest.v1+json, "
                "application/vnd.docker.distribution.manifest.list.v2+json, "
                "application/vnd.docker.distribution.manifest.v2+json"
            ),
        },
        timeout=30,
    )
    if manifest.status_code == 404:
        code = manifest.json()["errors"][0]["code"]
        if code in ("MANIFEST_UNKNOWN", "NAME_UNKNOWN"):
            return False
        if registry == "docker.cnb.cool" and code == "NOT_FOUND":
            return False
    manifest.raise_for_status()
    return True


def _promote_latest(registry, repo, tag, auth):
    # A retry may run long after a newer release. Compare numeric components,
    # not tag strings (v2.10.0 is newer than v2.9.0).
    current = tuple(map(int, RELEASE_TAG.fullmatch(tag).groups()))
    url = httpx.URL(f"https://{registry}/v2/{repo}/tags/list")
    headers = {"Authorization": _registry_token(registry, repo, auth)}
    while True:
        page = httpx.get(url, headers=headers, timeout=30).raise_for_status()
        for other in page.json()["tags"]:
            match = RELEASE_TAG.fullmatch(other)
            if match and tuple(map(int, match.groups())) > current:
                print(f"Skipping latest for {tag}: {other} already exists")
                return
        if "next" not in page.links:
            break
        url = url.join(page.links["next"]["url"])
        if url.scheme != "https" or url.netloc != registry.encode():
            raise SystemExit("Invalid registry pagination URL")

    image = f"{registry}/{repo}"
    subprocess.run(
        [
            "docker",
            "buildx",
            "imagetools",
            "create",
            f"--tag={image}:latest",
            f"{image}:{tag}",
        ],
        check=True,
    )


def upload(api, release, path, github):
    headers = {"Content-Type": "application/octet-stream"}
    if github:
        api.post(
            release["upload_url"].split("{")[0],
            params={"name": path.name},
            headers=headers,
            content=path.read_bytes(),
        ).raise_for_status()
        return

    urls = (
        api.post(
            f"releases/{release['id']}/asset-upload-url",
            json={
                "asset_name": path.name,
                "size": path.stat().st_size,
                "overwrite": False,
            },
        )
        .raise_for_status()
        .json()
    )
    # The signed storage URL must never receive the repository token.
    result = httpx.put(
        urls["upload_url"],
        headers=headers,
        content=path.read_bytes(),
        timeout=60,
    )
    if not result.is_success:
        raise SystemExit(f"Asset upload failed: HTTP {result.status_code}")
    verify = httpx.URL(urljoin(str(api.base_url), urls["verify_url"]))
    if verify.scheme != "https" or verify.host != api.base_url.host:
        raise SystemExit("Invalid CNB confirmation URL")
    confirmation = api.post(verify)
    if not confirmation.is_success:
        raise SystemExit(
            f"Confirmation failed: HTTP {confirmation.status_code}"
        )


def _git(*args):
    return subprocess.check_output(["git", *args], encoding="utf-8").strip()


def _release_notes(github, repo, tag, image):
    ref = f"refs/tags/{tag}"
    tags = _git("tag", "--list", "v*", "--sort=-version:refname").splitlines()
    previous = next(
        (t for t in tags[tags.index(tag) + 1 :] if RELEASE_TAG.fullmatch(t)),
        None,
    )
    revision = ref
    heading = "## Commits"
    if previous:
        base = f"refs/tags/{previous}"
        if _git("merge-base", base, ref) != _git("rev-parse", f"{base}^{{}}"):
            # A rewrite can leave the previous tag on the old graph.
            tree = _git("rev-parse", f"{base}^{{tree}}")
            history = _git("log", "--first-parent", "--format=%T %H", ref)
            for entry in history.splitlines():
                if entry.startswith(tree + " "):
                    base = entry.split()[1]
                    break
            else:
                raise SystemExit(f"Cannot locate {previous} in {tag} history")
        revision = f"{base}..{ref}"
        heading += f" since {previous}"
    host = "github.com" if github else "cnb.cool"
    path = "commit" if github else "-/commit"
    url = f"https://{host}/{repo}/{path}"
    lines = [f"Container image: `{image}`", "", heading, ""]
    log = _git("log", "--topo-order", "--format=%H %s", revision, "--")
    for entry in log.splitlines():
        sha, _, title = entry.partition(" ")
        title = re.sub(r"([\\`*_\[\]<>])", r"\\\1", title)
        lines.append(f"- {title} ([`{sha[:8]}`]({url}/{sha}))")
    return "\n".join(lines)


def publish(api, github, repo, tag, registry, auth):
    response = api.get(f"releases/tags/{tag}")
    release = None
    if response.status_code != 404:
        release = response.raise_for_status().json()
    prefix = f"pypiserver-{tag[1:]}"
    missing = {f"{prefix}.tar.gz", f"{prefix}-py3-none-any.whl"}
    for asset in (release or {}).get("assets") or []:
        name = asset["name"]
        if name in missing:
            if not asset["size"] or (github and asset["state"] != "uploaded"):
                raise SystemExit(f"Incomplete release asset: {name}")
            missing.remove(name)
    image = f"{registry}/{repo}:{tag}"
    if release is None:
        notes = _release_notes(github, repo, tag, image)
    exists = image_exists(registry, repo, tag, auth)
    if exists:
        print(f"Skipping existing image {image}")
    if not missing:
        print(f"Skipping existing distributions for {tag}")
    with TemporaryDirectory() as dist:
        if missing:
            subprocess.run(["uv", "build", "--out-dir", dist], check=True)
            paths = [Path(dist, name) for name in sorted(missing)]
            subprocess.run(["twine", "check", *paths], check=True)
        if not exists:
            host = "github.com" if github else "cnb.cool"
            subprocess.run(
                [
                    "docker",
                    "buildx",
                    "build",
                    "--platform=linux/amd64,linux/arm64",
                    f"--label=org.opencontainers.image.source=https://{host}/{repo}",
                    f"--tag={image}",
                    "--push",
                    ".",
                ],
                check=True,
            )
        if missing:
            if release is None:
                data = {
                    "tag_name": tag,
                    "name": f"pypiserver {tag[1:]}",
                    "body": notes,
                }
                release = (
                    api.post("releases", json=data).raise_for_status().json()
                )
            for path in paths:
                print(f"Uploading {path.name}")
                upload(api, release, path, github)
    _promote_latest(registry, repo, tag, auth)


def main():
    env = os.environ
    github = env.get("GITHUB_ACTIONS") == "true"
    if github:
        if (
            env["GITHUB_EVENT_NAME"] != "push"
            or env["GITHUB_REF_TYPE"] != "tag"
        ):
            raise SystemExit("Expected a tag push")
        tag, repo = env["GITHUB_REF_NAME"], env["GITHUB_REPOSITORY"].lower()
        base = f"https://api.github.com/repos/{repo}"
        registry, auth = "ghcr.io", (env["GITHUB_ACTOR"], env["GH_TOKEN"])
    else:
        if env["CNB_EVENT"] != "tag_push":
            raise SystemExit("Expected a tag push")
        tag, repo = env["CNB_BRANCH"], env["CNB_REPO_SLUG_LOWERCASE"]
        base = f"https://api.cnb.cool/{repo}/-"
        registry, auth = "docker.cnb.cool", ("cnb", env["CNB_TOKEN"])
    if not RELEASE_TAG.fullmatch(tag):
        print("Skipping non-release tag")
        return
    if tag != f"v{version('pypiserver')}":
        raise SystemExit("Tag does not match the package version")
    with httpx.Client(
        base_url=base,
        headers={
            "Authorization": f"Bearer {auth[1]}",
            "Accept": "application/json"
            if github
            else "application/vnd.cnb.api+json",
        },
        timeout=60,
    ) as api:
        publish(api, github, repo, tag, registry, auth)


if __name__ == "__main__":
    main()
