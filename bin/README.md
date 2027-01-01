# Build scripts

- `ci.sh check` runs static checks; `ci.sh test` runs the Python tests.
- `package.sh` builds distributions in `dist/` for local use.
- `bumpver.py` updates the version and release date.
- `release.py` publishes missing distributions and versioned images, then updates `latest` for the newest stable version.

See the [release workflow](../docs/contents/repo-maintenance/release-work.md) for versioning, publishing and recovery.
