"""Default gunicorn config for the docker environment.

To override, mount a new gunicorn config at /data/gunicorn.conf.py in your
Docker container.
"""

# pylint: disable=invalid-name

# Enable to log every request
# accesslog = "-"
errorlog = "-"
preload_app = True
# Share one directory index and use native file transfers on plain HTTP.
workers = 1
worker_class = "gthread"
threads = 8
