import { useId, useState, type DragEvent, type SubmitEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { AnimatePresence, motion } from 'motion/react';
import { FileUp } from 'lucide-react';
import type { ChapterDetail, UploadJobStatus } from '@saha/shared';
import { api, errorMessage, uploadChapter } from '../lib/api';
import { validateUpload, type FieldErrors } from '../lib/uploadValidation';
import { PageHeader } from '../components/PageHeader';
import { ProgressRing } from '../components/ProgressRing';

type Stage =
  | { name: 'idle' }
  | { name: 'sending'; fraction: number }
  | { name: 'reading'; job: UploadJobStatus | null }
  | { name: 'done'; chapter: ChapterDetail }
  | { name: 'error'; message: string };

function Preview({ chapter }: { chapter: ChapterDetail }) {
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const pdf = chapter.chunks.filter((c) => c.source === 'pdf');
  const notes = chapter.chunks.filter((c) => c.source === 'notes');
  const pages = chapter.ulr_summary?.total_pages ?? new Set(pdf.map((c) => c.page)).size;
  const ulr = chapter.ulr_summary ?? null;
  const originalPdf = chapter.files.find((f) => f.kind === 'pdf');
  return (
    <motion.section
      className="preview"
      aria-labelledby="preview-title"
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
    >
      <h2 id="preview-title">“{chapter.title}” is ready</h2>
      <p>
        Read {pages} pages into {pdf.length} sections
        {notes.length > 0 && `, plus ${notes.length} from your notes`}. Students see this text in
        their chapter.
      </p>
      {ulr && (
        <div className="field__hint" role="status">
          <p>
            Structured {ulr.section_count} section(s), {ulr.equation_count} equation(s),{' '}
            {ulr.table_count} table(s), {ulr.figure_count} figure reference(s), and{' '}
            {ulr.question_count} question(s).
            {ulr.ocr_pages > 0 &&
              ` Local OCR (${ulr.ocr_language ?? 'eng'}) processed ${ulr.ocr_pages} scanned page(s)${
                ulr.cached_ocr_pages > 0 ? ` (${ulr.cached_ocr_pages} from cache)` : ''
              }.`}
          </p>
          {ulr.warnings.length > 0 && (
            <ul className="record-list">
              {ulr.warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          )}
          {originalPdf && (
            <p>
              <a href={originalPdf.url} download={originalPdf.filename}>
                Original PDF preserved for comparison ({originalPdf.filename})
              </a>
            </p>
          )}
        </div>
      )}
      {pdf.length === 0 ? (
        <p className="field__error">
          No text could be read. The PDF may be a scanned image; students can still download it.
        </p>
      ) : (
        <ol className="preview__chunks">
          {pdf.slice(0, 3).map((c) => (
            <li key={c.id}>
              <span className="record-list__meta">Page {c.page}</span>
              <p>{c.text}</p>
            </li>
          ))}
        </ol>
      )}
      <div className="button-row">
        <button
          type="button"
          className="button"
          onClick={() => {
            api.startClass(chapter.id).then(
              (session) => void navigate(`/class/${session.id}`),
              (failure: unknown) => {
                setError(errorMessage(failure));
              },
            );
          }}
        >
          Start a class with this chapter
        </button>
        <Link to="/">Back to the dashboard</Link>
      </div>
      {error && <p className="field__error">{error}</p>}
    </motion.section>
  );
}

/** Upload a chapter: drop or choose the PDF, watch it upload, then check what was read. */
export function UploadPage() {
  const id = useId();
  const [pdf, setPdf] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [stage, setStage] = useState<Stage>({ name: 'idle' });

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files[0];
    if (file) setPdf(file);
  };

  const onSubmit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (stage.name === 'sending' || stage.name === 'reading') return;
    const form = new FormData(event.currentTarget);
    if (pdf) form.set('pdf', pdf);
    const notes = form.get('notes');
    if (notes instanceof File && notes.size === 0) form.delete('notes');
    const found = validateUpload(form);
    setErrors(found);
    const first = Object.keys(found)[0];
    if (first) {
      document.getElementById(`${id}-${first}`)?.focus();
      return;
    }
    form.set('background', 'true');
    setStage({ name: 'sending', fraction: 0 });
    try {
      const chapter = await uploadChapter(
        form,
        (fraction) => {
          setStage((prev) => {
            if (fraction >= 1) {
              return prev.name === 'reading' ? prev : { name: 'reading', job: null };
            }
            return { name: 'sending', fraction };
          });
        },
        (job) => {
          setStage({ name: 'reading', job });
        },
      );
      setStage({ name: 'done', chapter });
    } catch (failure) {
      setStage({ name: 'error', message: errorMessage(failure) });
    }
  };

  return (
    <>
      <PageHeader title="Upload a chapter" eyebrow="Teacher">
        <p className="lede">SAHA reads the PDF so students can read, search and ask about it.</p>
      </PageHeader>
      {stage.name === 'done' ? (
        <Preview chapter={stage.chapter} />
      ) : (
        <form className="form upload-form" noValidate onSubmit={(e) => void onSubmit(e)}>
          <div className="field">
            <label htmlFor={`${id}-subject`}>Subject</label>
            <input
              id={`${id}-subject`}
              name="subject"
              type="text"
              autoComplete="off"
              aria-invalid={errors.subject ? true : undefined}
            />
            {errors.subject && <p className="field__error">{errors.subject}</p>}
          </div>
          <div className="field">
            <label htmlFor={`${id}-title`}>Chapter title</label>
            <input
              id={`${id}-title`}
              name="title"
              type="text"
              autoComplete="off"
              aria-invalid={errors.title ? true : undefined}
            />
            {errors.title && <p className="field__error">{errors.title}</p>}
          </div>
          <div className="field">
            <label htmlFor={`${id}-level`}>Class / educational level (optional)</label>
            <input
              id={`${id}-level`}
              name="educational_level"
              type="text"
              placeholder="e.g. Class 10 Science"
              autoComplete="off"
            />
          </div>
          {/* Drag-and-drop is a pointer shortcut; the labelled file input is the keyboard path. */}
          {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
          <div
            role="group"
            aria-label="Chapter PDF"
            className={dragging ? 'dropzone dropzone--over' : 'dropzone'}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => {
              setDragging(false);
            }}
            onDrop={onDrop}
          >
            <FileUp size={32} aria-hidden="true" className="entry__icon" />
            <p>
              <strong>{pdf ? pdf.name : 'Drop a chapter PDF or scanned page image here'}</strong>
            </p>
            <label htmlFor={`${id}-pdf`} className="button button--secondary">
              Choose the chapter PDF
            </label>
            <p className="field__hint">Accepts PDF, PNG, or JPEG scanned pages.</p>
            <input
              id={`${id}-pdf`}
              name="pdf"
              type="file"
              accept="application/pdf,.pdf,image/png,.png,image/jpeg,.jpg,.jpeg"
              className="visually-hidden"
              aria-invalid={errors.pdf ? true : undefined}
              onChange={(e) => {
                setPdf(e.target.files?.[0] ?? null);
              }}
            />
            {errors.pdf && <p className="field__error">{errors.pdf}</p>}
          </div>
          <div className="field">
            <label htmlFor={`${id}-notes`}>Teacher notes (optional)</label>
            <p className="field__hint">A .txt or .md file.</p>
            <input
              id={`${id}-notes`}
              name="notes"
              type="file"
              accept=".txt,.md,text/plain,text/markdown"
            />
            {errors.notes && <p className="field__error">{errors.notes}</p>}
          </div>
          <div className="field">
            <label htmlFor={`${id}-ocr-lang`}>Scanned-page OCR language</label>
            <p className="field__hint">
              Runs locally only on scanned pages without selectable text.
            </p>
            <select id={`${id}-ocr-lang`} name="ocr_language" defaultValue="eng">
              <option value="eng">English (eng)</option>
              <option value="hin">Hindi (hin)</option>
              <option value="eng+hin">English + Hindi (eng+hin)</option>
            </select>
          </div>
          <AnimatePresence>
            {(stage.name === 'sending' || stage.name === 'reading') && (
              <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                <ProgressRing
                  fraction={
                    stage.name === 'sending'
                      ? stage.fraction
                      : stage.job && stage.job.total_pages > 0
                        ? stage.job.current_page / stage.job.total_pages
                        : null
                  }
                  label={
                    stage.name === 'sending'
                      ? 'Uploading'
                      : stage.job?.message || 'Reading the PDF…'
                  }
                />
              </motion.div>
            )}
          </AnimatePresence>
          {stage.name === 'error' && (
            <p className="field__error" role="alert">
              The chapter was not uploaded. {stage.message}
            </p>
          )}
          <div>
            <button type="submit" className="button">
              Upload chapter
            </button>
          </div>
        </form>
      )}
    </>
  );
}
