import {
  Fragment,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { resize, restoreSizes } from './resize';

export interface Pane {
  label: string;
  node: ReactNode;
}

interface ResizablePanesProps {
  panes: Pane[];
  /** Percentages adding up to 100. */
  defaults: number[];
  storageKey: string;
  min?: number;
}

const STEP = 2;

/**
 * Side-by-side panes on wide screens (stacked on narrow ones). Each divider is a focusable
 * separator: arrow keys move it, Home/End jump to the limits, or drag it with a pointer.
 */
export function ResizablePanes({ panes, defaults, storageKey, min = 18 }: ResizablePanesProps) {
  const id = useId();
  const container = useRef<HTMLDivElement>(null);
  const [sizes, setSizes] = useState(() =>
    restoreSizes(localStorage.getItem(storageKey), defaults),
  );

  const commit = (next: number[]) => {
    setSizes(next);
    localStorage.setItem(storageKey, JSON.stringify(next));
  };

  const onKeyDown = (index: number) => (event: KeyboardEvent<HTMLDivElement>) => {
    const pair = (sizes[index] ?? 0) + (sizes[index + 1] ?? 0);
    const deltas: Record<string, number> = {
      ArrowLeft: -STEP,
      ArrowRight: STEP,
      Home: -pair,
      End: pair,
    };
    const delta = deltas[event.key];
    if (delta === undefined) return;
    event.preventDefault();
    commit(resize(sizes, index, delta, min));
  };

  const onPointerDown = (index: number) => (event: PointerEvent<HTMLDivElement>) => {
    const width = container.current?.getBoundingClientRect().width ?? 0;
    if (width === 0) return;
    const startX = event.clientX;
    const start = sizes;
    const target = event.currentTarget;
    target.setPointerCapture(event.pointerId);
    const move = (e: globalThis.PointerEvent) => {
      commit(resize(start, index, ((e.clientX - startX) / width) * 100, min));
    };
    const up = () => {
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', up);
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', up);
  };

  const columns = sizes.map((s) => `minmax(0, ${s}fr)`).join(' 12px ');

  return (
    <div className="panes" ref={container} style={{ '--panes-cols': columns } as CSSProperties}>
      {panes.map((pane, i) => (
        <Fragment key={pane.label}>
          {i > 0 && (
            // A focusable separator is an interactive widget in ARIA 1.2 (window splitter pattern).
            // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
            <div
              className="panes__divider"
              role="separator"
              aria-orientation="vertical"
              aria-label={`Resize ${panes[i - 1]?.label ?? ''} and ${pane.label}`}
              aria-controls={`${id}-pane-${i - 1}`}
              aria-valuenow={sizes[i - 1]}
              aria-valuemin={min}
              aria-valuemax={(sizes[i - 1] ?? 0) + (sizes[i] ?? 0) - min}
              // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
              tabIndex={0}
              onKeyDown={onKeyDown(i - 1)}
              onPointerDown={onPointerDown(i - 1)}
            />
          )}
          <div className="panes__pane" id={`${id}-pane-${i}`}>
            {pane.node}
          </div>
        </Fragment>
      ))}
    </div>
  );
}
