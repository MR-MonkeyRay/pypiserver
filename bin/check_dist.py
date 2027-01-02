"""Exercise each release artifact outside the checkout without Node.js."""

import os
import shutil
import subprocess
import sys
import venv
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
from urllib.request import urlopen
from wsgiref.simple_server import make_server


def smoke_test():
    from pypiserver import app

    if shutil.which("node") or shutil.which("npm"):
        raise RuntimeError("Expected an installation without Node.js")
    root = Path.cwd() / "packages"
    root.mkdir()
    (root / "demo-1.zip").write_bytes(b"package")
    application = app(
        roots=[root],
        theme="modern",
        backend_arg="simple-dir",
        disable_fallback=True,
    )
    with make_server("127.0.0.1", 0, application) as server:
        thread = Thread(target=server.serve_forever, args=(0.05,))
        thread.start()
        try:
            for path, marker in (
                ("/", b'data-simple="/simple/"'),
                ("/simple/", b'data-directory="lazy"'),
                ("/simple/demo/", b'data-project="demo"'),
                ("/packages/demo-1.zip", b"package"),
            ):
                url = f"http://127.0.0.1:{server.server_port}{path}"
                with urlopen(url, timeout=10) as response:
                    body = response.read()
                if path.startswith("/packages/"):
                    valid = body == marker
                else:
                    valid = marker in body
                if not valid:
                    raise RuntimeError(f"Unexpected response from {path}")
        finally:
            server.shutdown()
            thread.join()


def check(artifact):
    with TemporaryDirectory() as tmp:
        venv.create(tmp)
        scripts = Path(tmp) / ("Scripts" if os.name == "nt" else "bin")
        python = scripts / ("python.exe" if os.name == "nt" else "python")
        env = dict(os.environ, PATH=str(scripts), PYTHONPATH="")
        subprocess.run(
            [
                sys.executable,
                "-m",
                "pip",
                "--python",
                python,
                "install",
                "--no-cache-dir",
                "--disable-pip-version-check",
                artifact.resolve(),
            ],
            cwd=tmp,
            env=env,
            check=True,
        )
        subprocess.run(
            [python, "-I", Path(__file__).resolve(), "--smoke"],
            cwd=tmp,
            env=env,
            check=True,
        )
        print(f"Verified {artifact.name} without Node.js")


if __name__ == "__main__":
    if sys.argv[1:] == ["--smoke"]:
        smoke_test()
    else:
        wheel, source = map(Path, sys.argv[1:])
        if wheel.suffix != ".whl" or not source.name.endswith(".tar.gz"):
            raise SystemExit("Expected a wheel and a source distribution")
        check(wheel)
        check(source)
