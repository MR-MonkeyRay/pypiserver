"""Optional worker-local counters. Never log request URLs or credentials."""

import json
import logging
import os
import threading
import time
from collections import defaultdict
from typing import Any

log = logging.getLogger(__name__)

# Only fixed route templates, never request paths or query parameters.
_ROUTES = {
    "/": "home",
    "/simple/": "index",
    "/simple/:project/": "project",
    "/projects.json": "directory",
    "/projects/:project/releases": "releases",
    "/projects/:project/releases/:version/files": "files",
    "/projects/:project/releases/files": "files",
    "/packages/:filename#.*#": "download",
}


class Metrics:
    def __init__(self) -> None:
        self._reset()
        if hasattr(os, "register_at_fork"):
            os.register_at_fork(after_in_child=self._reset)

    def _reset(self) -> None:
        self._lock = threading.Lock()
        self._values: dict[str, float] = defaultdict(float)
        self._next_log = 0.0

    def add(self, name: str, value: float = 1) -> None:
        with self._lock:
            self._values[name] += value

    def set(self, name: str, value: int) -> None:
        with self._lock:
            self._values[name] = value

    def instrument(self, wsgi: Any) -> Any:
        def measured(environ: dict, start_response: Any) -> Any:
            start = time.monotonic()

            def headers(status: str, fields: list, exc_info: Any = None) -> Any:
                now = time.monotonic()
                elapsed = now - start
                route = environ.get("bottle.route")
                group = _ROUTES.get(route.rule) if route else None
                with self._lock:
                    counters = self._values
                    counters["requests"] += 1
                    counters["request_seconds"] += elapsed
                    if group and environ["REQUEST_METHOD"] in ("GET", "HEAD"):
                        counters[group + "_requests"] += 1
                        counters[group + "_request_seconds"] += elapsed
                    counters["responses_" + status[:3]] += 1
                    if elapsed >= 0.1:
                        counters["requests_over_100ms"] += 1
                    if elapsed >= 1:
                        counters["requests_over_1s"] += 1
                    snapshot = None
                    if now >= self._next_log:
                        self._next_log = now + 60
                        snapshot = dict(counters, pid=os.getpid())
                if snapshot is not None:
                    # Direct Gunicorn deployments may have no root handler.
                    if not log.hasHandlers():
                        log.addHandler(logging.StreamHandler())
                    log.info("pypiserver_metrics %s", json.dumps(snapshot))
                if exc_info is None:
                    return start_response(status, fields)
                return start_response(status, fields, exc_info)

            return wsgi(environ, headers)

        return measured


metrics = Metrics() if os.environ.get("PYPISERVER_METRICS") == "1" else None
if metrics is not None:
    log.setLevel(logging.INFO)
