# Classroom fan-out, 2026-12-11

`scripts/load_classroom.py`, 20 lines at 4 per second, one machine (loopback), student server polling SQLite every 0.2 s. Latency = SQLite write to WebSocket arrival.

| Clients | Delivered / expected | Failed clients | p50 ms | p95 ms |
| ------- | -------------------- | -------------- | ------ | ------ |
| 10      | 200 / 200            | 0              | 106    | 182    |
| 30      | 600 / 600            | 0              | 100    | 196    |
| 60      | 1200 / 1200          | 0              | 104    | 188    |
