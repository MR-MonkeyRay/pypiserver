import errno
import hashlib
import logging
import mimetypes
import os
import posixpath
import re
import threading
import time
import xmlrpc.client as xmlrpclib
import zipfile
from collections import OrderedDict, defaultdict, namedtuple
from contextlib import ExitStack
from functools import lru_cache
from io import BytesIO
from itertools import chain, islice
from json import dumps
from pathlib import Path
from tempfile import TemporaryFile
from urllib.parse import quote, unquote, urljoin, urlparse, urlsplit
from xml.parsers.expat import ExpatError

import defusedxml.minidom
import multipart
from defusedxml.common import DefusedXmlException
from packaging.utils import InvalidName

from pypiserver.config import RunConfig

from . import __version__
from ._digests import batch_digests
from ._metrics import metrics
from .backend import staged_upload
from .bottle_wrapper import (
    Bottle,
    FileUpload,
    HTTPError,
    html_escape,
    redirect,
    request,
    response,
    static_file,
    template,
)
from .cache import IndexBusy
from .pkg_helpers import (
    guess_pkgname_and_version,
    normalize_pkgname_for_url,
    parse_version,
)

log = logging.getLogger(__name__)
config: RunConfig
app = Bottle()
if metrics is not None:
    app.wsgi = metrics.instrument(app.wsgi)


def request_fullpath(request):
    parsed = urlparse(request.urlparts.scheme + "://" + request.urlparts.netloc)
    return parsed.path.rstrip("/") + "/" + request.fullpath.lstrip("/")


def get_bad_url_redirect_path(request, project):
    """Get the path for a bad root url."""
    uri = request_fullpath(request)
    if uri.endswith("/"):
        uri = uri[:-1]
    uri = uri.rsplit("/", 1)[0]
    project = quote(project)
    uri += f"/simple/{project}/"
    return uri


def _busy():
    return HTTPError(
        503,
        "Package index is being refreshed",
        headers={"Retry-After": "1", "Cache-Control": "no-store"},
    )


@app.install
def _index_errors(callback):
    def handle(*args, **kwargs):
        try:
            return callback(*args, **kwargs)
        except IndexBusy:
            return _busy()

    return handle


class auth:
    """decorator to apply authentication if specified for the decorated method & action"""

    def __init__(self, action):
        self.action = action

    def __call__(self, method):
        def protector(*args, **kwargs):
            if self.action in config.authenticate:
                if not request.auth or request.auth[1] is None:
                    raise HTTPError(
                        401, headers={"WWW-Authenticate": 'Basic realm="pypi"'}
                    )
                if not config.auther(*request.auth):
                    raise HTTPError(403)
            return method(*args, **kwargs)

        return protector


@app.hook("before_request")
def log_request():
    log.info(config.log_req_frmt, request.environ)


@app.hook("after_request")
def log_response():
    log.info(
        config.log_res_frmt,
        {  # vars(response))  ## DOES NOT WORK!
            "response": response,
            "status": response.status,
            "headers": response.headers,
            "body": response.body,
            "cookies": response._cookies,
        },
    )


@app.error
def log_error(http_error):
    log.info(config.log_err_frmt, vars(http_error))


@app.error(404)
def _not_found(error):
    # A missing project or archive may be uploaded on the next request.
    response.set_header("Cache-Control", "no-store")
    return app.default_error_handler(error)


@app.route("/favicon.ico")
def favicon():
    return HTTPError(404)


@app.route("/")
def root():
    parsed = urlparse(request.urlparts.scheme + "://" + request.urlparts.netloc)
    fp = parsed.path.rstrip("/") + "/" + request.fullpath.lstrip("/")

    # Ensure template() does not consider `msg` as filename!
    msg = config.welcome_msg + "\n"
    count = config.backend.package_count()
    if metrics is not None:
        metrics.set("package_count", count)
    return template(
        msg,
        URL=request.url.rstrip("/") + "/",
        VERSION=__version__,
        NUMPKGS=count,
        PACKAGES=fp.rstrip("/") + "/packages/",
        SIMPLE=fp.rstrip("/") + "/simple/",
    )


_bottle_upload_filename_re = re.compile(r"[a-z0-9_.!+-]+", re.I)


def is_valid_pkg_filename(fname):
    """See https://github.com/pypiserver/pypiserver/issues/102"""
    return _bottle_upload_filename_re.fullmatch(fname) is not None


def doc_upload(files):
    try:
        content = files["content"]
    except KeyError:
        raise HTTPError(400, "Missing 'content' file-field!")
    try:
        with zipfile.ZipFile(content.file) as zf:
            zf.getinfo("index.html")
    except Exception:
        raise HTTPError(400, "not a zip file")


