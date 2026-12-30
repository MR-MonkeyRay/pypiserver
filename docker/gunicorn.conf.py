"""Default gunicorn config for the docker environment.

To override, mount a new gunicorn config at /data/gunicorn.conf.py in your
Docker container.
"""

# pylint: disable=invalid-name

# Enable to log every request
# accesslog = "-"
errorlog = "-"
preload_app = True
# Gunicorn 25+ creates a control socket under $HOME by default. The container
# does not need gunicornc, so disable it for non-root and arbitrary-UID runs.
control_socket_disable = True
# Share one directory index and use native file transfers on plain HTTP.
workers = 1
worker_class = "gthread"
threads = 8
