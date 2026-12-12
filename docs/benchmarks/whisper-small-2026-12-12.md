# Whisper benchmark: faster-whisper `small`, CPU int8, 2026-12-12

Command: `uv run python scripts/benchmark_whisper.py --audio ../../fixtures/lecture/electric-circuits-synthetic.wav --runs 2`

| Measure                         | Value                                  |
| ------------------------------- | -------------------------------------- |
| Audio                           | 6.38 s synthetic (text-to-speech) clip |
| Cold load + first transcription | 1.693 s                                |
| Warm transcription (avg of 2)   | 1.014 s, real-time factor 0.16         |
| Peak process RSS                | 855.9 MB                               |

Transcript:

- [0.00–3.46 s] "An electric current is a flow of electric charge." (correct)
- [3.46–6.50 s] "Ohm's law states that vehicle my time's are." (**wrong**: the clip says "V equals I times R")

Formula speech is a known weak spot; teachers can correct lines in the console. A real-microphone test has **not** been
run.