def remove_pkg(forms):
    name = forms.get("name")
    version = forms.get("version")
    if not name or not version:
        msg = f"Missing 'name'/'version' fields: name={name}, version={version}"
        raise HTTPError(400, msg)

    pkgs = list(config.backend.find_version(name, version, ordered=False))
    if not pkgs:
        raise HTTPError(404, f"{name} ({version}) not found")
    for pkg in pkgs:
        config.backend.remove_package(pkg)


Upload = namedtuple("Upload", "pkg sig")


def file_upload(files):
    ufiles = Upload(files.get("content"), files.get("gpg_signature"))
    if not ufiles.pkg:
        raise HTTPError(400, "Missing 'content' file-field!")
    if (
        ufiles.sig
        and f"{ufiles.pkg.raw_filename}.asc" != ufiles.sig.raw_filename
    ):
        raise HTTPError(
            400,
            f"Unrelated signature {ufiles.sig!r} for package {ufiles.pkg!r}!",
        )

    for uf in ufiles:
        if not uf:
            continue
        if (
            not is_valid_pkg_filename(uf.raw_filename)
            or guess_pkgname_and_version(uf.raw_filename) is None
        ):
            raise HTTPError(400, f"Bad filename: {uf.raw_filename}")

        backend = config.backend
        overwrite = config.overwrite
        try:
            if not overwrite and backend.exists(uf.raw_filename):
                raise FileExistsError(uf.raw_filename)
            backend.add_package(uf.raw_filename, uf.file, overwrite=overwrite)
        except InvalidName as exc:
            raise HTTPError(400, f"Bad filename: {uf.raw_filename}") from exc
        except NotADirectoryError as exc:
            raise HTTPError(409, "Project directory unavailable") from exc
        except FileExistsError:
            log.warning(
                f"Cannot upload {uf.raw_filename!r} since it already exists! \n"
                "  You may start server with `--overwrite` option. "
            )

            http_code = 409
            # twine 1.7.0+ expects status 400 to match compatibility with pypi.org
            # see: https://github.com/pypa/twine/issues/1265
            if "twine" in request.headers.get("User-Agent", ""):
                http_code = 400

            raise HTTPError(
                http_code,
                f"Package {uf.raw_filename!r} already exists!\n"
                "  You may start server with `--overwrite` option.",
            )

        if request.auth:
            user = request.auth[0]
        else:
            user = "anon"
        log.info(f"User {user!r} stored {uf.raw_filename!r}.")


def _upload_stream(uploads):
    try:
        root = Path(config.package_root).resolve()
        return uploads.enter_context(staged_upload(root))
    except OSError as exc:
        # The action can follow the file. Validation-only requests such as
        # doc_upload are supported even on read-only package directories.
        if exc.errno not in (errno.EROFS, errno.EACCES, errno.EPERM):
            raise
        return uploads.enter_context(TemporaryFile())


def _multipart_chunks(chunks, boundary):
    # The parser accepts '--boundary--suffix' as EOF. Require the first
    # closing delimiter to end its line, even across short WSGI reads.
    marker = b"\r\n--" + boundary.encode() + b"--"
    tail = b""
    for chunk in chunks:
        data = tail + chunk if tail else chunk
        index = data.find(marker)
        if index >= 0:
            end = index + len(marker)
            if len(data) >= end + 2:
                if not data.startswith(b"\r\n", end):
                    raise HTTPError(400, "Malformed final multipart boundary")
                yield chunk
                yield from chunks
                return
        tail = data[-(len(marker) + 1) :]
        if b"\r" not in tail:
            tail = b""
        yield chunk
    if marker in tail and not tail.endswith(marker):
        raise HTTPError(400, "Incomplete final multipart boundary")


