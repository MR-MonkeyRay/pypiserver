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
from datetime import datetime, timezone
from functools import lru_cache
from io import BytesIO
from itertools import chain, islice
from json import dumps, loads
from pathlib import Path
from tempfile import TemporaryFile
from urllib.parse import quote, unquote, urljoin, urlparse, urlsplit
from xml.parsers.expat import ExpatError

import defusedxml.minidom
import multipart
from defusedxml.common import DefusedXmlException
from packaging.utils import InvalidName
from packaging.version import InvalidVersion, Version

from pypiserver.config import RunConfig

from . import __version__
from ._digests import batch_digests, gevent_patched
from ._metrics import metrics
from ._releases import Release, first_by_path
from .backend import CachingFileBackend, staged_upload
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
from .cache import IndexBusy, _index_lock
from .pkg_helpers import (
    guess_pkgname_and_version,
    normalize_pkgname,
    normalize_pkgname_for_url,
    parse_version,
    wheel_file_re,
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
                credentials = request.auth
                if not credentials or credentials[1] is None:
                    headers = {"Cache-Control": "no-store"}
                    # Don't prompt for credentials during background reads.
                    if request.method in ("GET", "HEAD") and request.is_xhr:
                        raise HTTPError(403, headers=headers)
                    headers["WWW-Authenticate"] = 'Basic realm="pypi"'
                    raise HTTPError(401, headers=headers)
                if not config.auther(*credentials):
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
    fp = request_fullpath(request)

    # Ensure template() does not consider `msg` as filename!
    msg = config.welcome_msg + "\n"
    count = config.backend.package_count()
    if metrics is not None:
        metrics.set("package_count", count)
    body = template(
        msg,
        URL=request.url.rstrip("/") + "/",
        VERSION=__version__,
        NUMPKGS=count,
        PACKAGES=fp.rstrip("/") + "/packages/",
        SIMPLE=fp.rstrip("/") + "/simple/",
        COPYRIGHT=getattr(config, "copyright", ""),
    )
    return _conditional(_representation(body), public=True, forwarded=True)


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


def _visible(packages):
    return first_by_path(packages) if len(config.roots) > 1 else packages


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
        for p in _visible(config.backend.get_all_packages()):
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
    if custom and 'data-directory="lazy"' in custom:
        response.set_header("Vary", "Accept, Sec-Fetch-Dest")
        if request.query.get("full") == "1":
            custom = None
        elif request.headers.get("Sec-Fetch-Dest") in ("document", "iframe"):
            return _conditional(_directory_shell(custom))
    revision = backend.project_revision()
    if revision is None:
        page = _render_index(backend, custom)
    else:
        page = _cached_index(backend, revision, custom)
    return _conditional(page)


@lru_cache(maxsize=1)
def _directory_shell(custom):
    return _representation('<a href="?full=1">All projects</a>', custom)


def _file_stat(pkg):
    if pkg is None or pkg.fn is None:
        return None
    try:
        stat = os.stat(pkg.fn)
    except OSError:
        return None
    return stat.st_size, stat.st_mtime


def _set_file_facts(entry, facts):
    if facts is not None:
        size, mtime = facts
        entry["size"] = size
        entry["upload_time_iso_8601"] = _utc_timestamp(mtime)


def _utc_timestamp(mtime):
    timestamp = datetime.fromtimestamp(mtime, timezone.utc)
    return timestamp.isoformat(timespec="microseconds").replace("+00:00", "Z")


def _representative(packages, version):
    source = first = None
    for pkg in packages:
        if pkg.version != version or pkg.yanked is not None:
            continue
        name = pkg.relfn.lower()
        if name.endswith(".asc"):
            continue
        if name.endswith("-any.whl"):
            return pkg
        if first is None:
            first = pkg
        if source is None and not name.endswith(
            (".whl", ".egg", ".exe", ".msi")
        ):
            source = pkg
    return source or first


_ReleaseVersion = namedtuple("_ReleaseVersion", "key version release status")


def _release_file_priority(pkg):
    # A source post-release and a wheel build can share the same raw key.
    # Prefer an available wheel in that case, independent of listing order.
    return (
        not pkg.relfn.endswith(".asc"),
        pkg.yanked is None,
        "-" in pkg.version and pkg.relfn.endswith((".whl", ".whl.asc")),
    )


def _release_version(pkg):
    status = None
    if pkg.relfn.endswith(".asc"):
        status = "signature"
    elif pkg.yanked is not None:
        status = "yanked"
    if "-" in pkg.version:
        filename = os.path.basename(pkg.relfn).removesuffix(".asc")
        if wheel := wheel_file_re.match(filename):
            return _release_info(
                pkg.version, wheel["ver"], wheel["build"], status
            )
    return _release_info(pkg.version, pkg.version, None, status)


@lru_cache(maxsize=4096)
def _release_info(version, release, build, status):
    # Wheel builds break ties within a release, unlike PEP 440 post releases.
    build_key = ()
    if build:
        number, suffix = re.fullmatch(r"(\d+)(.*)", build).groups()
        build_key = (int(number), suffix)
    try:
        parsed = Version(release)
    except InvalidVersion:
        key = (False, parse_version(release), build_key, version)
    else:
        key = (True, parsed, build_key, version)
        if status is None:
            status = "prerelease" if parsed.is_prerelease else "stable"
    return _ReleaseVersion(key, version, release, status)


# Keep the historical legacy fallback ahead of prereleases, not stable.
_recommendation_priority = {
    "stable": 4,
    None: 3,
    "prerelease": 2,
    "yanked": 1,
    "signature": 0,
}


def _latest_version(candidates):
    return max(
        candidates,
        key=lambda row: (_recommendation_priority[row.status], row.key),
    )


def _summary_entry(packages):
    versions = {}
    for pkg in packages:
        version = pkg.version
        if version in versions:
            pkg = max(versions[version], pkg, key=_release_file_priority)
        versions[version] = pkg
    latest = _latest_version(map(_release_version, versions.values()))
    entry = {"version": latest.version, "versions": len(versions)}
    if latest.status == "signature":
        # Preserve the historical display version without claiming file facts.
        return entry
    if latest.status in ("prerelease", "yanked"):
        entry["status"] = latest.status
    if latest.status == "yanked":
        entry["version"] = None
    else:
        pkg = _representative(packages, latest.version)
        _set_file_facts(entry, _file_stat(pkg))
    return entry


class _ProjectSummary:
    def __init__(self):
        self.lock = threading.Lock()
        self.rows = {}
        self.page = None

    def get(self, backend, *, rows=False):
        # Consume all root deltas and publish the result as one operation.
        # Directory locks are released before reading stats or encoding JSON.
        with _index_lock(self.lock):
            previous, self.page = self.page, None
            changes = []
            listings = backend.summary_listings(changes)
            dirty = None
            if previous is not None and None not in changes:
                if not any(changes):
                    self.page = previous
                    return self.rows if rows else previous
                dirty = set().union(*changes)
            # An interrupted gevent request must not publish a late result.
            if gevent_patched():
                from gevent import get_hub

                result = get_hub().threadpool.apply(
                    self.render, (listings, dirty)
                )
            else:
                result = self.render(listings, dirty)
            self.rows, self.page = result
            return self.rows if rows else self.page

    def render(self, listings, dirty):
        if dirty is None:
            rows = {}
            dirty = sorted(set().union(*(item.projects for item in listings)))
            reorder = False
        else:
            rows = self.rows.copy()
            reorder = not dirty.issubset(rows.keys())
        for name in dirty:
            packages = _project_files(listings, name)
            if not packages:
                rows.pop(name, None)
                continue
            rows[name] = (
                dumps(name) + ": " + dumps(_summary_entry(packages))
            ).encode()
        if reorder:
            rows = {name: rows[name] for name in sorted(rows)}
        # Stream the envelope without copying the full directory a second time.
        parts = (b'{"projects": {', b", ".join(rows.values()), b"}}")
        return rows, _page(parts)


@lru_cache(maxsize=1)
def _worker_summary(backend, pid):
    return _ProjectSummary()


def _project_names(backend):
    return _representation(dumps({"names": sorted(backend.get_projects())}))


@lru_cache(maxsize=1)
def _cached_names(backend, revision):
    return _project_names(backend)


def _project_files(listings, name):
    if len(listings) == 1:
        return listings[0].projects.get(name, ())
    matches = chain.from_iterable(
        item.projects.get(name, ()) for item in listings
    )
    return list(first_by_path(matches))


def _directory_page(storage, query):
    try:
        limit = int(query.get("limit", "100"))
        offset = int(query.get("offset", "0"))
    except ValueError:
        raise HTTPError(400, "Invalid pagination") from None
    if not 1 <= limit <= 500 or offset < 0:
        raise HTTPError(400, "Expected limit 1-500 and non-negative offset")
    order = query.get("sort", "name")
    field = order.removeprefix("-")
    if field not in ("name", "versions", "size", "time"):
        raise HTTPError(400, "Unknown project sort field")
    if isinstance(storage, CachingFileBackend) and field == "name":
        listings = tuple(storage._listings(ordered=False))
        names = sorted(set().union(*(item.projects for item in listings)))

        def facts(name):
            return _summary_entry(_project_files(listings, name))
    elif isinstance(storage, CachingFileBackend):
        snapshot = _worker_summary(storage, os.getpid()).get(storage, rows=True)
        names = list(snapshot)

        def facts(name):
            return loads(b"{" + snapshot[name] + b"}")[name]
    else:
        groups = defaultdict(list)
        for pkg in _visible(storage.get_all_packages()):
            groups[pkg.pkgname_norm].append(pkg)
        names = sorted(groups)

        def facts(name):
            return _summary_entry(groups[name])

    words = normalize_pkgname(query.get("q", "").strip())
    if words:
        names = [name for name in names if words in name]
    count = len(names)
    reverse = order.startswith("-")
    if field == "name":
        if words:
            names.sort(key=lambda n: (n != words, not n.startswith(words)))
        if reverse:
            names.reverse()
    else:
        key = "upload_time_iso_8601" if field == "time" else field
        rows = {name: facts(name) for name in names}
        known = [name for name in names if key in rows[name]]
        known.sort(key=lambda name: rows[name][key], reverse=reverse)
        known.extend(name for name in names if key not in rows[name])
        names = known
        facts = rows.__getitem__
    page = {name: facts(name) for name in names[offset : offset + limit]}
    return _representation(dumps({"total": count, "projects": page}))


@app.route("/projects.json")
@auth("list")
def projects_json():
    response.content_type = "application/json"
    backend = config.backend
    if request.query.get("names") == "1":
        revision = backend.project_revision()
        if revision is None:
            return _conditional(_project_names(backend))
        return _conditional(_cached_names(backend, revision))
    storage = getattr(backend, "backend", backend)
    if request.query.get("view") == "directory" and isinstance(
        storage, CachingFileBackend
    ):
        revision = backend.project_revision()
        names = _cached_names(backend, revision)
        if names.size > 32 * 1024:
            return _conditional(names)
    if any(key in request.query for key in ("q", "limit", "offset", "sort")):
        return _conditional(_directory_page(storage, request.query))
    if isinstance(storage, CachingFileBackend):
        return _conditional(_worker_summary(storage, os.getpid()).get(storage))
    projects = defaultdict(list)
    for pkg in _visible(backend.get_all_packages()):
        projects[pkg.pkgname_norm].append(pkg)
    result = {name: _summary_entry(projects[name]) for name in sorted(projects)}
    return _conditional(_representation(dumps({"projects": result})))


@lru_cache(maxsize=4)
def _stamped_simple_template(template_text, version, copyright_text):
    escaped_ver = html_escape(version)
    escaped_copy = html_escape(copyright_text)
    return template_text.replace(
        'data-version=""', f'data-version="{escaped_ver}"', 1
    ).replace('data-copyright=""', f'data-copyright="{escaped_copy}"', 1)


def _custom_page():
    """Select the template before looking up a cached representation."""
    if config.simple_template is None:
        return None
    response.set_header("Vary", "Accept")
    # Installers name the index media types, which browsers never do. They only
    # need the links, so spare them the styles and scripts of a custom page.
    accept = request.headers.get("Accept", "").lower()
    if "application/vnd.pypi.simple" in accept:
        return None
    return _stamped_simple_template(
        config.simple_template,
        __version__,
        getattr(config, "copyright", ""),
    )


def _conditional(page, *, public=False, forwarded=False):
    response.set_header("ETag", page.etag)
    private = not public and "list" in config.authenticate
    visibility = "private" if private else "public"
    response.set_header("Cache-Control", f"{visibility}, no-cache")
    if forwarded:
        # Vary even when no proxy headers were supplied on this request.
        vary = response.headers.get("Vary")
        fields = "X-Forwarded-Host, X-Forwarded-Prefix, X-Forwarded-Proto"
        response.set_header("Vary", f"{vary}, {fields}" if vary else fields)
    if _etag_matches(page.etag):
        response.status = 304
        return b""
    if len(page.parts) == 1:
        return page.parts[0]
    # Avoid Bottle joining the whole template, including for HEAD requests.
    response.content_length = sum(map(len, page.parts))
    return iter(page.parts)


def _etag_matches(etag):
    validators = request.headers.get("If-None-Match", "").strip()
    return validators == "*" or any(
        match[1] == etag
        for match in re.finditer(
            r'(?:^|,)\s*(?:W/)?("[^"]*")\s*(?=,|$)', validators
        )
    )


@lru_cache(maxsize=2)
def _cached_index(backend, revision, custom):
    # A content validator also works when the next request hits another worker.
    return _render_index(backend, custom)


_Page = namedtuple("_Page", "parts etag size")


def _representation(text, custom=None, project=""):
    body = text if isinstance(text, bytes) else text.encode("utf-8")
    parts = _fill_page(custom, project, body) if custom else (body,)
    # Only the dynamic bytes count against the per-project cache budget.
    return _page(parts, len(body))


def _page(parts, size=None):
    digest = hashlib.blake2b(digest_size=16)
    for part in parts:
        digest.update(part)
    if size is None:
        size = sum(map(len, parts))
    return _Page(parts, f'"{digest.hexdigest()}"', size)


@lru_cache(maxsize=1)
def _custom_template_parts(page):
    return re.split(rb"({{PROJECT}}|{{LINKS}})", page.encode("utf-8"))


def _fill_page(page, project, links):
    parts = _custom_template_parts(page).copy()
    escaped = html_escape(project).encode("utf-8")
    for i in range(1, len(parts), 2):
        parts[i] = links if parts[i] == b"{{LINKS}}" else escaped
    return parts


def _link_rows(links):
    rows = []
    for item in links:
        if len(item) == 3 and item[2] is not None:
            text, href, yanked = item
            rows.append(
                f'        <a href="{html_escape(href)}" '
                f'data-yanked="{html_escape(yanked)}">'
                f"{html_escape(text)}</a><br>\n"
            )
        else:
            text, href = item[0], item[1]
            rows.append(
                f'        <a href="{html_escape(href)}">'
                f"{html_escape(text)}</a><br>\n"
            )
    return "".join(rows)


def _render_index(backend, custom):
    links = sorted(backend.get_projects())
    if metrics is not None:
        metrics.set("project_count", len(links))
    if custom:
        return _representation(_link_rows((p, f"{p}/") for p in links), custom)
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
    return _representation(template(tmpl, links=links))


# Only fast-path ordinary package names. Keep urljoin's handling of URL
# syntax, unusual filesystem names and paths with dot components.
_plain_path = re.compile(
    r"[a-zA-Z0-9_+!-][a-zA-Z0-9_.+!-]*(?:/[a-zA-Z0-9_+!-][a-zA-Z0-9_.+!-]*)*"
)


def _digest_with_fallback(pkg):
    # A vanished winner invalidates its cached listing. Only retry exact paths,
    # never the organized-directory alias accepted by the download route.
    backend = config.backend
    attempts = 0
    while True:
        try:
            digest = pkg.digest
            if digest is None:
                digest = backend.digest(pkg)
            return pkg, digest
        except FileNotFoundError:
            attempts += 1
            if attempts >= len(config.roots):
                raise
            other = backend.find_file(pkg.relfn_unix)
            if (
                other is None
                or other.relfn_unix != pkg.relfn_unix
                or other.fn == pkg.fn
            ):
                raise
            pkg = other


def _hashed_files(packages, *, project_page=False):
    for pkg in packages:
        try:
            pkg, digest = _digest_with_fallback(pkg)
            filename = pkg.relfn_unix + ("#" + digest if digest else "")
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
        if project_page:
            yield relfn, pkg.version, filename, pkg.yanked
        else:
            yield relfn, pkg.version, filename


def _package_links(files, base, *, project_page=False):
    prefix = "../../packages/" if project_page else ""
    directory = urljoin(base, prefix or "./")
    for item in files:
        relfn, _, filename = item[0], item[1], item[2]
        label = os.path.basename(relfn) if project_page else relfn
        href = (
            directory + filename
            if _plain_path.fullmatch(relfn)
            else urljoin(base, prefix + filename)
        )
        if project_page:
            yield label, href, item[3]
        else:
            yield label, href


# Keep only the latest representation per project and URL. Never hold the
# lock while reading files, rendering templates or writing a response.
_pages = OrderedDict()
_pages_lock = threading.Lock()
_page_bytes = 0
_page_budget = 8 * 1024 * 1024


def _project_page(render, project, base, files, custom=None, *, revision=None):
    global _page_bytes
    validator = files if revision is None else revision
    key = render, project, base, custom
    with _pages_lock:
        entry = _pages.get(key)
        if entry is not None:
            _pages.move_to_end(key)
    if entry is not None and entry[0] == validator:
        if metrics is not None:
            metrics.add("page_hits")
        return _conditional(entry[1], forwarded=True)
    if metrics is not None:
        metrics.add("page_misses")
    page = _representation(render(project, base, files), custom, project)
    if page.size <= _page_budget:
        with _pages_lock:
            previous = _pages.pop(key, None)
            if previous:
                _page_bytes -= previous[1].size
            while len(_pages) >= 128 or _page_bytes + page.size > _page_budget:
                _, (_, evicted) = _pages.popitem(last=False)
                _page_bytes -= evicted.size
            _pages[key] = validator, page
            _page_bytes += page.size
    return _conditional(page, forwarded=True)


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

    custom = _custom_page()
    if custom and 'data-release-index="lazy"' in custom:
        # Do not infer browser support from Accept: text/html. Older installers
        # and generic index clients also use it and need every PEP 503 link.
        response.set_header("Vary", "Accept, Sec-Fetch-Dest")
        if request.query.get("full") == "1":
            custom = None
        elif request.headers.get("Sec-Fetch-Dest") in ("document", "iframe"):
            if (
                next(
                    iter(
                        config.backend.find_project_packages(
                            project, ordered=False
                        )
                    ),
                    None,
                )
                is not None
            ):
                return _conditional(
                    _representation(
                        '<a href="?full=1">All files</a>', custom, project
                    )
                )
            return _missing_project(project)
    packages = config.backend.find_project_packages(project, ordered=False)
    # Overwrites can change hashes without changing the directory listing.
    files = tuple(_hashed_files(_visible(packages), project_page=True))
    if not files:
        return _missing_project(project)
    render = _render_custom_project if custom else _render_project
    return _project_page(
        render, project, request_fullpath(request), files, custom
    )


def _missing_project(normalized):
    if not config.disable_fallback:
        location = f"{config.fallback_url.rstrip('/')}/{normalized}/"
        if not _redirects_to_self(location):
            response.set_header("Cache-Control", "no-store")
            return redirect(location)
    return HTTPError(404, f"Not Found ({normalized} does not exist)\n\n")


def _project_links(base, files):
    ordered = sorted(files, key=lambda x: (parse_version(x[1]), x[0]))
    return _package_links(ordered, base, project_page=True)


def _render_custom_project(project, base, files):
    return _link_rows(_project_links(base, files))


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
        % for file, href, yanked in links:
            % if yanked is None:
            <a href="{{href}}">{{file}}</a><br>
            % else:
            <a href="{{href}}" data-yanked="{{yanked}}">{{file}}</a><br>
            % end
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
    packages = iter(_visible(config.backend.get_sorted_packages()))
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
        mutable=config.overwrite,
    )
    if "download" in config.authenticate:
        result.set_header("Cache-Control", "private, no-cache")
    elif config.overwrite:
        result.set_header("Cache-Control", "public, no-cache")
    elif config.cache_control and result.status_code in (200, 206, 304):
        result.set_header(
            "Cache-Control", f"public, max-age={config.cache_control}"
        )
    if (
        metrics is not None
        and request.method == "GET"
        and result.status_code in (200, 206)
    ):
        if result.status_code == 200:
            metrics.add("downloads")
        metrics.add("download_bytes", result.content_length)
    return result


