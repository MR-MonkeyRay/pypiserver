"""Build the self-contained pages from a checkout, never from an sdist."""

import shutil
import subprocess
from pathlib import Path

from hatchling.builders.hooks.plugin.interface import BuildHookInterface


class ThemeBuildHook(BuildHookInterface):
    def initialize(self, version, build_data):
        theme = Path(self.root) / "themes" / "modern"
        # Only source distributions and Docker's Python stage omit the sources.
        if not (theme / "src").is_dir():
            return
        node = shutil.which("node")
        if not node:
            raise RuntimeError(
                "Building pypiserver from Git requires Node.js 18 or newer. "
                "Install a release wheel or source distribution instead."
            )
        subprocess.run([node, "build.mjs"], cwd=theme, check=True)
