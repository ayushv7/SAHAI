# Providers

Hard capabilities sit behind provider interfaces, chosen in `.env`. Defaults stay deterministic for tests; production
(`APP_ENV=production`) refuses simulated providers unless `ALLOW_DEMO_PROVIDERS=true`.

| Capability  | Setting                              | Default (tests)          | Real                                                   | Label in the UI                                                   |
| ----------- | ------------------------------------ | ------------------------ | ------------------------------------------------------ | ----------------------------------------------------------------- |
| Captions    | `SPEECH`                             | `scripted`               | `whisper` (faster-whisper `small`, int8, VAD)          | "Scripted lecture (demo)" / "Local Whisper"                       |
| Tutor       | `TUTOR`                              | `cached`                 | `ollama` (`qwen3.5:4b-q4_K_M`, `think:false`)          | "Cached · offline" / "Local model" / "Demo"                       |
| Translation | `TRANSLATION`                        | `off`                    | `ollama`; Grok opt-in per upload                       | "Machine-translated by local AI" / "Cloud · online (Grok)"        |
| Notes       | follows `TUTOR`/`TRANSLATION=ollama` | none                     | Ollama; Grok opt-in per request                        | "AI notes from the recording — check against the transcript"      |
| Sign gloss  | follows `TUTOR=ollama`               | English word order       | Ollama gloss                                           | "Experimental sign view (machine-generated) — may be inaccurate." |
| Diagrams    | `DIAGRAM`                            | `preverified`            | `ocr`, `gemini` (`GEMINI_MODEL=gemini-3.5-flash-lite`) | "Cloud · online" for Gemini                                       |
| OCR         | `OCR_ENABLED`, `OCR_LANGUAGE`        | Tesseract when installed | installed packs (`tesseract --list-langs`)             | "Read by OCR" warnings in the upload report                       |
| Cloud       | teacher console "AI providers"       | off                      | xAI Grok via `/v1/chat/completions`                    | "Cloud · online (Grok)"                                           |

All local-LLM work shares one priority gate per server (`TUTOR_MAX_CONCURRENT`, `TUTOR_MAX_QUEUE`,
`OLLAMA_QUEUE_TIMEOUT_SECONDS`); interactive questions go before notes, translation and gloss. Model availability is
cached for `OLLAMA_TAGS_CACHE_SECONDS`.
