# Benchmarking

Scripts write Markdown into `docs/benchmarks/`. They exit non-zero when the model is unavailable and never estimate.

| Script                                                   | Measures                                                                       | Latest result                           |
| -------------------------------------------------------- | ------------------------------------------------------------------------------ | --------------------------------------- |
| `apps/server/scripts/benchmark_tutor.py`                 | 10 fixed questions on the two fixture PDFs: p50/p95, abstentions, `ollama` RSS | `tutor-qwen3.5_4b-q4_K_M-2026-12-11.md` |
| `apps/server/scripts/benchmark_whisper.py --audio <wav>` | load, real-time factor, RSS, transcript                                        | `whisper-small-2026-12-12.md`           |
| `apps/server/scripts/load_classroom.py`                  | caption fan-out to 10/30/60 WebSockets                                         | `classroom-load-*.md`                   |
| `apps/server/scripts/benchmark_system.py`                | machine profile                                                                | (from the earlier WIP)                  |

One-off smoke tests of translation, notes and sign gloss: `local-ai-smoke-2026-12-12.md`.
