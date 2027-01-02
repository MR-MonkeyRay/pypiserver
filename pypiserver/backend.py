import abc
import errno
import functools
import hashlib
import io
import itertools
import logging
import os
import secrets
import shutil
import stat
import time
import typing as t
from contextlib import contextmanager
from pathlib import Path

from packaging.utils import InvalidName, canonicalize_name

from ._metrics import metrics
from ._releases import ReleaseSnapshot, first_by_path, group_releases
from .cache import ENABLE_CACHING, CacheManager, PackageListing
from .core import PkgFile
from .pkg_helpers import (
    YANKED_SUFFIX,
    guess_pkgname_and_version,
    is_listed_path,
    normalize_pkgname,
)

if t.TYPE_CHECKING:
    from .config import _ConfigCommon as Configuration


log = logging.getLogger(__name__)


PathLike = t.Union[str, os.PathLike]


def _archived_path(filename: str) -> str | None:
    """Only a flat download URL can alias an organized package."""
    if "/" in filename or "\\" in filename or filename.startswith("."):
        return None
    parsed = guess_pkgname_and_version(filename)
    if parsed is None:
        return None
    try:
        project = canonicalize_name(parsed[0], validate=True)
    except InvalidName:
        return None
    return f"{project}/{filename}"


def _package_order(pkg: PkgFile) -> tuple[str, str, tuple]:
    return os.path.dirname(pkg.relfn or ""), pkg.pkgname, pkg.parsed_version


class IBackend(abc.ABC):
    @abc.abstractmethod
    def get_all_packages(self) -> t.Iterable[PkgFile]:
        pass

    def get_sorted_packages(self) -> t.Iterable[PkgFile]:
        """Order the archive listing, preserving scan order for ties."""
        return sorted(self.get_all_packages(), key=_package_order)

    @abc.abstractmethod
    def find_project_packages(
        self, project: str, *, ordered: bool = True
    ) -> t.Iterable[PkgFile]:
        pass

    @abc.abstractmethod
    def find_version(
        self, name: str, version: str, *, ordered: bool = True
    ) -> t.Iterable[PkgFile]:
        pass

    @abc.abstractmethod
    def get_projects(self) -> t.Iterable[str]:
        pass

    def project_revision(self) -> tuple[object, ...] | None:
        """None means that the project index must be rebuilt each request."""
        return None

    def project_releases(self, project: str) -> ReleaseSnapshot:
        packages = self.find_project_packages(project, ordered=False)
        return group_releases(first_by_path(packages))

    def find_file(self, filename: str) -> PkgFile | None:
        """Prefer an exact path in any root over the first archived copy."""
        archived = _archived_path(filename)
        fallback = None
        for pkg in self.get_all_packages():
            if pkg.relfn_unix == filename:
                return pkg
            if fallback is None and archived and pkg.relfn_unix == archived:
                fallback = pkg
        return fallback

    @abc.abstractmethod
    def exists(self, filename: str) -> bool:
        pass

    @abc.abstractmethod
    def digest(self, pkg: PkgFile) -> t.Optional[str]:
        pass

    @abc.abstractmethod
    def package_count(self) -> int:
        pass

    @abc.abstractmethod
    def add_package(
        self, filename: str, stream: t.BinaryIO, *, overwrite: bool = True
    ) -> None:
        pass

    @abc.abstractmethod
    def remove_package(self, pkg: PkgFile) -> None:
        pass


