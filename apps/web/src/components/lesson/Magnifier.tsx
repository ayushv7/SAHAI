import { useEffect, useMemo, useState } from 'react';
import type { Chunk } from '@saha/shared';
import { chapterSections, chunkAnchor } from './chapterSections';

/**
 * VisionAdapt magnifier: the paragraph you point at (or step to) shown much larger in a lens,
 * while the page stays where it is and marks that paragraph, so you never lose your place.
 */
export function Magnifier({ chunks, containerId }: { chunks: Chunk[]; containerId: string }) {
  const reading = useMemo(() => chapterSections(chunks).flatMap((s) => s.chunks), [chunks]);
  const [enabled, setEnabled] = useState(true);
  const [index, setIndex] = useState(0);
  const [scale, setScale] = useState<1.5 | 2>(2);
  const current = reading[index];

  // Follow the pointer over the lesson text.
  useEffect(() => {
    const container = document.getElementById(containerId);
    if (!enabled || !container) return;
    const onOver = (event: MouseEvent) => {
      const target = event.target instanceof Element ? event.target.closest('.chunk') : null;
      const found = target ? reading.findIndex((c) => chunkAnchor(c) === target.id) : -1;
      if (found >= 0) setIndex(found);
    };
    container.addEventListener('mouseover', onOver);
    return () => {
      container.removeEventListener('mouseover', onOver);
    };
  }, [enabled, containerId, reading]);

  // Mark the magnified paragraph in the page.
  useEffect(() => {
    if (!enabled || !current) return;
    const el = document.getElementById(chunkAnchor(current));
    el?.setAttribute('data-lens', 'true');
    return () => el?.removeAttribute('data-lens');
  }, [enabled, current]);

  return (
    <div className={scale === 1.5 ? 'magnifier magnifier--15' : 'magnifier'}>
      <div className="button-row">
        <button
          type="button"
          className="chip chip--mode"
          aria-pressed={enabled}
          onClick={() => {
            setEnabled(!enabled);
          }}
        >
          Magnifier
        </button>
        {enabled && (
          <>
            <button
              type="button"
              className="chip chip--mode"
              aria-pressed={scale === 1.5}
              onClick={() => {
                setScale(1.5);
              }}
            >
              1.5× lens
            </button>
            <button
              type="button"
              className="chip chip--mode"
              aria-pressed={scale === 2}
              onClick={() => {
                setScale(2);
              }}
            >
              2× lens
            </button>
            <button
              type="button"
              className="button button--secondary button--compact"
              aria-disabled={index === 0}
              onClick={() => {
                if (index > 0) setIndex(index - 1);
              }}
            >
              Previous paragraph
            </button>
            <button
              type="button"
              className="button button--secondary button--compact"
              aria-disabled={index >= reading.length - 1}
              onClick={() => {
                if (index < reading.length - 1) setIndex(index + 1);
              }}
            >
              Next paragraph
            </button>
          </>
        )}
      </div>
      {enabled && current && (
        <section className="magnifier__lens" aria-label="Magnified paragraph">
          <p className="magnifier__where">
            {current.source === 'notes' ? 'Teacher notes' : `Page ${current.page ?? '?'}`} ·
            paragraph {index + 1} of {reading.length}
          </p>
          <p className="magnifier__text">{current.text}</p>
        </section>
      )}
    </div>
  );
}
