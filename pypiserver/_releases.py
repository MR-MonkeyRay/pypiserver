"""Per-project release metadata; only requested versions need digests."""

import os
import threading
from collections import OrderedDict, defaultdict
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from itertools import chain
from types import MappingProxyType

from ._digests import gevent_patched
from .core import PkgFile


@dataclass(slots=True, eq=False)
class Release:
    packages: tuple[PkgFile, ...]
    revision: object = field(default_factory=object)
    _updated: float | None = None

    @property
    def updated(self) -> float | None:
        if self._updated is None:
            self._updated = _updated(self.packages)
        return self._updated

    def remember_updated(self, latest: float) -> None:
        # File detail already read every mtime for this revision.
        if self._updated is None:
            self._updated = latest


@dataclass(frozen=True, slots=True, eq=False)
class ReleaseSnapshot:
    versions: Mapping[str, Release]
    revision: object = field(default_factory=object)


def _updated(packages):
    latest = None
    for package in packages:
        try:
            mtime = os.stat(package.fn).st_mtime
        except OSError:
            continue
        if latest is None or mtime > latest:
            latest = mtime
    return latest


def first_by_path(packages: Iterable[PkgFile]) -> Iterable[PkgFile]:
    """Only the first exact match for a download path is reachable."""
    seen = set()
    for pkg in packages:
        if pkg.relfn_unix not in seen:
            seen.add(pkg.relfn_unix)
            yield pkg


def group_releases(
    packages: Iterable[PkgFile],
    previous: ReleaseSnapshot | None = None,
    dirty: set[str] | None = None,
) -> ReleaseSnapshot:
    grouped = defaultdict(list)
    for pkg in packages:
        grouped[pkg.version].append(pkg)
    versions = {}
    for version, items in grouped.items():
        files = tuple(items)
        old = previous.versions.get(version) if previous else None
        if (
            old is not None
            and old.packages == files
            and not (dirty and version in dirty)
        ):
            versions[version] = old
        else:
            versions[version] = Release(files)
    return ReleaseSnapshot(MappingProxyType(versions))


class ReleaseCache:
    """Key hot reads by each root's immutable project bucket, not its files."""

    def __init__(self) -> None:
        self._entries: OrderedDict[
            str,
            tuple[
                tuple[Sequence[PkgFile], ...],
                tuple[object, ...],
                ReleaseSnapshot,
                set[str],
            ],
        ] = OrderedDict()
        self._lock = threading.Lock()
        self._epoch = 0

    def invalidate_files(self, root, listing, changed):
        prefix = len(os.path.join(root, ""))
        with self._lock:
            self._epoch += 1
            if not self._entries:
                return
            for path in changed:
                pkg = listing.files.get(path[prefix:])
                if pkg is not None and (
                    entry := self._entries.get(pkg.pkgname_norm)
                ):
                    entry[3].add(pkg.version)

    def snapshot(self, project, buckets, scans) -> ReleaseSnapshot:
        with self._lock:
            old = self._entries.get(project)
            previous = old[2] if old and old[1] == scans else None
            if (
                previous
                and not old[3]
                and all(a is b for a, b in zip(old[0], buckets, strict=True))
            ):
                self._entries.move_to_end(project)
                return previous
            epoch = self._epoch
            dirty = old[3].copy() if previous else None

        # Do not block other projects on cold filesystem reads.
        packages = chain.from_iterable(buckets)
        args = (
            first_by_path(packages) if len(buckets) > 1 else packages,
            previous,
            dirty,
        )
        if gevent_patched():
            from gevent import get_hub

            result = get_hub().threadpool.apply(group_releases, args)
        else:
            result = group_releases(*args)
        with self._lock:
            current = self._entries.get(project)
            if current is old and epoch == self._epoch:
                self._entries[project] = buckets, scans, result, set()
                self._entries.move_to_end(project)
                if len(self._entries) > 128:
                    self._entries.popitem(last=False)
        return result