class Backend(IBackend, abc.ABC):
    def __init__(self, config: "Configuration"):
        self.hash_algo = config.hash_algo

    @abc.abstractmethod
    def get_all_packages(self) -> t.Iterable[PkgFile]:
        """Implement this method to return an Iterable of all packages (as
        PkgFile objects) that are available in the Backend.
        """
        pass

    @abc.abstractmethod
    def add_package(
        self, filename: str, stream: t.BinaryIO, *, overwrite: bool = True
    ) -> None:
        """Add a package to the Backend. `filename` is the package's filename
        (without any directory parts). It is just a name, there is no file by
        that name (yet). `stream` is an open file-like object that can be used
        to read the file's content. To convert the package into an actual file
        on disk, run `write_file(stream, filename, overwrite=overwrite)`.
        """
        pass

    @abc.abstractmethod
    def remove_package(self, pkg: PkgFile) -> None:
        """Remove a package from the Backend"""
        pass

    @abc.abstractmethod
    def exists(self, filename: str) -> bool:
        """Does a package by the given name exist?"""
        pass

    def digest(self, pkg: PkgFile) -> t.Optional[str]:
        if self.hash_algo is None or pkg.fn is None:
            return None
        return digest_file(pkg.fn, self.hash_algo)

    def package_count(self) -> int:
        """Return a count of all available packages. When implementing a Backend
        class, either use this method as is, or override it with a more
        performant version.
        """
        return sum(1 for _ in self.get_all_packages())

    def get_projects(self) -> t.Iterable[str]:
        """Return an iterable of all (unique) projects available in the store
        in their PEP503 normalized form. When implementing a Backend class,
        either use this method as is, or override it with a more performant
        version.
        """
        return set(package.pkgname_norm for package in self.get_all_packages())

    def find_project_packages(
        self, project: str, *, ordered: bool = True
    ) -> t.Iterable[PkgFile]:
        """Find all packages from a given project. The project may be given
        as either the normalized or canonical name. When implementing a
        Backend class, either use this method as is, or override it with a
        more performant version.
        """
        normalized = normalize_pkgname(project)
        return (
            x for x in self.get_all_packages() if normalized == x.pkgname_norm
        )

    def find_version(
        self, name: str, version: str, *, ordered: bool = True
    ) -> t.Iterable[PkgFile]:
        """Return packages matching name and version (PEP 503-normalized)."""
        return (
            pkg
            for pkg in self.find_project_packages(name, ordered=ordered)
            if pkg.version == version
        )


def project_directory(root: Path, name: str) -> Path:
    """Return the same safe project path for uploads and existing files."""
    directory = root / canonicalize_name(name, validate=True)
    try:
        mode = directory.lstat().st_mode
    except FileNotFoundError:
        return directory
    if not stat.S_ISDIR(mode) or (
        os.name == "nt" and directory.resolve() != directory
    ):
        raise NotADirectoryError(f"Not a project directory: {directory}")
    return directory


class SimpleFileBackend(Backend):
    def __init__(self, config: "Configuration"):
        super().__init__(config)
        self.roots = [Path(root).resolve() for root in config.roots]
        self._auto_subdir = getattr(config, "auto_subdir", False)
        self._trust_project_layout = (
            self._auto_subdir
            and os.name == "posix"
            and os.environ.get("PYPISERVER_TRUST_PROJECT_LAYOUT") == "1"
        )
        self._trust_dir_links = (
            not self._auto_subdir
            and os.name == "posix"
            and os.stat in os.supports_dir_fd
            and os.environ.get("PYPISERVER_TRUST_DIR_LINKS") == "1"
        )

    def get_all_packages(self) -> t.Iterable[PkgFile]:
        return itertools.chain.from_iterable(listdir(r) for r in self.roots)

    def add_package(
        self, filename: str, stream: t.BinaryIO, *, overwrite: bool = True
    ) -> None:
        root = self.roots[0]
        if self._auto_subdir:
            root = self._upload_directory(filename, overwrite)
        self._write_package(root / filename, stream, overwrite)

    def _upload_directory(self, filename: str, overwrite: bool) -> Path:
        parsed = guess_pkgname_and_version(filename)
        if parsed is None or Path(filename).name != filename:
            raise InvalidName(filename)
        root = self.roots[0]
        # Replace a pre-existing flat archive (and its signature) in place.
        if overwrite and (root / filename.removesuffix(".asc")).is_file():
            return root
        directory = project_directory(root, parsed[0])
        directory.mkdir(exist_ok=True)
        return directory

    def _write_package(
        self, path: Path, stream: t.BinaryIO, overwrite: bool
    ) -> None:
        write_file(stream, path, overwrite=overwrite, staging_dir=self.roots[0])

    def remove_package(self, pkg: PkgFile) -> None:
        if pkg.fn is not None:
            try:
                os.remove(pkg.fn)
            except FileNotFoundError:
                log.warning(
                    "Tried to remove %s, but it is already gone", pkg.fn
                )
            except OSError:
                log.exception("Unexpected error removing package: %s", pkg.fn)
                raise

    @functools.cached_property
    def _verified_layout(self) -> bool:
        # Only the operator can guarantee that future writers follow this layout.
        if all(_has_project_layout(root) for root in self.roots):
            return True
        log.warning("Nonstandard package paths; using recursive checks")
        return False

    def exists(self, filename: str) -> bool:
        archived = _archived_path(filename) if self._auto_subdir else None
        if archived:
            for root in self.roots:
                if _regular_file(root / filename):
                    return True
                path = root / archived
                if not path.parent.is_symlink() and _regular_file(path):
                    return True
            if self._trust_project_layout and self._verified_layout:
                return False
        return any(
            _contains_file(root, filename, self._trust_dir_links)
            for root in self.roots
        )


