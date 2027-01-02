# Build scripts

- `ci.sh check` runs static checks; `ci.sh test` runs the Python tests.
- `ci.sh dist` builds the wheel and source archive, then tests both installations without Node.js.
- `package.sh` builds distributions in `dist/` for local use.
- `bumpver.py` updates the version and release date without creating tags.
- `release.py` runs after checks on `main`. It tags the tested commit, publishes missing distributions and images, and updates `latest` for the newest stable version.

See the [release workflow](../docs/contents/repo-maintenance/release-work.md) for versioning, publishing and recovery.
