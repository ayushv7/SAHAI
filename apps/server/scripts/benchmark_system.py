"""Hardware benchmark and concurrent capacity verification for the SAHA school server."""

from __future__ import annotations

import concurrent.futures
import http.client
import json
import resource
import shutil
import tempfile
import time
import uuid
from pathlib import Path
from urllib.parse import urlsplit

from fastapi.testclient import TestClient

from saha_server.app import create_student_app, create_teacher_app
from saha_server.config import REPO_ROOT, Settings
from saha_server.providers.speech import WhisperSpeechProvider
from saha_server.ulr_extractor import extract_chapter_ulr, image_to_single_page_pdf


def _percentile(sorted_vals: list[float], pct: float) -> float:
    if not sorted_vals:
        return 0.0
    idx = min(len(sorted_vals) - 1, max(0, int((len(sorted_vals) - 1) * pct)))
    return sorted_vals[idx]


def _check_ollama(base_url: str, configured_model: str) -> dict[str, object]:
    parsed = urlsplit(base_url)
    host = parsed.hostname or "127.0.0.1"
    port = parsed.port or 11434
    conn = http.client.HTTPConnection(host, port, timeout=2.0)
    try:
        conn.request("GET", "/api/tags")
        resp = conn.getresponse()
        raw = json.loads(resp.read().decode("utf-8"))
        models = [m.get("name") for m in raw.get("models", []) if isinstance(m, dict)]
        return {"reachable": True, "models": models, "configured": configured_model}
    except (OSError, http.client.HTTPException, json.JSONDecodeError, ValueError) as err:
        return {"reachable": False, "error": type(err).__name__, "configured": configured_model}
    finally:
        conn.close()