def _upload_form(uploads):
    env = request.environ
    if (
        not request.content_type.startswith("multipart/form-data")
        or "bottle.request.body" in env
    ):
        return request.forms, request.files

    read = env["wsgi.input"].read
    if request.chunked and env.get("wsgi.input_terminated"):
        # Gunicorn decodes chunk framing and provides an EOF-delimited input.
        chunks = iter(lambda: read(256 * 1024), b"")
    elif not request.chunked and request.content_length > request.MEMFILE_MAX:
        chunks = request._iter_body(read, 256 * 1024)
    else:
        return request.forms, request.files

    forms, files = {}, {}
    try:
        _, options = multipart.parse_options_header(env["CONTENT_TYPE"])
        boundary = options.get("boundary", "")
        with multipart.PushMultipartParser(boundary) as parser:
            checked = _multipart_chunks(chunks, boundary)
            events = chain.from_iterable(map(parser.parse, checked))
            for part in events:
                # Every header is followed by payload chunks and a None marker.
                sink = None
                if part.filename is None:
                    if part.name in (":action", "name", "version"):
                        sink = BytesIO()
                elif part.name in ("content", "gpg_signature"):
                    if part.name in files:
                        raise HTTPError(400, "Duplicate upload file")
                    sink = _upload_stream(uploads)
                for data in events:
                    if data is None:
                        break
                    if sink is not None:
                        if (
                            part.filename is None
                            and part.bytes_received > request.MEMFILE_MAX
                        ):
                            raise HTTPError(413, "Upload field too large")
                        sink.write(data)
                if sink is None:
                    continue
                if part.filename is None:
                    forms[part.name] = sink.getvalue().decode(
                        "utf-8", "replace"
                    )
                else:
                    sink.seek(0)
                    files[part.name] = FileUpload(
                        sink, part.name, part.filename
                    )
    except multipart.MultipartError as exc:
        raise HTTPError(400, "Invalid or incomplete multipart request") from exc
    return forms, files


@app.post("/")
@auth("update")
def update():
    if metrics is not None:
        start = time.monotonic()
    with ExitStack() as uploads:
        forms, files = _upload_form(uploads)
        result = _dispatch_update(forms, files)
        if metrics is not None and forms.get(":action") == "file_upload":
            metrics.add("uploads")
            metrics.add("upload_seconds", time.monotonic() - start)
        return result


def _dispatch_update(forms, files):
    try:
        action = forms[":action"]
    except KeyError:
        raise HTTPError(400, "Missing ':action' field!")

    if action in ("verify", "submit"):
        log.warning(f"Ignored ':action': {action}")
    elif action == "doc_upload":
        doc_upload(files)
    elif action == "remove_pkg":
        remove_pkg(forms)
    elif action == "file_upload":
        file_upload(files)
    else:
        raise HTTPError(400, f"Unsupported ':action' field: {action}")

    return ""


@app.route("/simple")
@app.route("/simple/:project")
@app.route("/packages")
@auth("list")
def pep_503_redirects(project=None):
    return redirect(request_fullpath(request) + "/", 301)


@app.post("/RPC2")
@auth("list")
def handle_rpc():
    """Handle pip-style RPC2 search requests"""
    try:
        parser = defusedxml.minidom.parse(request.body)
    except (DefusedXmlException, ExpatError):
        raise HTTPError(400, "Invalid or unsafe XML payload")
    methodname = (
        parser.getElementsByTagName("methodName")[0]
        .childNodes[0]
        .wholeText.strip()
    )
    log.debug(f"Processing RPC2 request for '{methodname}'")
    if methodname == "search":
        value = (
            parser.getElementsByTagName("string")[0]
            .childNodes[0]
            .wholeText.strip()
        )
        response = []
        ordering = 0
        for p in config.backend.get_all_packages():
            if p.pkgname.count(value) > 0:
                # We do not presently have any description/summary, returning
                # version instead
                d = {
                    "_pypi_ordering": ordering,
                    "version": p.version,
                    "name": p.pkgname,
                    "summary": p.version,
                }
                response.append(d)
            ordering += 1
        call_string = xmlrpclib.dumps(
            (response,), "search", methodresponse=True
        )
        return call_string


@app.route("/simple/")
@auth("list")
def simpleindex():
    backend = config.backend
    custom = _custom_page()
    revision = backend.project_revision()
    if revision is None:
        return _render_index(backend, custom)
    return _conditional(*_cached_index(backend, revision, custom))


def _custom_page():
    """Tell whether this request gets the custom page around the links."""
    if config.simple_template is None:
        return False
    response.set_header("Vary", "Accept")
    # Installers name the index media types, which browsers never do. They only
    # need the links, so spare them the styles and scripts of a custom page.
    accept = request.headers.get("Accept", "").lower()
    return "application/vnd.pypi.simple" not in accept


def _conditional(body, etag):
    response.set_header("ETag", etag)
    response.set_header("Cache-Control", "private, no-cache")
    validators = request.headers.get("If-None-Match", "").strip()
    if validators == "*" or any(
        match[1] == etag
        for match in re.finditer(
            r'(?:^|,)\s*(?:W/)?("[^"]*")\s*(?=,|$)', validators
        )
    ):
        response.status = 304
        return b""
    return body


@lru_cache(maxsize=2)
def _cached_index(backend, revision, custom):
    # A content validator also works when the next request hits another worker.
    return _representation(_render_index(backend, custom))


