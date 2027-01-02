FROM --platform=$BUILDPLATFORM node:24-alpine AS theme
WORKDIR /theme
COPY themes/modern/build.mjs .
COPY themes/modern/src src
RUN node build.mjs

FROM python:3.14-alpine3.23 AS base

# Copy the requirements & code and install them
# Do this in a separate image in a separate directory
# to not have all the build stuff in the final image
FROM base AS builder_dependencies

WORKDIR /code

COPY LICENSE.txt .
COPY pyproject.toml .

# Install requirements
RUN apk add --no-cache --virtual .build-deps \
        build-base \
        libffi-dev \
    && mkdir /install \
    && python -m pip install \
        --no-warn-script-location \
        --prefix=/install \
        --group docker

# Install pypiserver
# - do this separately from deps so that when developing, every change does not
#   require reinstalling deps
COPY pypiserver pypiserver
COPY hatch_build.py .
COPY --from=theme /theme/welcome.html /theme/simple.html /theme/LICENSES.txt themes/modern/
COPY README.md .
RUN python -m pip install --no-warn-script-location --prefix=/install .

FROM base

WORKDIR /data
# Copy the libraries installed via pip
COPY --from=builder_dependencies /install /usr/local
COPY docker/entrypoint.sh /entrypoint.sh
COPY docker/gunicorn.conf.py /data

# Use a consistent user and group ID so that linux users
# can create a corresponding system user and set permissions
# if desired.
RUN apk add --no-cache bash gosu \
    && addgroup -S -g 9898 pypiserver \
    && adduser -S -u 9898 -G pypiserver pypiserver --home /data \
    && mkdir -p /data/packages \
    && chmod +x /entrypoint.sh

VOLUME /data/packages
ENV PYPISERVER_PORT=8080
# PORT is deprecated. Please use PYPISERVER_PORT instead
ENV PORT=$PYPISERVER_PORT
# Flush logs immediately to stdout
ENV PYTHONUNBUFFERED=t
EXPOSE $PYPISERVER_PORT

ENTRYPOINT ["/entrypoint.sh"]
