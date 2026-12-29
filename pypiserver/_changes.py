"""Local change notifications for workers sharing a private cache directory."""

import logging
import os
import sys
from hashlib import blake2s
from pathlib import Path

if sys.platform.startswith("linux"):
    import fcntl

log = logging.getLogger(__name__)
_LIMIT = 1024 * 1024


class Changes:
    """One nonblocking watch lease and independent read cursors per root."""

    def __init__(self, directory: Path, root: str):
        directory.mkdir(mode=0o700, parents=True, exist_ok=True)
        name = blake2s(os.fsencode(root), digest_size=16).hexdigest()
        self.prefix = os.path.join(root, "")
        self.file = (directory / f"watch-{name}").open("a+b", buffering=0)
        self.fd = self.file.fileno()
        self.owner = False

    def claim(self) -> bool:
        if not self.owner:
            try:
                fcntl.flock(self.fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                return False
            self.owner = True
        return True

    def release(self) -> None:
        if self.owner:
            fcntl.flock(self.fd, fcntl.LOCK_UN)
            self.owner = False

    def publish(self, path: str = "") -> None:
        # A single O_APPEND write per event. Any writer can be first after
        # truncation, so every record can serve as a fresh generation header.
        try:
            if os.fstat(self.fd).st_size >= _LIMIT:
                os.ftruncate(self.fd, 0)
            data = os.urandom(8).hex().encode() + os.fsencode(path) + b"\0"
            if os.write(self.fd, data) != len(data):
                raise OSError("short notification write")
        except OSError as exc:
            log.warning("Cannot publish package change: %s", exc)
            # A lost write must invalidate readers even on a full disk.
            try:
                os.ftruncate(self.fd, 0)
            except OSError as reset_error:
                log.warning(
                    "Cannot reset package notifications: %s", reset_error
                )

    def read(self, cursor: tuple[bytes, int], paths: set[str]):
        """Update one snapshot's changes. A lost cursor needs a fresh scan."""
        generation = os.pread(self.fd, 16, 0)
        size = os.fstat(self.fd).st_size
        current = generation, size
        if current == cursor:
            return cursor, True
        previous, offset = cursor
        if generation != previous or size < offset or size - offset > _LIMIT:
            return current, False
        data = os.pread(self.fd, size - offset, offset)
        if not data.endswith(b"\0") or generation != os.pread(self.fd, 16, 0):
            return current, False
        for record in data[:-1].split(b"\0"):
            path = os.fsdecode(record[16:])
            if (
                not path.startswith(self.prefix)
                or path != os.path.normpath(path)
                or len(paths) >= 1024
            ):
                return current, False
            paths.add(path)
        return current, True
