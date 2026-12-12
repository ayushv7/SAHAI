# Universal Lesson Representation (ULR) and Local OCR

SAHA converts uploaded textbook PDFs into a **Universal Lesson Representation (ULR)** while preserving the exact original PDF unchanged for comparison and offline download.

## Goals and honesty guarantees

1. **Preserve the original PDF**: Uploaded bytes are validated, SHA-256 fingerprinted, and saved untouched in `DATA_DIR/files` (`GET /files/{file_id}`).
2. **Selectable text first, OCR only when needed**: Each PDF page is inspected with PyMuPDF (`pymupdf`) before touching OCR. Scanned pages without sufficient selectable text (`< OCR_MIN_CHARS` and containing raster images or vector drawings) are rendered to PNG and processed locally with Tesseract (`eng`, optional `hin` or `eng+hin`). Genuine empty pages are marked `method="empty"` without running OCR.
3. **Never fabricate missing content**: Equations, figures, diagram components, and low-confidence OCR blocks carry `uncertain: true` and an explicit `uncertainty_reason` so teachers and students know when to verify against the original PDF.
4. **Source vs. derived origin**:
   - `origin: "source"` — verbatim content extracted from PDF text, OCR lines, tables, figure captions, explicit learning objectives, equations, and textbook questions.
   - `origin: "derived"` — structural groupings synthesized by heuristics (`sections`, or `diagram_components` / `relationships` inferred solely from explicit caption wording).
5. **Strictly 1-based page boundaries**: Every ULR element carries `provenance.page` (`>= 1`), and extracted page text feeds directly into the existing 80-word `chunk_pages` splitter so BM25 retrieval (`MiniSearch`) and server tutor sentence citations always point back to the real textbook page.

## Data flow

```text
Uploaded PDF bytes
  ├─► Save original PDF untouched ─► files table + /files/{file_id} (original_file_preserved = true)
  └─► validate_pdf_bytes (PyMuPDF open, reject corrupt / empty / encrypted)
        └─► For each page 1..N (updates UploadJobStatus progress):
              ├── selectable_chars >= OCR_MIN_CHARS ─► PyMuPDF dict/font + find_tables()
              ├── selectable_chars < OCR_MIN_CHARS & blank ─► method="empty", uncertain=true
              └── scanned (images/drawings present):
                    ├── check SQLite page_ocr_cache (sha256:lang:dpi)
                    ├── hit  ─► reuse cached text, TSV lines, confidence (ocr_cached=true)
                    └── miss ─► render page PNG -> tesseract stdin stdout -l <lang> tsv -> cache
        └─► Classify blocks per page ─► headings, paragraphs, lists, equations,
                                        tables, figures, caption components, questions,
                                        learning objectives, derived sections
        └─► Feed per-page text into chunk_pages() ─► chunks table (BM25 + RAG citations)
        └─► Persist full JSON + summary ─► chapter_ulr table (GET /api/chapters/{id}/ulr)
```

## ULR JSON structure (`GET /api/chapters/{chapter_id}/ulr`)

Top-level fields (`saha_server.ulr.UlrDocument` / `@saha/shared` `UlrDocument`):

- `schema_version`: `"1.0"`
- `chapter_id`, `subject`, `title`, `pdf_sha256`, `original_filename`, `original_file_preserved`
- `ocr_language`: Language code used on OCR pages (e.g. `"eng"`, `"hin"`, `"eng+hin"`), or `null` if no OCR ran
- `pages`: Per-page `UlrPageSummary` (`page`, `method`, `selectable_chars`, `ocr_applied`, `ocr_cached`, `ocr_language`, `image_count`, `confidence`, `uncertain`, `uncertainty_reason`, `text_preview`)
- `learning_objectives`: Explicit objectives found in the chapter (`id`, `text`, `provenance`)
- `sections`: Derived outline spans (`id`, `title`, `level`, `page_start`, `page_end`, `block_ids`, `provenance`)
- `text_blocks`: Headings, paragraphs, list items, figure captions (`id`, `kind`, `text`, `section_id`, `level`, `provenance`)
- `equations`: Formula lines detected heuristically (`id`, `raw_text`, `normalized`, `provenance`)
- `tables`: Structured tables (`id`, `caption`, `headers`, `rows`, `provenance`)
- `figures`, `diagram_components`, `relationships`: Figure references, caption-derived component labels, and explicit caption-only relationships (flagged `uncertain: true`)
- `questions`: Inline, exercise, example, and activity prompts (`id`, `prompt`, `kind`, `provenance`)
- `warnings`: Document-level caveats (uncertain pages, OCR errors, equations/figures verification reminders)

Every `provenance` object includes:

```json
{
  "page": 2,
  "method": "tesseract-ocr",
  "origin": "source",
  "confidence": 0.91,
  "uncertain": false,
  "uncertainty_reason": null,
  "bbox": { "x0": 36.0, "y0": 48.0, "x1": 540.0, "y1": 74.0 },
  "language": "eng",
  "cached": false
}
```

## Async upload progress API

- `POST /api/teacher/chapters` accepts optional form fields:
  - `ocr_language` (`"eng"`, `"hin"`, `"eng+hin"`, default from `OCR_LANGUAGE` env setting)
  - `background` (`true` to return `202 Accepted` with `UploadJobStatus`)
- Poll `GET /api/teacher/chapters/jobs/{job_id}` to track `stage` (`queued` → `reading` → `ocr` → `structuring` → `done`), `current_page`, `total_pages`, `ocr_pages`, `message`, and final `chapter` (`ChapterDetail` including `ulr_summary`).

## Configuration (`apps/server/.env`)

| Variable                   | Default | Purpose                                                                   |
| -------------------------- | ------- | ------------------------------------------------------------------------- |
| `OCR_ENABLED`              | `true`  | Enable local Tesseract OCR for scanned PDF pages                          |
| `OCR_LANGUAGE`             | `eng`   | Default Tesseract language codes (e.g. `eng`, `hin`, `eng+hin`)           |
| `OCR_DPI`                  | `200`   | Render DPI for scanned pages (`100`–`400`)                                |
| `OCR_MIN_CHARS`            | `40`    | Selectable character threshold below which scanned detection triggers OCR |
| `OCR_UNCERTAIN_CONFIDENCE` | `0.65`  | Confidence threshold below which OCR blocks/pages are flagged uncertain   |
| `OCR_TIMEOUT_SECONDS`      | `30`    | Per-page Tesseract execution timeout                                      |

For Hindi OCR, install Tesseract's Hindi trained data (e.g., `tesseract-ocr-hin` / `hin.traineddata`). Automated tests verify both English (`eng`) using real Tesseract on `dem/textbook.png` and Hindi/multilingual ULR pipelines without downloading extra models at runtime.
