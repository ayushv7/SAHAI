"""SQLite online backup, verified atomic restore, and retention maintenance."""

from __future__ import annotations

import os
import sqlite3
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path


@dataclass(frozen=True)
class BackupResult:
    path: Path
    size_bytes: int
    integrity: str
    schema_version: int


def _verify_sqlite(path: Path) -> tuple[str, int]:
    conn = sqlite3.connect(path)
    try:
        (integrity,) = conn.execute("PRAGMA integrity_check").fetchone()
        (version,) = conn.execute("PRAGMA user_version").fetchone()
        return str(integrity), int(version)
    finally:
        conn.close()


def backup_database(source: Path, destination: Path) -> BackupResult:
    """Create a consistent SQLite backup using sqlite3 online backup + integrity verification."""
    if not source.is_file():
        raise FileNotFoundError(f"Source database does not exist: {source}")
    destination.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = destination.with_name(f".{destination.name}.tmp-{os.getpid()}")
    if tmp_path.exists():
        tmp_path.unlink()

    src_conn = sqlite3.connect(source, timeout=10.0)
    dst_conn = sqlite3.connect(tmp_path)
    try:
        src_conn.backup(dst_conn)
    finally:
        dst_conn.close()
        src_conn.close()

    try:
        integrity, version = _verify_sqlite(tmp_path)
        if integrity.lower() != "ok":
            raise sqlite3.DatabaseError(f"Backup failed integrity check: {integrity}")
        tmp_path.replace(destination)
    except BaseException:
        if tmp_path.exists():
            tmp_path.unlink()
        raise

    return BackupResult(
        path=destination,
        size_bytes=destination.stat().st_size,
        integrity=integrity,
        schema_version=version,
    )


def restore_database(backup_path: Path, target: Path) -> BackupResult:
    """Verify a backup, preserve current database safely, and atomically restore it."""
    if not backup_path.is_file():
        raise FileNotFoundError(f"Backup file does not exist: {backup_path}")
    integrity, version = _verify_sqlite(backup_path)
    if integrity.lower() != "ok":
        raise sqlite3.DatabaseError(f"Refusing to restore corrupt backup ({integrity}).")

    if target.is_file():
        stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ")
        safety_path = target.with_name(f"{target.stem}_pre_restore_{stamp}.sqlite3")
        backup_database(target, safety_path)

    target.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = target.with_name(f".{target.name}.restore-{os.getpid()}")
    if tmp_path.exists():
        tmp_path.unlink()

    src_conn = sqlite3.connect(backup_path, timeout=10.0)
    dst_conn = sqlite3.connect(tmp_path)
    try:
        src_conn.backup(dst_conn)
    finally:
        dst_conn.close()
        src_conn.close()

    for suffix in ("-wal", "-shm"):
        sidecar = Path(f"{target}{suffix}")
        if sidecar.exists():
            sidecar.unlink()

    tmp_path.replace(target)
    return BackupResult(
        path=target,
        size_bytes=target.stat().st_size,
        integrity=integrity,
        schema_version=version,
    )


def prune_old_audio(audio_dir: Path, *, older_than_days: int = 7) -> int:
    """Delete optionally retained session audio chunks older than `older_than_days`."""
    if not audio_dir.is_dir():
        return 0
    cutoff = datetime.now(UTC) - timedelta(days=max(0, older_than_days))
    removed = 0
    for path in audio_dir.rglob("*"):
        if not path.is_file():
            continue
        mtime = datetime.fromtimestamp(path.stat().st_mtime, tz=UTC)
        if mtime <= cutoff:
            path.unlink(missing_ok=True)
            removed += 1
    for folder in sorted(audio_dir.glob("session-*"), reverse=True):
        if folder.is_dir() and not any(folder.iterdir()):
            folder.rmdir()
    return removed