def _regular_file(path: Path) -> bool:
    try:
        return stat.S_ISREG(path.stat().st_mode)
    except OSError as exc:
        if exc.errno in (errno.ENOENT, errno.ENOTDIR, errno.ELOOP):
            return False
        raise


def _has_project_layout(root: Path) -> bool:
    prefix = len(os.path.join(root, ""))
    for entry in _listed_entries(root):
        relative = entry.path[prefix:]
        if "/" in relative and relative != _archived_path(entry.name):
            return False
    return True


def _contains_file(root: Path, filename: str, trust_links: bool) -> bool:
    if trust_links and not filename.startswith(".") and "/" not in filename:
        try:
            fd = os.open(root, os.O_RDONLY | os.O_DIRECTORY)
        except (FileNotFoundError, NotADirectoryError):
            return False
        try:
            # On filesystems with Unix link counts each subdirectory adds
            # one link to its parent. Unknown counts (e.g. 1) require a scan.
            if os.fstat(fd).st_nlink == 2:
                try:
                    return stat.S_ISREG(os.stat(filename, dir_fd=fd).st_mode)
                except OSError as exc:
                    if exc.errno in (errno.ENOENT, errno.ENOTDIR, errno.ELOOP):
                        return False
                    raise
        finally:
            os.close(fd)
    return next(_listed_entries(root, filename), None) is not None


