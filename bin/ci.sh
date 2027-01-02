#!/bin/sh
set -eu

case "$1" in
    check)
        uv run --locked ruff format --check pypiserver bin/release.py bin/check_dist.py hatch_build.py
        uv run --locked ruff check --diff pypiserver
        uv run --locked ruff check bin/release.py bin/check_dist.py hatch_build.py tests/test_release.py
        uv run --locked mdformat --check README.md
        uv run --locked mypy docker/test_docker.py pypiserver/config.py tests/test_init.py bin/bumpver.py --follow-imports=skip
        ;;
    theme)
        cd themes/modern
        npm ci --no-audit --no-fund
        npm test
        npm run check
        ;;
    dist)
        dist=$(mktemp -d)
        trap 'rm -rf "$dist"' EXIT
        uv build --out-dir "$dist"
        uv run --locked --group test python bin/check_dist.py "$dist"/*.whl "$dist"/*.tar.gz
        ;;
    test)
        # CNB injects registry credentials; Twine must use the local test server.
        unset TWINE_USERNAME TWINE_PASSWORD TWINE_REPOSITORY_URL
        uv run --locked --group test pytest tests
        ;;
    *) exit 2 ;;
esac
