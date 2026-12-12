"""Entry points: `saha-server` (student, :8000) and `saha-teacher` (teacher, :8001)."""

import argparse
from datetime import UTC, datetime
from pathlib import Path

import uvicorn

from saha_server.backup import backup_database, prune_old_audio, restore_database
from saha_server.config import Settings
from saha_server.db import Database
from saha_server.lan import lan_address
from saha_server.repository import Repository


def run() -> None:
    """Student server: open on the school network."""
    parser = argparse.ArgumentParser(description="Run the SAHA student server.")
    parser.add_argument("--reload", action="store_true", help="restart on code changes (dev)")
    args = parser.parse_args()
    settings = Settings()
    host = settings.lan_host or lan_address()
    print(f"\n  SAHA student server on {settings.host}:{settings.port}")  # noqa: T201
    print(f"  Students open: http://{host}:{settings.port}\n")  # noqa: T201
    uvicorn.run(
        "saha_server.app:create_student_app",
        factory=True,
        host=settings.host,
        port=settings.port,
        reload=args.reload,
    )


def run_teacher() -> None:
    """Teacher CLI: serve, reset-pin, backup, restore, and retention prune."""
    parser = argparse.ArgumentParser(description="Run or maintain the SAHA teacher server.")
    parser.add_argument(
        "command",
        nargs="?",
        choices=["serve", "reset-pin", "backup", "restore", "prune", "check-db"],
        default="serve",
    )
    parser.add_argument("target", nargs="?", help="Input archive path for `restore`.")
    parser.add_argument("--output", help="Destination backup file path for `backup`.")
    parser.add_argument("--days", type=int, default=7, help="Retention age in days for `prune`.")
    parser.add_argument("--reload", action="store_true", help="restart on code changes (dev)")
    args = parser.parse_args()
    settings = Settings()
    if args.command == "reset-pin":
        db = Database(settings.database_path)
        db.initialize()
        Repository(db).reset_pin()
        print("Teacher PIN cleared and everyone logged out.")  # noqa: T201
        print("Open the teacher console to set a new PIN.")  # noqa: T201
        return
    if args.command == "check-db":
        # Read-only: never migrates, so it can run against a live deployment.
        drift = Database(settings.database_path).audit()
        for issue in drift:
            print(f"DRIFT: {issue}")  # noqa: T201
        print("Schema clean." if not drift else f"{len(drift)} schema issue(s).")  # noqa: T201
        raise SystemExit(1 if drift else 0)
    if args.command == "backup":
        stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ")
        dest = (
            Path(args.output)
            if args.output
            else settings.data_dir / "backups" / f"saha_{stamp}.sqlite3"
        )
        res = backup_database(settings.database_path, dest)
        print(  # noqa: T201
            f"Backup created at {res.path}"
            f" ({res.size_bytes} bytes, v{res.schema_version}, integrity={res.integrity})."
        )
        return
    if args.command == "restore":
        if not args.target:
            parser.error("restore requires a backup file path")
        res = restore_database(Path(args.target), settings.database_path)
        print(  # noqa: T201
            f"Restored {res.path}"
            f" ({res.size_bytes} bytes, v{res.schema_version}, integrity={res.integrity})."
        )
        return
    if args.command == "prune":
        db = Database(settings.database_path)
        db.initialize()
        repo = Repository(db)
        logins = repo.prune_expired_logins()
        stale_sessions = repo.end_stale_live_sessions(max_age_hours=24)
        audio_removed = prune_old_audio(settings.audio_dir, older_than_days=args.days)
        print(  # noqa: T201
            f"Pruned {logins} expired login(s), ended {stale_sessions} stale class(es), "
            f"removed {audio_removed} retained audio file(s)."
        )
        return
    host = settings.lan_host or lan_address()
    print(f"\n  SAHA teacher server on {settings.host}:{settings.teacher_port}")  # noqa: T201
    print(f"  Teacher console: http://{host}:{settings.teacher_port}\n")  # noqa: T201
    uvicorn.run(
        "saha_server.app:create_teacher_app",
        factory=True,
        host=settings.host,
        port=settings.teacher_port,
        reload=args.reload,
    )
