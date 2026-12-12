# Tutor benchmark: qwen3.5:4b-q4_K_M, 2026-12-11

Run with `scripts/benchmark_tutor.py`. Total 25.5 s, first question includes model load.

- p50 latency: 2.98 s; p95: 4.81 s
- Peak `ollama` RSS: 74.7 MB
- Answers: 7; abstentions: 3; errors: 0

| Chapter               | Question                                    | Seconds | Outcome             |
| --------------------- | ------------------------------------------- | ------- | ------------------- |
| ohms-law.pdf          | What does resistor R1 limit?                | 4.81    | answer              |
| ohms-law.pdf          | How is the voltmeter connected?             | 3.20    | answer              |
| ohms-law.pdf          | What is Ohm's law?                          | 4.33    | answer              |
| ohms-law.pdf          | What happens to current if voltage doubles? | 0.00    | abstain (uncovered) |
| ohms-law.pdf          | Who invented the telephone?                 | 0.00    | abstain (off-topic) |
| electric-circuits.pdf | What is an electric current?                | 3.74    | answer              |
| electric-circuits.pdf | Why does a circuit need a closed path?      | 3.84    | answer              |
| electric-circuits.pdf | What is potential difference measured in?   | 2.70    | answer              |
| electric-circuits.pdf | How do resistances in series combine?       | 2.75    | answer              |
| electric-circuits.pdf | What is the capital of France?              | 0.00    | abstain (off-topic) |