class CachingFileBackend(SimpleFileBackend):
    def __init__(
        self,
        config: "Configuration",
        cache_manager: t.Optional[CacheManager] = None,
    ):
        super().__init__(config)

        self.cache_manager = cache_manager or CacheManager()
        self._preloaded: dict[Path, tuple[PackageListing, bytearray]] = {}
        self._sorted: tuple[tuple[object, ...], list[PkgFile]] | None = None
        self._digester = self._current_digest

    def _current_digest(self, pkg: PkgFile) -> str | None:
        # Bind once before fork, but resolve the backend's live callback.
        return self.digest(pkg)

    def preload_metadata(self) -> None:
        # Do not start watchdog or open digest storage before the fork.
        for root in dict.fromkeys(self.roots):
            listing = _scan_listing(root)
            _ = listing.files, listing.projects  # Materialize before fork.
            # Iterating shared Python keys in each worker dirties their pages
            # through reference counts. Compare one packed sequence instead.
            names = bytearray()
            for pkg in listing:
                pkg.digester = self._digester
                if pkg.yanked is not None:
                    listing.incremental = False
                if listing.incremental and pkg.relfn is not None:
                    names.extend(os.fsencode(pkg.relfn))
                    names.append(0)
            self._preloaded[root] = listing, names

    def _write_package(
        self, path: Path, stream: t.BinaryIO, overwrite: bool
    ) -> None:
        super()._write_package(path, stream, overwrite)
        self.cache_manager.invalidate_file(path, roots=self.roots)

    def remove_package(self, pkg: PkgFile) -> None:
        super().remove_package(pkg)
        if pkg.fn is not None:
            self.cache_manager.invalidate_file(pkg.fn, roots=self.roots)

    def _initial_listing(self, root: Path) -> PackageListing:
        # An unchanged root can reuse the same indexes on watch renewal.
        preloaded = self._preloaded.get(root)
        if preloaded is None:
            return _scan_listing(root)
        cached, names = preloaded
        if not cached.incremental:
            self._preloaded.pop(root, None)
            return _scan_listing(root, cached.files)

        if metrics is not None:
            start = time.monotonic()
        live = PackageListing()
        entries = _listed_entries(root, listing=live)
        offset = 0
        prefix = len(os.path.join(root, ""))
        for entry in entries:
            name = entry.path[prefix:]
            record = os.fsencode(name) + b"\0"
            if names.startswith(record, offset):
                offset += len(record)
                continue
            if (
                name in cached.files
                or entry.name.endswith(YANKED_SUFFIX)
                or guess_pkgname_and_version(entry.name)
            ):
                entries.close()  # Release scandir before the fallback scan.
                break
        else:
            if (
                offset == len(names)
                and live.incremental
                and live.flat == cached.flat
            ):
                if metrics is not None:
                    metrics.add("index_preload_hits")
                    metrics.add(
                        "index_preload_seconds", time.monotonic() - start
                    )
                return cached

        # The directory changed since the fork. Reuse only exact path matches.
        self._preloaded.pop(root, None)
        return _scan_listing(root, cached.files)

    def summary_listings(
        self, changes: list[set[str] | None]
    ) -> tuple[PackageListing, ...]:
        """Collect each root's snapshot and changes under the same lock."""
        return tuple(self._listings(ordered=False, summary=changes))

    def _listings(
        self,
        *,
        ordered: bool = True,
        summary: list[set[str] | None] | None = None,
    ) -> t.Iterator[PackageListing]:
        return (
            self.cache_manager.listdir(
                r,
                self._initial_listing,
                _refresh_listing,
                order=_order_listing if ordered else None,
                summary=summary,
            )
            for r in self.roots
        )

    def get_all_packages(self) -> t.Iterable[PkgFile]:
        return itertools.chain.from_iterable(self._listings())

    def project_releases(self, project: str) -> ReleaseSnapshot:
        normalized = normalize_pkgname(project)
        listings = tuple(self._listings(ordered=False))
        buckets = tuple(item.projects.get(normalized, ()) for item in listings)
        scans = tuple(item.scan_revision for item in listings)
        return self.cache_manager.releases.snapshot(normalized, buckets, scans)

    def get_sorted_packages(self) -> t.Iterable[PkgFile]:
        # A new release can change the files without changing project_revision.
        listings = tuple(self._listings())
        keys = tuple(listing.file_revision for listing in listings)
        cached = self._sorted
        if cached is None or cached[0] != keys:
            packages = itertools.chain.from_iterable(listings)
            cached = keys, sorted(packages, key=_package_order)
            self._sorted = cached
        return iter(cached[1])

    def package_count(self) -> int:
        return sum(len(listing) for listing in self._listings(ordered=False))

    def project_revision(self) -> tuple[object, ...]:
        return tuple(
            listing.revision for listing in self._listings(ordered=False)
        )

    def get_projects(self) -> t.Iterable[str]:
        return {
            name
            for listing in self._listings(ordered=False)
            for name in listing.projects
        }

    def find_project_packages(
        self, project: str, *, ordered: bool = True
    ) -> t.Iterable[PkgFile]:
        normalized = normalize_pkgname(project)
        return itertools.chain.from_iterable(
            listing.projects.get(normalized, ())
            for listing in self._listings(ordered=ordered)
        )

    def find_file(self, filename: str) -> PkgFile | None:
        fallback = None
        for listing in self._listings(ordered=False):
            if (pkg := listing.files.get(filename)) is not None:
                return pkg
            if fallback is None and not listing.flat:
                if archived := _archived_path(filename):
                    fallback = listing.files.get(archived)
        return fallback

    def digest(self, pkg: PkgFile) -> t.Optional[str]:
        if self.hash_algo is None or (path := pkg.fn) is None:
            return None
        try:
            return self.cache_manager.digest_file(
                path, self.hash_algo, digest_file
            )
        except FileNotFoundError:
            self.cache_manager.invalidate_file(path)
            raise


