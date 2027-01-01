# Release workflow

Every branch push runs checks and Python tests on [GitHub](https://github.com/MR-MonkeyRay/pypiserver/actions/workflows/ci.yml) and [CNB](https://cnb.cool/mr_monkeyray/pypiserver/-/build/logs). GitHub also tests pull requests, multiple Python versions and the Docker service. Branches do not publish packages or images.

## Publish a version

1. Push the changes to `main` on both remotes. Wait for both pipelines to pass on the same commit.
2. Update `CHANGES.rst`, `pypiserver/__init__.py` and the version and date in `README.md`. Commit and push the version change to both remotes, then check both builds again.
3. Tag that commit with `v` followed by the exact package version, for example `git tag -a v2.5.1 -m 'Release 2.5.1'`. Push the tag explicitly with `git push origin v2.5.1` and `git push cnb v2.5.1`.

Tag pipelines repeat checks before publishing. A mismatched version fails the release. Both hosts use their built-in job credentials. Enable GitHub Actions and CNB automatic triggers in the repository settings.

New releases list the commit subjects and links since the preceding stable `vX.Y.Z` tag, including changes merged from other branches. Untagged version bumps and prereleases do not start a new range. Rerunning a release preserves any edits to its notes.

| Host | Wheel and source archive | Linux amd64 and arm64 image |
| --- | --- | --- |
| GitHub | [Releases](https://github.com/MR-MonkeyRay/pypiserver/releases) | `ghcr.io/mr-monkeyray/pypiserver:vX.Y.Z` |
| CNB | [Releases](https://cnb.cool/mr_monkeyray/pypiserver/-/releases) | `docker.cnb.cool/mr_monkeyray/pypiserver:vX.Y.Z` |

After uploading the release files, each host updates `latest` to the same multi-platform image as the newest stable `vX.Y.Z` tag. Pin the full version for reproducible deployments. No minor-version aliases are moved. These builds do not publish to the upstream PyPI or Docker Hub accounts. GHCR packages may require a one-time visibility change for anonymous pulls.

## Recover a partial release

Rerun the failed tag pipeline without moving the tag. Each host serializes image releases and publishes only missing files and versioned images. A retry can repair `latest` without rebuilding the image, but skips the update if the registry already has a higher stable version. Existing release notes are preserved. Protect version tags from external writes and allow the pipeline to update `latest`.
