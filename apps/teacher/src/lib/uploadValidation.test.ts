import { describe, expect, it } from 'vitest';
import { validateUpload } from './uploadValidation';

function form(fields: Record<string, string | File>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

const pdf = new File(['%PDF-1.4'], 'circuits.pdf', { type: 'application/pdf' });

describe('validateUpload', () => {
  it('passes a complete upload', () => {
    expect(validateUpload(form({ subject: 'Science', title: 'Electricity', pdf }))).toEqual({});
  });

  it('reports every missing field', () => {
    expect(Object.keys(validateUpload(form({ subject: ' ', title: '' })))).toEqual([
      'subject',
      'title',
      'pdf',
    ]);
  });

  it('rejects non-PDF chapters and unsupported notes', () => {
    const errors = validateUpload(
      form({
        subject: 'Science',
        title: 'Electricity',
        pdf: new File(['x'], 'circuits.docx'),
        notes: new File(['x'], 'notes.docx'),
      }),
    );
    expect(errors.pdf).toMatch(/PDF/);
    expect(errors.notes).toMatch(/\.txt or \.md/);
  });

  it('accepts scanned PNG/JPEG textbook page images', () => {
    const img = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'page1.png', {
      type: 'image/png',
    });
    expect(validateUpload(form({ subject: 'Science', title: 'Optics', pdf: img }))).toEqual({});
  });
});
