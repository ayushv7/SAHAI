import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAnnouncer } from '../../stores/announcer';
import { useProfile } from '../../stores/settings';
import { decideSupports } from '../alo';
import type { SpeechEngine } from './engine';
import { describeElement, narrationTarget } from './pointerNarration';
import { DWELL_MS, THROTTLE_MS, usePointerNarration } from './usePointerNarration';

function fragment(html: string): HTMLElement {
  const root = document.createElement('div');
  root.innerHTML = html;
  document.body.append(root);
  return root;
}

describe('narrationTarget and describeElement', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('names role, name and state', () => {
    const root = fragment(`
      <button aria-pressed="true"><span id="s">Take the quiz</span></button>
      <h2>Ohm's law</h2>
      <nav aria-label="Main"><a href="/d" aria-current="page">Diagrams</a></nav>
      <section aria-label="Ask about this chapter"><div id="inner">x</div></section>
      <input type="checkbox" aria-label="Large text" checked disabled>`);
    const say = (sel: string) => {
      const target = narrationTarget(root.querySelector(sel));
      return target ? describeElement(target).text : null;
    };
    expect(say('#s')).toBe('Button, Take the quiz, pressed');
    expect(say('h2')).toBe("Heading level 2, Ohm's law");
    expect(say('a')).toBe('Link, Diagrams, current page');
    expect(say('#inner')).toBe('Region, Ask about this chapter');
    expect(say('input')).toBe('Checkbox, Large text, checked, disabled');
  });

  it('reads the first sentence of a long paragraph and keeps the rest', () => {
    const long = `Current only flows in a closed loop. ${'More detail follows here. '.repeat(10)}`;
    const root = fragment(`<p>${long}</p>`);
    const result = describeElement(narrationTarget(root.querySelector('p')) as Element);
    expect(result.text).toBe(
      'Paragraph: Current only flows in a closed loop. Press Enter to read more.',
    );
    expect(result.more).toContain('More detail follows here.');
  });

  it('skips hidden content but lets a component speak for itself', () => {
    const root = fragment(`
      <main><div aria-hidden="true"><span id="h">decor</span>
      <svg><g data-narration="Unverified label. Ammeter."><circle id="c"/></g></svg></div></main>`);
    expect(narrationTarget(root.querySelector('#h'))?.tagName).toBe('MAIN');
    expect(describeElement(narrationTarget(root.querySelector('#c')) as Element).text).toBe(
      'Unverified label. Ammeter.',
    );
  });

  it('is on for the Non-visual pathway only, and off without speech', () => {
    const base = {
      mastery: null,
      connectivity: { internet: true, server: true },
      device: {
        speechSynthesis: true,
        speechRecognition: false,
        reducedMotion: false,
        narrowScreen: false,
      },
      overrides: {},
    };
    const on = (input: Parameters<typeof decideSupports>[0]) =>
      decideSupports(input).find((s) => s.id === 'pointer-narration')?.on;
    expect(on({ ...base, pathways: ['non-visual'] })).toBe(true);
    expect(on({ ...base, pathways: ['reading'] })).toBe(false);
    expect(
      on({ ...base, pathways: ['non-visual'], device: { ...base.device, speechSynthesis: false } }),
    ).toBe(false);
  });
});

describe('usePointerNarration', () => {
  const spoken: string[] = [];
  const engine: SpeechEngine = {
    supported: true,
    voices: () => [],
    onVoicesChanged: () => () => undefined,
    speak: (text) => {
      spoken.push(text);
    },
    pause: () => undefined,
    resume: () => undefined,
    cancel: vi.fn(),
  };
  function Harness() {
    usePointerNarration(engine);
    return (
      <main>
        <h1>Home</h1>
        <button type="button">Take the quiz</button>
      </main>
    );
  }
  const hover = (el: Element) => {
    act(() => {
      el.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }));
    });
  };

  beforeEach(() => {
    spoken.length = 0;
    vi.useFakeTimers();
    vi.stubGlobal('speechSynthesis', {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('says nothing when off', () => {
    const { getByRole } = render(<Harness />);
    hover(getByRole('button'));
    act(() => {
      vi.advanceTimersByTime(DWELL_MS * 2);
    });
    expect(spoken).toEqual([]);
  });

  it('speaks once per element after the dwell, throttles and silences on Escape', () => {
    useProfile.setState({ pathways: ['non-visual'] });
    const { getByRole } = render(<Harness />);
    const button = getByRole('button');
    hover(button);
    // A move within the throttle window waits, then the place the pointer stopped wins.
    act(() => {
      vi.advanceTimersByTime(THROTTLE_MS / 3);
    });
    hover(getByRole('heading'));
    act(() => {
      vi.advanceTimersByTime(THROTTLE_MS);
    });
    expect(spoken).toEqual([]);
    act(() => {
      vi.advanceTimersByTime(DWELL_MS);
    });
    expect(spoken).toEqual(['Heading level 1, Home']);
    act(() => {
      vi.advanceTimersByTime(THROTTLE_MS);
    });
    hover(button);
    act(() => {
      vi.advanceTimersByTime(DWELL_MS);
    });
    expect(spoken).toEqual(['Heading level 1, Home', 'Button, Take the quiz']);

    // The same element again is not repeated.
    act(() => {
      vi.advanceTimersByTime(THROTTLE_MS);
    });
    hover(button);
    act(() => {
      vi.advanceTimersByTime(DWELL_MS);
    });
    expect(spoken).toHaveLength(2);

    // Escape during the dwell silences the next element.
    hover(getByRole('heading'));
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    act(() => {
      vi.advanceTimersByTime(DWELL_MS);
    });
    expect(spoken).toHaveLength(2);
    expect(engine.cancel).toHaveBeenCalled();
  });

  it('Alt+Shift+P toggles the setting and announces it', () => {
    render(<Harness />);
    act(() => {
      document.dispatchEvent(
        new KeyboardEvent('keydown', { code: 'KeyP', altKey: true, shiftKey: true }),
      );
    });
    expect(useProfile.getState().overrides['pointer-narration']).toBe(true);
    expect(useAnnouncer.getState().message).toBe('Pointer narration on.');
  });
});