class _StagedUpload(io.BufferedRandom):
    """Only files created by the server may be published without copying."""

    path: Path


@contextmanager
def staged_upload(root: Path) -> t.Iterator[_StagedUpload]:
    path = root / f".upload-{secrets.token_hex(16)}"

    def private_open(name: str, flags: int) -> int:
        return os.open(name, flags, 0o600)

    raw = io.FileIO(path, "x+", opener=private_open)
    try:
        with raw, _StagedUpload(raw) as stream:
            stream.path = path
            yield stream
    finally:
        try:
            path.unlink(missing_ok=True)
        except OSError as exc:
            log.warning("Cannot clean up staged upload %s: %s", path, exc)


def write_file(
    fh: t.BinaryIO,
    destination: PathLike,
    *,
    overwrite: bool = True,
    staging_dir: Path | None = None,
) -> None:
    """Publish a complete archive without exposing partial writes."""
    path = Path(destination)
    if staging_dir is None:
        staging_dir = path.parent
    previous = None
    if overwrite:
        try:
            previous = path.lstat()
        except FileNotFoundError:
            pass
        else:
            if not stat.S_ISREG(previous.st_mode) or not os.access(
                path, os.W_OK
            ):
                raise PermissionError(f"Cannot replace {path}")
    if (
        isinstance(fh, _StagedUpload)
        and fh.path.parent == staging_dir
        and fh.tell() == 0
    ):
        _publish(fh, path, previous, overwrite)
        return
    offset = fh.tell()
    with staged_upload(staging_dir) as dest:
        try:
            shutil.copyfileobj(fh, dest, length=2**20)
        finally:
            fh.seek(offset)
        _publish(dest, path, previous, overwrite)


def _publish(
    stream: _StagedUpload,
    path: Path,
    previous: os.stat_result | None,
    overwrite: bool,
) -> None:
    stream.flush()
    if os.name == "posix":
        fd = stream.fileno()
        if previous is not None:
            current = os.fstat(fd)
            if (current.st_uid, current.st_gid) != (
                previous.st_uid,
                previous.st_gid,
            ):
                os.fchown(fd, previous.st_uid, previous.st_gid)
            mode = previous.st_mode
        else:
            # Ask the filesystem for the creation mode without changing the
            # process-wide umask or exposing unvalidated upload bytes.
            probe = stream.path.with_suffix(".mode")
            with probe.open("xb") as empty:
                os.unlink(probe)
                mode = os.fstat(empty.fileno()).st_mode
        os.fchmod(fd, mode & 0o777)
    stream.close()
    publish_file(stream.path, path, overwrite=overwrite)


def publish_file(source: Path, path: Path, *, overwrite: bool) -> None:
    """Publish without clobbering; POSIX links leave the source in place."""
    if os.name == "nt":
        # Windows rename refuses an existing target.
        (os.replace if overwrite else os.rename)(source, path)
        return
    # Unlike POSIX rename, link never replaces another publisher.
    publish = os.replace if overwrite else os.link
    if path.parent == source.parent:
        publish(source, path)
        return
    # Pin the project directory so it cannot be swapped for a symlink.
    fd = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        publish(source, path.name, dst_dir_fd=fd)
    finally:
        os.close(fd)


def listdir(root: Path) -> t.Iterator[PkgFile]:
    root = root.resolve()
    yield from valid_packages(root, _listed_entries(root))


def _scan_listing(
    root: Path, preloaded: t.Mapping[str, PkgFile] | None = None
) -> PackageListing:
    if metrics is not None:
        start = time.monotonic()
    listing = PackageListing()
    entries = _listed_entries(root, listing=listing)
    packages = valid_packages(root, entries, preloaded)
    if preloaded is not None:
        # Reused packages already share strings from the master's scan.
        listing.packages.extend(packages)
    else:
        pool: dict[str, str] = {}
        for pkg in packages:
            # Bound temporary storage even when every name is unique.
            if len(pool) >= 65536:
                pool.clear()
            pkg.pkgname = pool.setdefault(pkg.pkgname, pkg.pkgname)
            norm = pkg.pkgname_norm
            pkg.pkgname_norm = pool.setdefault(norm, norm)
            pkg.version = pool.setdefault(pkg.version, pkg.version)
            listing.packages.append(pkg)
    if metrics is not None:
        metrics.add("index_rebuilds")
        metrics.add("index_build_seconds", time.monotonic() - start)
    return listing


