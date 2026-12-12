"""Classroom fan-out load test (Spec2 §9.4): N student WebSockets, injected lines, latency.

Usage: uv run python scripts/load_classroom.py [--clients 10,30,60] [--lines 20]
Starts its own student server on a free port with a temporary database (your real data is never
touched), writes lines the way the teacher server does (SQLite), and measures how long each line
takes to reach every client. Writes docs/benchmarks/classroom-load-<date>.md.
"""

import argparse
import asyncio
import json
import socket
import statistics
import tempfile
import time
from datetime import UTC, datetime
from pathlib import Path

import uvicorn
import websockets

from saha_server.app import create_student_app
from saha_server.config import REPO_ROOT, Settings
from saha_server.db import Database
from saha_server.providers.speech import WhisperSpeechProvider
from saha_server.repository import Repository

MARK = "load-test line"


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


async def client(
    url: str, expected: int, arrivals: dict[int, list[float]], ready: asyncio.Event
) -> int:
    got = 0
    async with websockets.connect(url) as ws:
        ready.set()
        while got < expected:
            message = json.loads(await asyncio.wait_for(ws.recv(), 30))
            line = message.get("line") if message.get("type") == "final" else None
            if line and str(line["text"]).startswith(MARK):
                arrivals.setdefault(int(line["text"].split("#")[1]), []).append(time.perf_counter())
                got += 1
    return got


async def run(n: int, lines: int) -> dict[str, float]:
    with tempfile.TemporaryDirectory() as tmp:
        settings = Settings(
            data_dir=Path(tmp), watch_interval_s=0.2, lecture_pace_seconds=60.0, _env_file=None
        )
        Database(settings.database_path).initialize()
        repo = Repository(Database(settings.database_path))
        chapter = repo.create_chapter("Load", "Load test", "", [], [])
        port = free_port()
        # Push-based relay, as with SPEECH=whisper; the model loads only if audio arrives.
        app = create_student_app(
            settings, speech_factory=lambda: WhisperSpeechProvider(model="small")
        )
        server = uvicorn.Server(
            uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning")
        )
        serving = asyncio.create_task(server.serve())
        while not server.started:  # noqa: ASYNC110 - uvicorn exposes a flag, not an event
            await asyncio.sleep(0.05)
        # After startup: the server ends sessions left live by an earlier run.
        session = repo.create_session(chapter)
        if session is None:
            raise RuntimeError("could not start a session")
        await asyncio.sleep(1.0)  # the hub notices new live sessions on its next poll
        url = f"ws://127.0.0.1:{port}/ws/sessions/{session.id}"
        arrivals: dict[int, list[float]] = {}
        readies = [asyncio.Event() for _ in range(n)]
        tasks = [asyncio.create_task(client(url, lines, arrivals, r)) for r in readies]
        await asyncio.wait_for(asyncio.gather(*(r.wait() for r in readies)), 30)
        sent: dict[int, float] = {}
        for i in range(lines):
            sent[i] = time.perf_counter()
            repo.append_lines(session.id, [(f"{MARK} #{i}", i * 1000)])
            await asyncio.sleep(0.25)
        results = await asyncio.gather(*tasks, return_exceptions=True)
        server.should_exit = True
        await serving
    delays = [t - sent[i] for i, ts in arrivals.items() for t in ts]
    delivered = sum(r for r in results if isinstance(r, int))
    return {
        "clients": n,
        "expected": n * lines,
        "delivered": delivered,
        "failed_clients": sum(not isinstance(r, int) for r in results),
        "p50_ms": statistics.median(delays) * 1000 if delays else 0.0,
        "p95_ms": sorted(delays)[int(0.95 * (len(delays) - 1))] * 1000 if delays else 0.0,
    }


async def main(counts: list[int], lines: int) -> None:
    rows = [await run(n, lines) for n in counts]
    date = datetime.now(UTC).strftime("%Y-%m-%d")
    out = REPO_ROOT / "docs" / "benchmarks" / f"classroom-load-{date}.md"
    table = [
        f"# Classroom fan-out, {date}",
        "",
        f"`scripts/load_classroom.py`, {lines} lines at 4 per second, one machine (loopback),"
        " student server polling SQLite every 0.2 s. Latency = SQLite write to WebSocket"
        " arrival.",
        "",
        "| Clients | Delivered / expected | Failed clients | p50 ms | p95 ms |",
        "| --- | --- | --- | --- | --- |",
        *[
            f"| {r['clients']} | {r['delivered']:.0f} / {r['expected']:.0f}"
            f" | {r['failed_clients']:.0f} | {r['p50_ms']:.0f} | {r['p95_ms']:.0f} |"
            for r in rows
        ],
        "",
    ]
    out.write_text("\n".join(table))
    print("\n".join(table))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--clients", default="10,30,60")
    parser.add_argument("--lines", type=int, default=20)
    args = parser.parse_args()
    asyncio.run(main([int(c) for c in args.clients.split(",")], args.lines))
