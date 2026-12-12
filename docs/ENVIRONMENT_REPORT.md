# Developer machine: measured environment

Measured 2026-12-12 with the commands in Spec2 §3.5. Values are copied from command output, not estimated.

| Item                     | Value                                                                                                                                                    |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| OS                       | Fedora release 44, SELinux Enforcing, systemd 259                                                                                                        |
| CPU                      | 13th Gen Intel Core i5-13450HX, 16 threads                                                                                                               |
| RAM                      | 23 GiB total, ~9 GiB available at measurement time; 8 GiB swap                                                                                           |
| GPU                      | Intel Raptor Lake-S UHD; NVIDIA GeForce RTX 4050 Laptop GPU (`nvidia-smi` present)                                                                       |
| Disk                     | `/home`: 96 GB, **6.6 GB free (94% used)**                                                                                                               |
| Python / Node / npm / uv | 3.14.10 / 22.22.2 / 10.9.7 / 0.11.19                                                                                                                     |
| Tesseract                | 5.5.4; language packs `eng`, `hin`                                                                                                                       |
| Ollama                   | 0.40.21, reachable on 127.0.0.1:11434                                                                                                                    |
| Ollama models            | `qwen3.5:4b-q4_K_M` (3.3 GB, 4.2B, Q4_K_M). Capabilities: completion, **vision**, **tools**, thinking (levels false/true, default true). Context 262144. |
| Whisper                  | `Systran/faster-whisper-small` in the Hugging Face cache                                                                                                 |
| Microphone               | PipeWire source `alsa_input.pci-0000_00_1f.3.analog-stereo` (present; not yet tested)                                                                    |
| Containers               | docker and podman binaries present                                                                                                                       |

## Notes

- The spec names the model `qwen3.5:4b`. That tag is **not** installed; the installed tag is
  `qwen3.5:4b-q4_K_M`. Configure `OLLAMA_MODEL=qwen3.5:4b-q4_K_M`.
- Free disk (6.6 GB) is below the §2 rule for any download over ~1.5 GB (model size + 5 GB). No model downloads
  were made. Piper voices or another LLM would need disk to be freed first.