def _refresh_listing(
    root: Path, listing: PackageListing, changed: set[str]
) -> PackageListing:
    added: dict[str, PkgFile] = {}
    removed = set()
    candidates = {name.removesuffix(YANKED_SUFFIX) for name in changed}
    for filename in candidates:
        path = Path(filename)
        relative = path.relative_to(root)
        if not is_listed_path(relative):
            continue
        if "\\" in relative.as_posix() or path.is_symlink():
            return _scan_listing(root)
        existing = listing.files.get(relative.as_posix())
        if path.is_file():
            if any((root / p).is_symlink() for p in relative.parents):
                continue
            marker = Path(f"{filename}{YANKED_SUFFIX}")
            if marker.is_symlink():
                return _scan_listing(root)
            entries = [path, marker] if marker.is_file() else [path]
            if existing is not None:
                if f"{filename}{YANKED_SUFFIX}" not in changed:
                    continue
                reason = read_yank_reason(marker) if len(entries) == 2 else None
                if existing.yanked == reason:
                    continue
                removed.add(filename)
            for pkg in valid_packages(root, entries):
                added[filename] = pkg
        elif existing is not None:
            removed.add(filename)
    if not added and not removed:
        return listing
    # Readers may still be iterating the previous snapshot.
    changes: dict[str, PkgFile | None] = {}
    affected = set()
    prefix = len(os.path.join(root, ""))
    for filename in removed:
        name = filename[prefix:]
        affected.add(listing.files[name].pkgname_norm)
        changes[name] = None
    for filename, pkg in added.items():
        changes[filename[prefix:]] = pkg
        affected.add(pkg.pkgname_norm)
    files = listing.files.updated(changes, edits=len(changes))

    result = PackageListing()
    result.needs_order = True
    result.scan_revision = listing.scan_revision
    result.files = files
    result.flat = listing.flat and not any(
        "/" in p.relfn_unix for p in added.values()
    )
    if not result.flat:
        # Share just the last ordered array, never a chain of snapshots.
        result.dirty_dirs = None
        if listing.dirty_dirs is not None and files.base is listing.files.base:
            parents = listing.dirty_dirs.union(map(os.path.dirname, added))
            if len(parents) <= 1024:
                result.packages = listing.packages
                result.dirty_dirs = parents
    if "projects" in vars(listing):
        buckets = {
            name: [
                p for p in listing.projects.get(name, ()) if p.fn not in removed
            ]
            for name in affected
        }
        for pkg in added.values():
            buckets[pkg.pkgname_norm].append(pkg)
        result.projects = listing.projects.updated(
            {name: bucket or None for name, bucket in buckets.items()},
            edits=len(changes),
        )
        if all(
            (name in listing.projects) == bool(bucket)
            for name, bucket in buckets.items()
        ):
            result.revision = listing.revision
    return result


def _order_nested(root: Path, listing: PackageListing) -> PackageListing:
    # Re-enumerate only directories with additions in traversal order.
    files = listing.files
    parents = listing.dirty_dirs
    if parents is None:
        return _rescan_order(root, listing)
    result = PackageListing()
    result.flat = False
    result.files = files
    pending = set(parents)
    prefix = len(os.path.join(root, ""))

    def append_directory(parent: str) -> None:
        pending.remove(parent)
        base = os.path.join(parent, "")[prefix:]
        names = os.listdir(parent)
        keys = (base + name for name in names) if base else names
        result.packages.extend(filter(None, map(files.get, keys)))

    try:
        if str(root) in pending:
            append_directory(str(root))
        for pkg in listing.packages:
            parent = os.path.dirname(pkg.fn)
            if parent in pending:
                append_directory(parent)
            if parent not in parents and pkg.relfn_unix in files:
                result.packages.append(pkg)
    except OSError:
        return _rescan_order(root, listing)
    if pending or len(result) != len(files):
        return _rescan_order(root, listing)
    result.revision = listing.revision
    result.scan_revision = listing.scan_revision
    _restore_project_index(listing, result)
    return result


