# Third-party components and licence decisions

## Sign language (Spec2 §0.4)

| Component                                    | Licence                                                                   | Decision                                                                                                                                                                                                      |
| -------------------------------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| sign.mt (text → SignWriting → pose → avatar) | CC BY-NC-SA 4.0 (non-commercial, share-alike), as stated in the directive | **Not integrated.** The licence limits use to non-commercial settings, and which signed languages its released models cover (ISL in particular) was not verified. Revisit only with a written licence review. |
| ISL / ASL dictionary videos or datasets      | Varies                                                                    | **None bundled or scraped.** The sign view ships with fingerspelling only. Schools add clips through the teacher console's Sign lexicon page and are responsible for the right to use them.                   |
| Fingerspelling alphabet images or videos     | —                                                                         | **None bundled.** Fingerspelled words are shown as letters; a school can add letter clips as lexicon entries.                                                                                                 |

## Models

| Model                                 | Where         | Notes                                                                                  |
| ------------------------------------- | ------------- | -------------------------------------------------------------------------------------- |
| `qwen3.5:4b-q4_K_M` (Ollama)          | School server | Tutor, translation, notes, sign gloss. Check the model card licence before deployment. |
| faster-whisper `small`                | School server | Classroom captions and student recordings.                                             |
| Tesseract language packs `eng`, `hin` | School server | OCR.                                                                                   |