def main() -> None:
    pdf_path = REPO_ROOT / "fixtures" / "chapter" / "electric-circuits.pdf"
    scan_png = REPO_ROOT / "dem" / "textbook.png"
    synth_wav = REPO_ROOT / "fixtures" / "lecture" / "electric-circuits-synthetic.wav"

    with tempfile.TemporaryDirectory(prefix="saha-bench-") as tmp:
        root = Path(tmp)
        settings = Settings(data_dir=root / "data", _env_file=None)

        # 1. Selectable NCERT PDF + ULR extraction latency
        t0 = time.perf_counter()
        pdf_ulr = extract_chapter_ulr(
            pdf_path.read_bytes(),
            subject="Science",
            title="Electric circuits",
            original_filename="electric-circuits.pdf",
            settings=settings,
        )
        pdf_ms = (time.perf_counter() - t0) * 1000.0

        # 2. Scanned image PNG -> Tesseract OCR latency (if installed)
        ocr_result: dict[str, object] = {
            "tesseract_installed": shutil.which("tesseract") is not None
        }
        if ocr_result["tesseract_installed"] and scan_png.is_file():
            single_pdf = image_to_single_page_pdf(scan_png.read_bytes(), "png")
            t1 = time.perf_counter()
            ocr_ulr = extract_chapter_ulr(
                single_pdf,
                subject="Literature",
                title="Deduction",
                original_filename="textbook.png",
                settings=settings,
            )
            ocr_result.update(
                {
                    "latency_ms": round((time.perf_counter() - t1) * 1000.0, 2),
                    "ocr_pages": ocr_ulr.ulr.summary().ocr_pages,
                    "blocks": ocr_ulr.ulr.summary().text_block_count,
                }
            )

        # 3. Concurrent student load test + multi-client WebSocket broadcast
        with (
            TestClient(create_student_app(settings)) as student,
            TestClient(create_teacher_app(settings)) as teacher,
        ):
            teacher.post("/api/teacher/auth/setup", json={"pin": "246810"})
            csrf = teacher.post("/api/teacher/auth/login", json={"pin": "246810"}).json()[
                "csrf_token"
            ]
            teacher.headers["X-CSRF-Token"] = csrf
            uploaded = teacher.post(
                "/api/teacher/chapters",
                data={"subject": "Science", "title": "Electric circuits"},
                files={"pdf": ("electric-circuits.pdf", pdf_path.read_bytes(), "application/pdf")},
            )
            cid = uploaded.json()["id"]
            first_q = student.get(f"/api/chapters/{cid}/quiz").json()["questions"][0]

            # Concurrent read/write student simulation (25 worker requests * 4 calls = 100 requests)
            latencies_ms: list[float] = []
            failures = 0

            def student_worker(_idx: int) -> list[float]:
                nonlocal failures
                times: list[float] = []
                for path in (
                    f"/api/chapters/{cid}",
                    f"/api/chapters/{cid}/diagrams",
                    f"/api/chapters/{cid}/quiz",
                ):
                    s0 = time.perf_counter()
                    r = student.get(path)
                    times.append((time.perf_counter() - s0) * 1000.0)
                    if r.status_code != 200:
                        failures += 1
                s0 = time.perf_counter()
                sync_res = student.post(
                    "/api/quiz-attempts",
                    json=[
                        {
                            "id": str(uuid.uuid4()),
                            "chapter_id": cid,
                            "question_id": first_q["id"],
                            "chosen_index": first_q["answer_index"],
                            "correct": True,
                            "answered_at": "2026-12-11T12:00:00+00:00",
                        }
                    ],
                )
                times.append((time.perf_counter() - s0) * 1000.0)
                if sync_res.status_code != 200:
                    failures += 1
                return times

            bench_start = time.perf_counter()
            with concurrent.futures.ThreadPoolExecutor(max_workers=25) as pool:
                for batch in pool.map(student_worker, range(25)):
                    latencies_ms.extend(batch)
            total_s = time.perf_counter() - bench_start
            latencies_ms.sort()

            # WebSocket live session test across 5 concurrent student clients
            sess = teacher.post("/api/teacher/sessions", json={"chapter_id": cid}).json()
            ws_latencies: list[float] = []
            with (
                student.websocket_connect(f"/ws/sessions/{sess['id']}?device=Student-1") as ws1,
                student.websocket_connect(f"/ws/sessions/{sess['id']}?device=Student-2") as ws2,
                student.websocket_connect(f"/ws/sessions/{sess['id']}?device=Student-3") as ws3,
            ):
                t_ws = time.perf_counter()
                for ws in (ws1, ws2, ws3):
                    hello = ws.receive_json()
                    if hello["type"] == "hello":
                        ws_latencies.append((time.perf_counter() - t_ws) * 1000.0)
            teacher.post(f"/api/teacher/sessions/{sess['id']}/end")

        # 4. Cached Whisper synthetic audio benchmark
        hf_cache = (
            Path.home() / ".cache" / "huggingface" / "hub" / "models--Systran--faster-whisper-small"
        )
        whisper_bench: dict[str, object] = {"cached_small_model": hf_cache.is_dir()}
        if hf_cache.is_dir() and synth_wav.is_file():
            wp = WhisperSpeechProvider(
                model="small", device="cpu", compute_type="int8", local_files_only=True
            )
            w0 = time.perf_counter()
            wp._get_model()
            load_s = time.perf_counter() - w0
            w1 = time.perf_counter()
            segs = wp.transcribe_chunk(synth_wav.read_bytes())
            tx_s = time.perf_counter() - w1
            whisper_bench.update(
                {
                    "model_load_s": round(load_s, 3),
                    "transcribe_s": round(tx_s, 3),
                    "segments": len(segs),
                    "text": " ".join(s.text for s in segs),
                }
            )

        rss_mb = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024.0
        report = {
            "pdf_ulr_ms": round(pdf_ms, 2),
            "pdf_blocks": pdf_ulr.ulr.summary().text_block_count,
            "ocr": ocr_result,
            "concurrent_student_load": {
                "workers": 25,
                "total_requests": len(latencies_ms),
                "failures": failures,
                "total_s": round(total_s, 3),
                "req_per_s": round(len(latencies_ms) / max(total_s, 0.001), 1),
                "p50_ms": round(_percentile(latencies_ms, 0.50), 2),
                "p95_ms": round(_percentile(latencies_ms, 0.95), 2),
            },
            "websocket_multi_client_hello_ms": [round(x, 2) for x in ws_latencies],
            "whisper_synthetic_note": "Synthetic espeak-ng audio; not live microphone speech.",
            "whisper": whisper_bench,
            "ollama": _check_ollama(settings.ollama_base_url, settings.ollama_model),
            "peak_rss_mb": round(rss_mb, 1),
        }
        print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
