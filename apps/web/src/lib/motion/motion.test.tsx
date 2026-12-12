import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MotionGlobalConfig } from 'motion/react';
import { describe, expect, it } from 'vitest';
import { motionLevel, seconds, DURATION } from '.';
import { MotionProvider } from './MotionProvider';
import { resize, restoreSizes } from '../../components/layout/resize';
import { ResizablePanes } from '../../components/layout/ResizablePanes';
import { useProfile } from '../../stores/settings';
import { useToasts } from '../../stores/toast';

describe('motion level', () => {
  it('follows the learner’s setting first, then ALO', () => {
    expect(motionLevel('auto', false)).toBe('full');
    expect(motionLevel('auto', true)).toBe('off');
    expect(motionLevel('full', true)).toBe('full');
    expect(motionLevel('reduced', false)).toBe('reduced');
    expect(motionLevel('off', false)).toBe('off');
  });

  it('makes Off instant and keeps durations otherwise', () => {
    expect(seconds('off', DURATION.lg)).toBe(0);
    expect(seconds('reduced', DURATION.md)).toBe(0.32);
  });

  it.each([
    ['off', 'off', true],
    ['reduced', 'reduced', false],
    ['full', 'full', false],
  ] as const)(
    'Motion %s: <html data-motion> and motion’s instant mode',
    (setting, level, instant) => {
      useProfile.setState({ motion: setting });
      render(
        <MotionProvider>
          <p>content</p>
        </MotionProvider>,
      );
      expect(document.documentElement.dataset.motion).toBe(level);
      expect(MotionGlobalConfig.instantAnimations).toBe(instant);
    },
  );

  it('turns motion off automatically for the Focus & sensory pathway', () => {
    useProfile.setState({ motion: 'auto', pathways: ['focus'] });
    render(
      <MotionProvider>
        <p>content</p>
      </MotionProvider>,
    );
    expect(document.documentElement.dataset.motion).toBe('off');
  });
});

describe('resizable panes', () => {
  it('moves a divider within limits and keeps the total', () => {
    expect(resize([50, 30, 20], 0, 10, 18)).toEqual([60, 20, 20]);
    expect(resize([50, 30, 20], 0, 30, 18)).toEqual([62, 18, 20]);
    expect(resize([50, 30, 20], 1, -50, 18)).toEqual([50, 18, 32]);
  });

  it('restores saved sizes only when they fit', () => {
    expect(restoreSizes('[40,40,20]', [50, 30, 20])).toEqual([40, 40, 20]);
    expect(restoreSizes('[90,10]', [50, 30, 20])).toEqual([50, 30, 20]);
    expect(restoreSizes('not json', [50, 30, 20])).toEqual([50, 30, 20]);
  });

  it('resizes with the keyboard on a labelled separator and remembers it', async () => {
    const user = userEvent.setup();
    render(
      <ResizablePanes
        storageKey="test.panes"
        defaults={[50, 30, 20]}
        panes={[
          { label: 'lesson', node: <p>Lesson</p> },
          { label: 'tutor', node: <p>Tutor</p> },
          { label: 'files', node: <p>Files</p> },
        ]}
      />,
    );
    const divider = screen.getByRole('separator', { name: 'Resize lesson and tutor' });
    expect(divider).toHaveAttribute('aria-valuenow', '50');
    divider.focus();
    await user.keyboard('{ArrowRight}{ArrowRight}');
    expect(divider).toHaveAttribute('aria-valuenow', '54');
    await user.keyboard('{End}');
    expect(divider).toHaveAttribute('aria-valuenow', '62');
    expect(localStorage.getItem('test.panes')).toBe('[62,18,20]');
  });
});

describe('toasts', () => {
  it('keeps the three newest and can be dismissed', () => {
    const { show, dismiss } = useToasts.getState();
    for (const m of ['a', 'b', 'c', 'd']) show(m);
    const toasts = useToasts.getState().toasts;
    expect(toasts.map((t) => t.message)).toEqual(['b', 'c', 'd']);
    dismiss(toasts[0]?.id ?? 0);
    expect(useToasts.getState().toasts).toHaveLength(2);
  });
});
