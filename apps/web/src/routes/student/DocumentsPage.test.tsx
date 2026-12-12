import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChapterSummary, Chunk, UploadJobStatus } from '@saha/shared';
import { routes } from '../../app/router';
import { ChapterText } from '../../components/lesson/ChapterText';
import { useAnnouncer } from '../../stores/announcer';
import { expectNoAxeViolations } from '../../test/axe';
import { fakeFetch } from '../../test/fixtures';

const options = {
  enabled: true,
  ocr_languages: ['eng', 'hin'],
  translation: true,
  max_upload_bytes: 1e6,
};
const queued: UploadJobStatus = {
  job_id: 'job1',
  status: 'queued',
  stage: 'queued',
  current_page: 0,
  total_pages: 1,
  ocr_pages: 0,
  message: 'Queued 1 page(s)...',
};
const done: UploadJobStatus = {
  ...queued,
  status: 'done',
  stage: 'done',
  current_page: 1,
  message: 'Ready (1 pages, 1 OCR). Translated 1 passage(s) to English.',
  chapter_id: 9,
};
const mine: ChapterSummary = {
  id: 9,
  subject: 'My documents',
  title: 'hindi-page',
  created_at: '2026-12-12T00:00:00+00:00',
};

function documentsFetch() {
  let uploaded = false;
  const base = fakeFetch({
    '/api/student/documents/options': options,
    '/api/student/documents/jobs/job1': done,
  });
  return vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url === '/api/student/documents') {
      if (init?.method === 'POST') uploaded = true;
      const body = init?.method === 'POST' ? queued : uploaded ? [mine] : [];
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
    }
    return base(input, init);
  });
}

describe('My documents', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('uploads a file, announces progress and lists the document', async () => {
    const fetchMock = documentsFetch();
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();
    render(
      <RouterProvider
        router={createMemoryRouter(routes, { initialEntries: ['/learn/documents'] })}
      />,
    );
    expect(await screen.findByRole('heading', { level: 1, name: 'My documents' })).toBeVisible();
    expect(await screen.findByText('No documents yet.')).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Upload' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Choose a file to upload.');

    await user.upload(
      screen.getByLabelText('File'),
      new File(['%PDF-1.4'], 'hindi-page.pdf', { type: 'application/pdf' }),
    );
    await user.selectOptions(screen.getByLabelText('Document language'), 'Hindi');
    await user.click(screen.getByRole('button', { name: 'Upload' }));

    expect(
      await screen.findByRole('link', { name: 'Open the document' }, { timeout: 3000 }),
    ).toHaveAttribute('href', '/learn/9');
    expect(useAnnouncer.getState().message).toMatch(/Translated 1 passage/);
    const sent = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST')?.[1]?.body;
    expect(sent instanceof FormData && sent.get('language')).toBe('hin');
    expect(
      await screen.findByRole('button', { name: /^Delete\s?hindi-page$/ }, { timeout: 3000 }),
    ).toBeInTheDocument();
    await expectNoAxeViolations();
  });

  it('says uploads need the school server when it cannot be reached', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('offline'))),
    );
    render(
      <RouterProvider
        router={createMemoryRouter(routes, { initialEntries: ['/learn/documents'] })}
      />,
    );
    expect(
      await screen.findByText('Reconnect to the school server to upload documents.'),
    ).toBeVisible();
  });
});

describe('Machine-translated text', () => {
  it('keeps the original one click away, labelled and in its language', async () => {
    const chunk: Chunk = {
      id: 1,
      source: 'pdf',
      page: 1,
      text: 'If resistance is 4 Ω, the voltage is V.',
      original: 'यदि प्रतिरोध 4 Ω है, तो वोल्टेज 8 V होगा।',
      original_lang: 'Hindi',
      needs_review: true,
    };
    const user = userEvent.setup();
    render(<ChapterText chunks={[chunk]} />);
    await user.click(screen.getByText('Show original (Hindi)'));
    const original = screen.getByText(chunk.original ?? '');
    expect(original).toBeVisible();
    expect(original).toHaveAttribute('lang', 'hi');
    expect(
      screen.getByText(/Machine-translated by local AI — check important facts/),
    ).toHaveTextContent('A number, unit or formula may have changed in translation.');
    await expectNoAxeViolations();
  });
});

describe('Cloud translation label', () => {
  it('names Groq when the cloud model translated the text', async () => {
    const chunk: Chunk = {
      id: 2,
      source: 'notes',
      page: null,
      text: 'Resistance is 4 Ω.',
      original: 'प्रतिरोध 4 Ω है।',
      original_lang: 'Hindi',
      translated_by: 'Cloud · online (Groq)',
    };
    const user = userEvent.setup();
    render(<ChapterText chunks={[chunk]} />);
    await user.click(screen.getByText('Show original (Hindi)'));
    expect(
      screen.getByText(
        'Machine-translated by Cloud · online (Groq) — check important facts against the original.',
      ),
    ).toBeVisible();
  });
});
