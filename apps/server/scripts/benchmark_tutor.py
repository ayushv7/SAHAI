"""Benchmark the local tutor on the fixture chapters (Spec2 §8.1.7).

Usage: uv run python scripts/benchmark_tutor.py [--model TAG]
Writes docs/benchmarks/tutor-<model>-<date>.md. Exits non-zero if Ollama is unavailable; it never
fabricates numbers.
"""

import argparse
import asyncio
import statistics
import subprocess
import sys
import time
from datetime import UTC, datetime

from saha_server.chunking import chunk_pages
from saha_server.config import REPO_ROOT, Settings
from saha_server.pdf import extract_pages
from saha_server.providers.tutor import OllamaTutor, TutorUnavailableError
from saha_server.schemas import Chunk

QUESTIONS = {
    "ohms-law.pdf": [
        "What does resistor R1 limit?",
        "How is the voltmeter connected?",
        "What is Ohm's law?",
        "What happens to current if voltage doubles?",
        "Who invented the telephone?",
    ],
    "electric-circuits.pdf": [
        "What is an electric current?",
        "Why does a circuit need a closed path?",
        "What is potential difference measured in?",
        "How do resistances in series combine?",
        "What is the capital of France?",
    ],
}


def ollama_rss_mb() -> float | None:
    out = subprocess.run(
        ["/usr/bin/ps", "-C", "ollama", "-o", "rss="], capture_output=True, text=True, check=False
    ).stdout.split()
    return round(sum(int(x) for x in out) / 1024, 1) if out else None


async def main(model: str | None) -> int:
    settings = Settings(**({"ollama_model": model} if model else {}))
    tutor = OllamaTutor.from_settings(settings)
    ok, detail = await tutor.check_available()
    if not ok:
        print(f"Ollama unavailable: {detail}", file=sys.stderr)
        return 1
    rows: list[tuple[str, str, float, str]] = []
    peak = ollama_rss_mb() or 0.0
    t0 = time.perf_counter()
    for pdf, questions in QUESTIONS.items():
        pages = extract_pages((REPO_ROOT / "fixtures" / "chapter" / pdf).read_bytes())
        chunks = [
            Chunk(id=i + 1, source="pdf", page=c.page, text=c.text)
            for i, c in enumerate(chunk_pages(pages))
        ]
        for q in questions:
            start = time.perf_counter()
            try:
                res = await tutor.ask(1, q, chunks)
                outcome = "answer" if res.kind == "answer" else f"abstain ({res.reason})"
            except TutorUnavailableError as error:
                outcome = f"error: {error}"
            rows.append((pdf, q, time.perf_counter() - start, outcome))
            peak = max(peak, ollama_rss_mb() or 0.0)
    latencies = sorted(r[2] for r in rows)
    p95 = latencies[min(len(latencies) - 1, round(0.95 * (len(latencies) - 1)))]
    date = datetime.now(UTC).strftime("%Y-%m-%d")
    out = (
        REPO_ROOT
        / "docs"
        / "benchmarks"
        / f"tutor-{settings.ollama_model.replace(':', '_')}-{date}.md"
    )
    lines = [
        f"# Tutor benchmark: {settings.ollama_model}, {date}",
        "",
        f"Run with `scripts/benchmark_tutor.py`. Total {time.perf_counter() - t0:.1f} s, first"
        " question includes model load.",
        "",
        f"- p50 latency: {statistics.median(latencies):.2f} s; p95: {p95:.2f} s",
        f"- Peak `ollama` RSS: {peak} MB",
        f"- Answers: {sum(r[3] == 'answer' for r in rows)}; abstentions:"
        f" {sum(r[3].startswith('abstain') for r in rows)}; errors:"
        f" {sum(r[3].startswith('error') for r in rows)}",
        "",
        "| Chapter | Question | Seconds | Outcome |",
        "| --- | --- | --- | --- |",
        *[f"| {p} | {q} | {s:.2f} | {o} |" for p, q, s, o in rows],
        "",
    ]
    out.write_text("\n".join(lines))
    print(out)
    return 0


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--model")
    sys.exit(asyncio.run(main(parser.parse_args().model)))