def _representation(text):
    body = text.encode("utf-8")
    return body, '"' + hashlib.blake2b(body, digest_size=16).hexdigest() + '"'


def _fill_page(links, project=""):
    # The server writes the links, so a custom page never handles URLs or hashes.
    rows = """% for text, href in links:
        <a href="{{href}}">{{text}}</a><br>
% end
"""
    page = config.simple_template.replace("{{PROJECT}}", html_escape(project))
    return page.replace("{{LINKS}}", template(rows, links=links))


def _render_index(backend, custom):
    links = sorted(backend.get_projects())
    if metrics is not None:
        metrics.set("project_count", len(links))
    if custom:
        return _fill_page([(p, f"{p}/") for p in links])
    tmpl = """<!DOCTYPE html>
<html lang="en">
    <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <title>Simple Index</title>
    </head>
    <body>
        <h1>Simple Index</h1>
        % for p in links:
                <a href="{{p}}/">{{p}}</a><br>
        % end
    </body>
</html>
    """
    return template(tmpl, links=links)


# Only fast-path ordinary package names. Keep urljoin's handling of URL
# syntax, unusual filesystem names and paths with dot components.
_plain_path = re.compile(
    r"[a-zA-Z0-9_+!-][a-zA-Z0-9_.+!-]*(?:/[a-zA-Z0-9_+!-][a-zA-Z0-9_.+!-]*)*"
)


def _hashed_files(packages, *, project_page=False):
    for pkg in packages:
        try:
            filename = pkg.fname_and_hash
        except FileNotFoundError:
            # Another worker removed the package after the directory scan.
            continue
        except (PermissionError, IsADirectoryError, NotADirectoryError) as exc:
            if project_page:
                raise
            # The archive listing may already have sent its first chunk.
            log.warning("Skipping unreadable package %s: %s", pkg.fn, exc)
            continue
        relfn = pkg.relfn if project_page else pkg.relfn_unix
        yield relfn, pkg.version, filename


def _package_links(files, base, *, project_page=False):
    prefix = "../../packages/" if project_page else ""
    directory = urljoin(base, prefix or "./")
    for relfn, _, filename in files:
        label = os.path.basename(relfn) if project_page else relfn
        if _plain_path.fullmatch(relfn):
            yield label, directory + filename
        else:
            yield label, urljoin(base, prefix + filename)


# Keep only the latest representation per project and URL. Never hold the
# lock while reading files, rendering templates or writing a response.
_pages = OrderedDict()
_pages_lock = threading.Lock()
_page_bytes = 0
_page_budget = 8 * 1024 * 1024


def _project_page(render, project, base, files):
    global _page_bytes
    key = render, project, base
    with _pages_lock:
        entry = _pages.get(key)
        if entry is not None:
            _pages.move_to_end(key)
    if entry is not None and entry[0] == files:
        if metrics is not None:
            metrics.add("page_hits")
        return _conditional(*entry[1])
    if metrics is not None:
        metrics.add("page_misses")
    page = _representation(render(project, base, files))
    size = len(page[0])
    if size <= _page_budget:
        with _pages_lock:
            previous = _pages.pop(key, None)
            if previous:
                _page_bytes -= len(previous[1][0])
            while len(_pages) >= 128 or _page_bytes + size > _page_budget:
                _, (_, evicted) = _pages.popitem(last=False)
                _page_bytes -= len(evicted[0])
            _pages[key] = files, page
            _page_bytes += size
    return _conditional(*page)


def _redirects_to_self(location):
    url = request.url
    try:
        current = urlsplit(url)
        port = current.port
    except ValueError as exc:
        raise HTTPError(400, "Invalid request URL") from exc
    target = urlsplit(urljoin(url, location))
    if target.scheme != current.scheme or target.hostname != current.hostname:
        return False
    default_port = 443 if current.scheme == "https" else 80
    if (target.port or default_port) != (port or default_port):
        return False

    # Include SCRIPT_NAME and any path in X-Forwarded-Host exactly once.
    path = posixpath.normpath(request_fullpath(request))
    prefix = request.environ.get("HTTP_X_FORWARDED_PREFIX", "").rstrip("/")
    if prefix and not path.startswith(prefix + "/"):
        path = prefix + path
    # The short project route also redirects back to /simple/:project/.
    root, _, project = path.rpartition("/simple/")
    destination = posixpath.normpath(unquote(target.path))
    return destination in (path, f"{root}/{project}")