def _release_index(project):
    if normalize_pkgname_for_url(project) != project:
        raise HTTPError(404, "Unknown project")
    snapshot = config.backend.project_releases(project)
    if not snapshot.versions:
        raise HTTPError(404, "Unknown project")
    response.content_type = "application/json"
    return snapshot


def _render_releases(project, base, releases):
    # The first summary can read mtimes for many previously unopened versions.
    if gevent_patched():
        from gevent import get_hub

        return get_hub().threadpool.apply(_release_summary, (releases,))
    return _release_summary(releases)


def _release_summary(releases):
    rows = sorted(
        (
            _release_version(max(group.packages, key=_release_file_priority))
            for group in releases.values()
        ),
        key=lambda row: row.key,
        reverse=True,
    )
    versions = []
    for row in rows:
        group = releases[row.version]
        entry = {"version": row.version, "files": len(group.packages)}
        if row.release != row.version:
            entry["release"] = row.release
        if row.status in ("signature", "yanked"):
            entry["unavailable"] = True
        if row.status and row.status != "signature":
            entry["status"] = row.status
        if (updated := group.updated) is not None:
            entry["updated"] = _utc_timestamp(updated)
        versions.append(entry)
    selected = _latest_version(rows)
    latest = (
        None if selected.status in ("signature", "yanked") else selected.version
    )
    return dumps({"latest": latest, "versions": versions})


