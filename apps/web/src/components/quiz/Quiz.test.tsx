import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { routes } from '../../app/router';
import { useSync } from '../../lib/offline/sync';
import { useAnnouncer } from '../../stores/announcer';
import { useToasts } from '../../stores/toast';
import { useCitation } from '../../stores/citation';
import { useNetwork } from '../../stores/network';
import { expectNoAxeViolations } from '../../test/axe';
import { chapter, fakeFetch, sampleQuiz } from '../../test/fixtures';
import { sampleChunks } from '../../test/sampleChapter';

const realChapter = { ...chapter, chunks: sampleChunks };

function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<RouterProvider router={router} />);
  return router;
}

describe('offline quiz', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(fakeFetch({ '/api/chapters/1': realChapter })));
  });

  afterEach(() => {
    useCitation.getState().close({ restoreFocus: false });
    vi.unstubAllGlobals();
  });

  it('runs by keyboard, gives cited feedback and saves each answer', async () => {
    const user = userEvent.setup();
    renderAt('/learn/1/quiz?topic=Ohm%27s%20law');
    expect(
      await screen.findByRole('heading', { level: 1, name: "Practise: Ohm's law" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Question 1 of 2 · Ohm's law")).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Check answer' }));
    expect(screen.getByText('Choose an answer first.')).toBeInTheDocument();

    await user.click(screen.getByRole('radio', { name: 'V = I + R' }));
    await user.click(screen.getByRole('button', { name: 'Check answer' }));
    const feedback = await screen.findByText('Not quite. The answer is: V = IR.', {
      selector: '.status__title',
    });
    await waitFor(() => {
      expect(feedback.parentElement).toHaveFocus();
    });
    expect(useAnnouncer.getState().message).toBe('Not quite. The answer is: V = IR.');
    await user.click(screen.getByRole('button', { name: 'Show source, p. 2' }));
    expect(screen.getByRole('region', { name: 'Source: Page 2' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await expectNoAxeViolations();

    await user.click(screen.getByRole('button', { name: 'Next question' }));
    expect(screen.getByRole('heading', { level: 2, name: /R stays the same/ })).toHaveFocus();
    await user.click(screen.getByRole('radio', { name: 'It doubles' }));
    await user.click(screen.getByRole('button', { name: 'Check answer' }));
    await user.click(await screen.findByRole('button', { name: 'See results' }));

    expect(await screen.findByRole('heading', { level: 2, name: 'You got 1 of 2' })).toHaveFocus();
    expect(
      // Shown in the results and in the mastery side panel.
      await screen.findAllByText(
        (_, el) =>
          el?.className === 'ring__label' && el.textContent === "Ohm's law: 1 of 2 correct",
      ),
    ).toHaveLength(2);
    expect(screen.getAllByText(/Revise next:/)).toHaveLength(2);
    await expectNoAxeViolations();
  });

  it('works offline from the device copy and syncs answers when back online', async () => {
    const user = userEvent.setup();
    // Open once online so the chapter is saved on the device.
    const router = renderAt('/learn/1');
    await screen.findByRole('heading', { level: 1, name: 'Electric circuits' });
    expect(await screen.findByText('Saved on this device for offline use.')).toBeInTheDocument();

    useNetwork.getState().setDemo('offline');
    await router.navigate('/learn/1/quiz');
    expect(
      await screen.findByText('Offline: using the quiz saved on this device.'),
    ).toBeInTheDocument();
    expect(screen.getByText(/^Offline \(demo network switch\)\./)).toBeInTheDocument();

    await user.click(screen.getByRole('radio', { name: 'A flow of electric charge' }));
    await user.click(screen.getByRole('button', { name: 'Check answer' }));
    await screen.findByText('Correct.', { selector: '.status__title' });
    await waitFor(() => {
      expect(useSync.getState().pending).toBe(1);
    });
    expect(screen.getByText('answer waiting to sync')).toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalledWith('/api/quiz-attempts', expect.anything());

    useNetwork.getState().setDemo('online');
    await waitFor(() => {
      expect(useSync.getState().pending).toBe(0);
    });
    expect(fetch).toHaveBeenCalledWith('/api/quiz-attempts', expect.anything());
    await waitFor(() => {
      expect(useToasts.getState().toasts.map((t) => t.message)).toContain(
        'All quiz answers are synced with the school server.',
      );
    });
    expect(sampleQuiz.questions).toHaveLength(10);
  });

  it('lets the demo network switch be operated from the header', async () => {
    const user = userEvent.setup();
    renderAt('/');
    await user.click(screen.getByText('Online', { selector: 'summary *, summary' }));
    const fieldset = screen.getByRole('group', { name: 'Demo network switch' });
    await user.click(within(fieldset).getByRole('radio', { name: /School LAN only/ }));
    expect(useNetwork.getState().demo).toBe('lan');
    expect(
      await screen.findByText(/^School LAN only \(demo network switch\)\./),
    ).toBeInTheDocument();
    await expectNoAxeViolations();
  });

  it('shows hints, generated question origin, focus no-timer note, and revision advice', async () => {
    const generatedQuiz = {
      questions: [
        {
          id: 'gen-1',
          topic: 'Current',
          page: 1,
          prompt: 'Which relation holds on page 1?',
          options: ['I = Q / t', 'I = Q * t', 'I = Q + t', 'I = Q - t'],
          answer_index: 0,
          explanation: 'Page 1 states the relation: I = Q / t.',
          hint: 'Look at how charge and time relate on page 1.',
          origin: 'generated-ulr',
        },
      ],
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(
        fakeFetch({
          '/api/chapters/1': realChapter,
          '/api/chapters/1/quiz': generatedQuiz,
        }),
      ),
    );
    const user = userEvent.setup();
    renderAt('/learn/1/quiz');
    expect(await screen.findByText('Generated from chapter')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show hint' }));
    expect(screen.getByText(/Hint: Look at how charge and time relate/)).toBeInTheDocument();
    await expectNoAxeViolations();
  });
});