def _rescan_order(root: Path, listing: PackageListing) -> PackageListing:
    ordered = _scan_listing(root, listing.files)
    _restore_project_index(listing, ordered)
    return ordered


def _restore_project_index(old: PackageListing, new: PackageListing) -> None:
    # Rebuild previously used buckets in scan order, not insertion order.
    # The simple index itself only depends on project names.
    if "projects" in vars(old) and old.projects.keys() == new.projects.keys():
        new.revision = old.revision


def _order_listing(root: Path, listing: PackageListing) -> PackageListing:
    if not listing.flat:
        return _order_nested(root, listing)
    # Only ordered consumers (RPC, JSON and full listings) need a fresh
    # directory enumeration. Keep the previous snapshot intact for readers.
    try:
        files = listing.files
        ordered = PackageListing(filter(None, map(files.get, os.listdir(root))))
    except OSError:
        return _scan_listing(root)
    if len(ordered) != len(files):
        return _scan_listing(root)
    ordered.files = files
    ordered.revision = listing.revision
    ordered.scan_revision = listing.scan_revision
    _restore_project_index(listing, ordered)
    return ordered


def _listed_entries(
    root: Path,
    filename: str | None = None,
    *,
    listing: PackageListing | None = None,
) -> t.Generator[os.DirEntry[str], None, None]:
    if metrics is not None and filename is None:
        start_time = time.monotonic()
    # Preserve os.walk's files-first ordering without statting every file.
    start = str(root)
    pending = [start]
    while pending:
        directory = pending.pop()
        if directory != start and os.path.islink(directory):
            continue
        directories = []
        try:
            scan = os.scandir(directory)
        except OSError as exc:
            # Never cache a partial listing after an I/O or permission error.
            if exc.errno not in (errno.ENOENT, errno.ENOTDIR, errno.ELOOP):
                raise
            continue
        with scan:
            for entry in scan:
                if entry.name.startswith("."):
                    continue
                try:
                    # Target changes can affect even dangling file symlinks.
                    # Literal backslashes may alias a different download path.
                    if listing is not None and (
                        entry.is_symlink() or "\\" in entry.name
                    ):
                        listing.incremental = False
                    if entry.is_dir(follow_symlinks=False):
                        if listing is not None:
                            listing.flat = False
                        directories.append(entry.path)
                    elif filename is None or entry.name == filename:
                        if entry.is_file():
                            yield entry
                except OSError as exc:
                    # Ignore vanished files and symlink loops, not I/O errors.
                    if exc.errno not in (
                        errno.ENOENT,
                        errno.ENOTDIR,
                        errno.ELOOP,
                    ):
                        raise
        pending.extend(reversed(directories))
    if metrics is not None and filename is None:
        metrics.add("index_scans")
        metrics.add("index_scan_seconds", time.monotonic() - start_time)


def all_listed_files(root: Path) -> t.Iterator[Path]:
    for entry in _listed_entries(root):
        yield Path(entry.path)


def valid_packages(
    root: Path,
    files: t.Iterable[Path | os.DirEntry[str]],
    preloaded: t.Mapping[str, PkgFile] | None = None,
) -> t.Iterator[PkgFile]:
    root_name = str(root)
    prefix = len(os.path.join(root_name, ""))
    all_files = list(files)
    yank_markers = {
        os.fspath(f)[: -len(YANKED_SUFFIX)]: Path(os.fspath(f))
        for f in all_files
        if f.name.endswith(YANKED_SUFFIX)
    }
    for file in all_files:
        if file.name.endswith(YANKED_SUFFIX):
            continue
        # Directory membership comes from the worker's live scan. Only the
        # name-derived metadata can be reused, even after a replacement.
        fn = os.fspath(file)
        relfn = fn[prefix:]
        marker = yank_markers.get(fn)
        yanked = read_yank_reason(marker) if marker is not None else None
        if preloaded:
            pkg = preloaded.get(relfn.replace("\\", "/"))
            if pkg is not None and pkg.fn == fn and pkg.yanked == yanked:
                yield pkg
                continue
        res = guess_pkgname_and_version(file.name)
        if res is not None:
            pkgname, version = res
            yield PkgFile(
                pkgname=pkgname,
                version=version,
                fn=fn,
                root=root_name,
                relfn=relfn,
                yanked=yanked,
            )