@app.route("/simple/:project/")
@auth("list")
@batch_digests()
def simple(project):
    # PEP 503: require normalized project
    normalized = normalize_pkgname_for_url(project)
    if project != normalized:
        return redirect(
            urljoin(request_fullpath(request), f"../{normalized}/"), 301
        )

    packages = config.backend.find_project_packages(project, ordered=False)
    # Overwrites can change hashes without changing the directory listing.
    files = tuple(_hashed_files(packages, project_page=True))
    if not files:
        if not config.disable_fallback:
            location = f"{config.fallback_url.rstrip('/')}/{project}/"
            if not _redirects_to_self(location):
                response.set_header("Cache-Control", "no-store")
                return redirect(location)
        return HTTPError(404, f"Not Found ({normalized} does not exist)\n\n")
    render = _render_custom_project if _custom_page() else _render_project
    return _project_page(render, project, request_fullpath(request), files)


def _project_links(base, files):
    ordered = sorted(files, key=lambda x: (parse_version(x[1]), x[0]))
    return _package_links(ordered, base, project_page=True)


def _render_custom_project(project, base, files):
    return _fill_page(_project_links(base, files), project)


def _render_project(project, base, files):
    links = _project_links(base, files)
    tmpl = """<!DOCTYPE html>
<html lang="en">
    <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <title>Links for {{project}}</title>
    </head>
    <body>
        <h1>Links for {{project}}</h1>
        % for file, href in links:
            <a href="{{href}}">{{file}}</a><br>
        % end
    </body>
</html>
    """
    return template(tmpl, project=project, links=links)


@app.route("/packages/")
@auth("list")
def list_packages():
    # Bottle starts consuming a streaming response after route plugins return.
    try:
        yield from _archive()
    except IndexBusy:
        raise _busy() from None


def _archive():
    fp = request_fullpath(request)
    packages = iter(config.backend.get_sorted_packages())
    header = """<!DOCTYPE html>
<html lang="en">
    <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <title>Index of packages</title>
    </head>
    <body>
        <h1>Index of packages</h1>
"""
    rows = """% for file, href in links:
            <a href="{{href}}">{{file}}</a><br>
% end
"""
    footer = "    </body>\n</html>\n    "
    # Close the digest batch before yielding to the WSGI server. A slow or
    # disconnected client must not hold request-local state across writes.
    chunk = header
    while group := tuple(islice(packages, 256)):
        with batch_digests(pkg.fn for pkg in group):
            links = _package_links(_hashed_files(group), fp)
            page = template(rows, links=links)
        if page:
            yield chunk + page
            chunk = ""
    yield chunk + footer


@app.route("/packages/:filename#.*#")
@auth("download")
def server_static(filename):
    package = config.backend.find_file(filename)
    if package is None:
        return HTTPError(404, f"Not Found ({filename} does not exist)\n\n")

    result = static_file(
        package.relfn,
        root=package.root,
        mimetype=mimetypes.guess_type(filename)[0],
    )
    if "download" in config.authenticate:
        result.set_header("Cache-Control", "private, no-cache")
    elif config.cache_control and result.status_code in (200, 206, 304):
        result.set_header(
            "Cache-Control", f"public, max-age={config.cache_control}"
        )
    if (
        metrics is not None
        and request.method == "GET"
        and result.status_code in (200, 206)
    ):
        metrics.add("downloads")
        metrics.add("download_bytes", result.content_length)
    return result


@app.route("/:project/json")
@auth("list")
def json_info(project):
    # PEP 503: require normalized project
    normalized = normalize_pkgname_for_url(project)
    if project != normalized:
        return redirect(
            urljoin(request_fullpath(request), f"../{normalized}/json"), 301
        )

    packages = tuple(
        (pkg.version, pkg.relfn_unix if os.sep == "\\" else pkg.relfn)
        for pkg in config.backend.find_project_packages(project)
    )
    if not packages:
        raise HTTPError(404, f"package {project} not found")
    response.content_type = "application/json"
    base = request.urlparts._replace(query="").geturl()
    return _project_page(_render_json, project, base, packages)


def _render_json(_project, req_url, packages):
    versions = {}
    releases = defaultdict(list)
    directory = urljoin(req_url, "../packages/")
    for version, filename in packages:
        if version not in versions:
            versions[version] = parse_version(version)
        url = (
            directory + filename
            if _plain_path.fullmatch(filename)
            else urljoin(req_url, "../packages/" + filename)
        )
        releases[version].append({"url": url})

    ordered = sorted(versions, key=versions.__getitem__, reverse=True)
    rv = {
        "info": {"version": ordered[0]},
        "releases": {v: releases[v] for v in ordered},
    }
    return dumps(rv)


@app.route("/:project")
@app.route("/:project/")
def bad_url(project):
    """Redirect unknown root URLs to /simple/."""
    return redirect(get_bad_url_redirect_path(request, project))
