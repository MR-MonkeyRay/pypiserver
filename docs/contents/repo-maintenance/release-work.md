# Release workflow

Branch pushes and pull requests run checks and tests on [GitHub](https://github.com/MR-MonkeyRay/pypiserver/actions/workflows/ci.yml) and [CNB](https://cnb.cool/mr_monkeyray/pypiserver/-/build/logs). GitHub also tests multiple Python versions and the Docker service. Only a push to `main` can publish, and only after all required checks pass. Pushing a tag does not trigger a release.

## Publish a version

Use Node.js 18 or later when building from Git. Run `sh bin/ci.sh dist` to test both distributions locally. Before tagging, each publisher installs both packages without Node.js and checks the modern home page, index, project page and download.

1. On `develop`, update `CHANGES.rst` and run `uv run --locked --group test python bin/bumpver.py X.Y.Z` with the new stable version. Review the version and date in `pypiserver/__init__.py` and `README.md`.
2. Commit the changes, push `develop` to both remotes and open a pull request to each `main`. Do not create or push a tag yourself.
3. Merge after checks pass. Each host independently builds and checks the distributions, creates `vX.Y.Z` on its tested `main` commit, pushes the multi-platform image and publishes the release files using its built-in credentials.

CI skips prereleases and versions older than the newest stable tag. A completed version with both release files, a versioned image and a matching `latest` needs no further builds or writes. To ship more changes, bump the version again.

New releases list the commit subjects and links since the preceding stable `vX.Y.Z` tag, including changes merged from other branches. Untagged version bumps and prereleases do not start a new range. Rerunning a release preserves any edits to its notes.

| Host | Wheel and source archive | Linux amd64 and arm64 image |
| --- | --- | --- |
| GitHub | [Releases](https://github.com/MR-MonkeyRay/pypiserver/releases) | `ghcr.io/mr-monkeyray/pypiserver:vX.Y.Z` |
| CNB | [Releases](https://cnb.cool/mr_monkeyray/pypiserver/-/releases) | `docker.cnb.cool/mr_monkeyray/pypiserver:vX.Y.Z` |

After uploading the release files, each host updates `latest` to the same multi-platform image as the newest stable `vX.Y.Z` tag. Pin the full version for reproducible deployments. No minor-version aliases are moved. These builds do not publish to the upstream PyPI or Docker Hub accounts. GHCR packages may require a one-time visibility change for anonymous pulls.

## Recover a partial release

Rerun the failed `main` push pipeline on the original commit. Do not move or delete its tag. A different commit cannot supply missing files or images for that tag. Each host serializes releases, preserves existing assets and notes, and can repair `latest` without rebuilding the image. It never promotes an older version over a newer stable image. Protect version tags from external writes while allowing CI to create them.
