# Local AI smoke tests, 2026-12-12

Developer machine (see `docs/ENVIRONMENT_REPORT.md`). Ollama 0.40.21, model `qwen3.5:4b-q4_K_M`, `think: false`.
Single runs, not a benchmark: they show the path works, not its latency distribution.

| Task                        | Command                                                                                                   | Result                                                                                                                                                                                               | Wall time                     |
| --------------------------- | --------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| Structured JSON answer      | `curl /api/chat` with a `{answer}` schema, "In one sentence: what does Ohm's law state?"                  | Correct sentence ending "V = IR"; no `thinking` field in the reply                                                                                                                                   | 4.76 s (3.71 s model load)    |
| Hindi → English translation | `OllamaTranslator.translate` on "ओम का नियम: V = IR. यदि प्रतिरोध 4 Ω है और धारा 2 A है, तो वोल्टेज 8 V होगा।" | "Ohm's Law: V = IR. If the resistance is 4 Ω and the current is 2 A, then the voltage will be 8 V." `kept_tokens_missing` = []                                                                       | 4.28 s (model already loaded) |
| Notes from a transcript     | `OllamaNotes.draft` on the 13 lines of `fixtures/lecture/electric-circuits.json`, then `validate_notes`   | 5 sections, 11 points kept, 0 dropped; formula "V equals I times R" cited to line 9                                                                                                                  | 15.1 s                        |
| Sign gloss (ISL and ASL)    | `OllamaGlosser.gloss` on "For charge to flow, we need a closed path called a circuit."                    | Both languages returned the **same English word order with articles** (FOR CHARGE TO FLOW WE NEED A CLOSED PATH CALLED A CIRCUIT); CHARGE and CIRCUIT marked fingerspell. Not sign-language grammar. | 13.5 s for both               |

Not run: `scripts/benchmark_tutor.py` (does not exist yet), a scanned Hindi page through the full upload pipeline.
