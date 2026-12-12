/** Client-side checks for the chapter upload form; the server repeats them (with signature validation). */
const MAX_BYTES = 20 * 1024 * 1024;
const ALLOWED_DOC_TYPES = new Set(['application/pdf', 'image/png', 'image/jpeg']);

export type FieldErrors = Partial<Record<'subject' | 'title' | 'pdf' | 'notes', string>>;

export function validateUpload(form: FormData): FieldErrors {
  const errors: FieldErrors = {};
  const subject = form.get('subject');
  const title = form.get('title');
  const pdf = form.get('pdf');
  const notes = form.get('notes');
  if (typeof subject !== 'string' || subject.trim() === '') errors.subject = 'Enter a subject.';
  if (typeof title !== 'string' || title.trim() === '') errors.title = 'Enter a chapter title.';
  if (!(pdf instanceof File) || pdf.size === 0) {
    errors.pdf = 'Choose a chapter PDF or scanned page image.';
  } else if (!ALLOWED_DOC_TYPES.has(pdf.type) && !/\.(pdf|png|jpe?g)$/i.test(pdf.name)) {
    errors.pdf = 'The chapter file must be a PDF, PNG, or JPEG image.';
  } else if (pdf.size > MAX_BYTES) {
    errors.pdf = 'The chapter file is larger than 20 MB.';
  }
  if (notes instanceof File && notes.size > 0) {
    if (!/\.(txt|md)$/i.test(notes.name)) errors.notes = 'Notes must be a .txt or .md file.';
    else if (notes.size > MAX_BYTES) errors.notes = 'The notes file is larger than 20 MB.';
  }
  return errors;
}