def read_yank_reason(marker: Path) -> str:
    """Return the PEP 592 yank reason stored in a marker file (may be empty)."""
    try:
        return marker.read_text(encoding="utf-8", errors="replace").strip()
    except OSError:
        log.warning("Could not read yank marker %s", marker, exc_info=True)
        return ""


def digest_file(file_path: PathLike, hash_algo: str) -> str:
    """
    Reads and digests a file according to specified hashing-algorith.

    :param file_path: path to a file on disk
    :param hash_algo: any algo contained in :mod:`hashlib`
    :return: <hash_algo>=<hex_digest>

    From http://stackoverflow.com/a/21565932/548792
    """
    blocksize = 2**16
    digester = hashlib.new(hash_algo)
    with open(file_path, "rb") as f:
        for block in iter(lambda: f.read(blocksize), b""):
            digester.update(block)
    return f"{hash_algo}={digester.hexdigest()}"


def get_file_backend(config: "Configuration") -> Backend:
    if ENABLE_CACHING:
        return CachingFileBackend(config)
    return SimpleFileBackend(config)


PkgFunc = t.TypeVar("PkgFunc", bound=t.Callable[..., t.Iterable[PkgFile]])


def with_digester(func: PkgFunc) -> PkgFunc:
    @functools.wraps(func)
    def add_digester_method(
        self: "BackendProxy", *args: t.Any, **kwargs: t.Any
    ) -> t.Iterable[PkgFile]:
        packages = func(self, *args, **kwargs)
        digester = self._digester
        for package in packages:
            if package.digester is not digester:
                package.digester = digester
            yield package

    return t.cast(PkgFunc, add_digester_method)


class BackendProxy(IBackend):
    def __init__(self, wraps: Backend):
        self.backend = wraps
        self._digester = (
            wraps._digester
            if isinstance(wraps, CachingFileBackend)
            else self.digest
        )

    @with_digester
    def get_all_packages(self) -> t.Iterable[PkgFile]:
        return self.backend.get_all_packages()

    @with_digester
    def get_sorted_packages(self) -> t.Iterable[PkgFile]:
        return self.backend.get_sorted_packages()

    @with_digester
    def find_project_packages(
        self, project: str, *, ordered: bool = True
    ) -> t.Iterable[PkgFile]:
        return self.backend.find_project_packages(project, ordered=ordered)

    def find_version(
        self, name: str, version: str, *, ordered: bool = True
    ) -> t.Iterable[PkgFile]:
        return self.backend.find_version(name, version, ordered=ordered)

    def get_projects(self) -> t.Iterable[str]:
        return self.backend.get_projects()

    def project_revision(self) -> tuple[object, ...] | None:
        return self.backend.project_revision()

    def find_file(self, filename: str) -> PkgFile | None:
        return self.backend.find_file(filename)

    def exists(self, filename: str) -> bool:
        assert "/" not in filename
        return self.backend.exists(filename)

    def package_count(self) -> int:
        return self.backend.package_count()

    def add_package(
        self, filename: str, fh: t.BinaryIO, *, overwrite: bool = True
    ) -> None:
        assert "/" not in filename
        return self.backend.add_package(filename, fh, overwrite=overwrite)

    def remove_package(self, pkg: PkgFile) -> None:
        return self.backend.remove_package(pkg)

    def project_releases(self, project: str) -> ReleaseSnapshot:
        return self.backend.project_releases(project)

    def digest(self, pkg: PkgFile) -> t.Optional[str]:
        return self.backend.digest(pkg)
