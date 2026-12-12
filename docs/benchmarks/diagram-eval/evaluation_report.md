# SAHA Local Diagram Pipeline Evaluation Report

- Run timestamp: `2026-12-12T00:17:12+00:00`
- Vision runtime: `qwen3-vl:2b` (available=True, device=GPU (NVIDIA GeForce RTX 4050 Laptop GPU, 6141 MiB))
- OCR engine: `tesseract`
- Ohm's Law fixture finding: fixtures/chapter/ohms-law.pdf (pages 1-2) contains text only (0 images, 0 vector paths). Therefore, detection expects 0 figures on ohms-law.pdf and 1 visual figure on ohms_law_visual.pdf matching fixtures/diagrams/ohms-law.json (6V battery, R1 10 ohm, parallel V, series A).

## Summary Metrics

- **Diagram detection precision / recall:** 100.0% / 100.0% (TP=14, FP=0, FN=0 across 8 pages)
- **OCR mean CER (on annotated label tokens):** 18.2%
- **Component precision / recall:** 81.8% / 100.0%
- **Component kind/label accuracy:** 92.6%
- **Relationship precision / recall:** 88.0% / 84.6%
- **Connection correctness (uncertainty + crossing safety):** 100.0%
- **Domain classification accuracy:** 88.9%
- **Mean / max inference latency:** 8377 ms / 16883 ms
- **Failure rate:** 0.0% (0/9)

## Per-Diagram Results

| Case                              | Category                       | Status     | Domain         | OCR CER | Comp P/R  | Rel P/R   | Uncertainty OK | Latency (ms) |
| --------------------------------- | ------------------------------ | ---------- | -------------- | ------- | --------- | --------- | -------------- | ------------ |
| `lab2_series_circuit`             | electrical_circuit             | `complete` | circuit (ok)   | 0.0%    | 1.00/1.00 | 1.00/0.67 | PASS           | 5516         |
| `ohms_law_6v_visual`              | ohms_law_circuit               | `complete` | circuit (ok)   | 0.0%    | 1.00/1.00 | 1.00/0.75 | PASS           | 6740         |
| `jalsentry_flowchart`             | flowchart                      | `complete` | flowchart (ok) | 0.0%    | 1.00/1.00 | 1.00/1.00 | PASS           | 16883        |
| `proposal_block_pipeline`         | block_diagram                  | `complete` | flowchart (ok) | 0.0%    | 1.00/1.00 | 1.00/1.00 | PASS           | 6647         |
| `sl01_resistance_graph`           | chart_or_graph                 | `complete` | chart (ok)     | 70.0%   | 0.50/1.00 | 1.00/1.00 | PASS           | 10533        |
| `lab2_power_multimeter_technical` | labeled_technical_illustration | `complete` | technical (ok) | 71.7%   | 0.38/1.00 | 0.50/1.00 | PASS           | 11122        |
| `lowres_scanned_circuit`          | low_resolution_scanned         | `complete` | circuit (ok)   | 0.0%    | 1.00/1.00 | 1.00/1.00 | PASS           | 5540         |
| `sl01_crossing_wires`             | crossing_lines                 | `complete` | network (miss) | 22.2%   | 1.00/1.00 | 0.67/1.00 | PASS           | 5754         |
| `ambiguous_crossing_circuit`      | ambiguous_connections          | `complete` | circuit (ok)   | 0.0%    | 1.00/1.00 | 0.67/0.50 | PASS           | 6657         |