@app.route("/projects/:project/releases")
@auth("list")
def project_releases(project):
    releases = _release_index(project)
    return _project_page(
        _render_releases,
        project,
        "",
        releases.versions,
        revision=releases.revision,
    )


def _render_files(project, base, group):
    files = []
    latest = None
    complete = True
    for original in sorted(group.packages, key=lambda item: item.relfn_unix):
        try:
            pkg, digest = _digest_with_fallback(original)
            if pkg is not original:
                complete = False
        except FileNotFoundError:
            complete = False
            continue
        href = base + quote(pkg.relfn_unix, safe="/+!")
        if digest:
            href += "#" + digest
        entry = {"name": os.path.basename(pkg.relfn), "href": href}
        if pkg.yanked is not None:
            entry["yanked"] = pkg.yanked
        facts = _file_stat(pkg)
        _set_file_facts(entry, facts)
        if facts is None:
            complete = False
        elif latest is None or latest < facts[1]:
            latest = facts[1]
        files.append(entry)
    if complete and latest is not None:
        group.remember_updated(latest)
    return dumps({"files": files})


@app.route("/projects/:project/releases/files")
@app.route("/projects/:project/releases/:version/files")
@auth("list")
@batch_digests()
def release_files(project, version=""):
    backend = config.backend
    if isinstance(getattr(backend, "backend", backend), CachingFileBackend):
        group = _release_index(project).versions.get(version)
    else:
        if normalize_pkgname_for_url(project) != project:
            raise HTTPError(404, "Unknown project")
        # Do not stat every other release on an uncached file request.
        matches = backend.find_version(project, version, ordered=False)
        packages = tuple(_visible(matches))
        group = Release(packages) if packages else None
        response.content_type = "application/json"
    if not group:
        raise HTTPError(404, "Unknown release")
    base = urljoin(
        request_fullpath(request),
        ("../../../../" if version else "../../../") + "packages/",
    )
    return _project_page(
        _render_files, (project, version), base, group, revision=group.revision
    )


@app.route("/projects/:project/json")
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
        (
            pkg.version,
            pkg.relfn_unix if os.sep == "\\" else pkg.relfn,
            _file_stat(pkg),
        )
        for pkg in _visible(config.backend.find_project_packages(project))
    )
    if not packages:
        raise HTTPError(404, f"package {project} not found")
    response.content_type = "application/json"
    # Both routes resolve downloads relative to the same repository root.
    path = quote(f"{request.script_name}{project}/json")
    base = request.urlparts._replace(path=path, query="").geturl()
    return _project_page(_render_json, project, base, packages)


def _render_json(_project, req_url, packages):
    releases = defaultdict(list)
    directory = urljoin(req_url, "../packages/")
    for version, filename, facts in packages:
        url = (
            directory + filename
            if _plain_path.fullmatch(filename)
            else urljoin(req_url, "../packages/" + filename)
        )
        entry = {"url": url}
        _set_file_facts(entry, facts)
        releases[version].append(entry)

    ordered = sorted(releases, key=parse_version, reverse=True)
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
