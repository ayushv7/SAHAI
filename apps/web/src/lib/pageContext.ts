import type {
  PageAnchorInfo,
  PageControlInfo,
  PageHeadingInfo,
  VoicePageContext,
} from '@saha/shared';

export interface LivePageSnapshot {
  context: VoicePageContext;
  controlMap: Map<string, HTMLElement>;
  headingMap: Map<string, HTMLElement>;
  anchorMap: Map<string, HTMLElement>;
}

const STICKY_HEADER_OFFSET = 84;

function isElementHidden(el: HTMLElement): boolean {
  if (el.hidden || el.closest('[hidden]') !== null || el.getAttribute('aria-hidden') === 'true') {
    return true;
  }
  const closedDetails = el.closest('details:not([open])');
  if (closedDetails && el.tagName !== 'SUMMARY' && !el.closest('summary')) {
    return true;
  }
  const style = window.getComputedStyle(el);
  return style.display === 'none' || style.visibility === 'hidden';
}

function isInViewport(el: HTMLElement): boolean {
  const rect = el.getBoundingClientRect();
  const vh = window.innerHeight || document.documentElement.clientHeight || 800;
  if (rect.width === 0 && rect.height === 0) return true;
  return rect.bottom > 0 && rect.top < vh;
}

function cleanText(raw: string | null | undefined, maxLen = 150): string {
  return (raw ?? '').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function elementScrollCoords(
  el: HTMLElement,
  docHeight: number,
): { yPct: number; scrollY: number } {
  const rect = el.getBoundingClientRect();
  const absTop = Math.max(0, Math.round(rect.top + (window.scrollY || 0)));
  const safeDoc = Math.max(1, docHeight);
  const yPct = Math.round(Math.max(0, Math.min(100, (absTop / safeDoc) * 100)));
  const scrollY = Math.max(0, absTop - STICKY_HEADER_OFFSET);
  return { yPct, scrollY };
}

function ensureDomAnchorId(el: HTMLElement, fallbackPrefix: string, idx: number): string {
  if (el.id) return el.id;
  let candidate = `${fallbackPrefix}-${idx}`;
  let bump = 0;
  while (document.getElementById(candidate)) {
    bump += 1;
    candidate = `${fallbackPrefix}-${idx}-${bump}`;
  }
  el.id = candidate;
  return candidate;
}

function accessibleLabel(el: HTMLElement): string {
  const aria = cleanText(el.getAttribute('aria-label'));
  if (aria) return aria;
  if (el instanceof HTMLInputElement && (el.type === 'radio' || el.type === 'checkbox')) {
    const wrapped = el.closest('label');
    if (wrapped) return cleanText(wrapped.textContent);
    if (el.id) {
      const linked = document.querySelector<HTMLLabelElement>(`label[for="${CSS.escape(el.id)}"]`);
      if (linked) return cleanText(linked.textContent);
    }
  }
  return cleanText(el.textContent);
}

function controlKind(el: HTMLElement): PageControlInfo['kind'] {
  if (el.tagName === 'A') return 'link';
  if (el.tagName === 'SUMMARY') return 'summary';
  if (el.getAttribute('role') === 'tab') return 'tab';
  if (el instanceof HTMLInputElement) {
    if (el.type === 'radio') return 'radio';
    if (el.type === 'checkbox') return 'checkbox';
  }
  return 'button';
}

function controlState(el: HTMLElement): string {
  if (el instanceof HTMLInputElement && (el.type === 'radio' || el.type === 'checkbox')) {
    return el.checked ? 'checked' : 'unchecked';
  }
  const pressed = el.getAttribute('aria-pressed');
  if (pressed === 'true') return 'on';
  if (pressed === 'false') return 'off';
  const expanded = el.getAttribute('aria-expanded');
  if (expanded === 'true') return 'expanded';
  return '';
}

function findScrollableAncestor(el: HTMLElement): HTMLElement | null {
  let cur: HTMLElement | null = el.parentElement;
  while (cur && cur !== document.body && cur !== document.documentElement) {
    const style = window.getComputedStyle(cur);
    const oy = style.overflowY;
    if ((oy === 'auto' || oy === 'scroll') && cur.scrollHeight > cur.clientHeight + 8) {
      return cur;
    }
    cur = cur.parentElement;
  }
  return null;
}

function pulseScrolledTarget(el: HTMLElement) {
  document.querySelectorAll('.voice-scroll-target').forEach((prev) => {
    prev.classList.remove('voice-scroll-target');
  });
  el.classList.add('voice-scroll-target');
  window.setTimeout(() => {
    el.classList.remove('voice-scroll-target');
  }, 1900);
}

/**
 * Captures a real-time, structured snapshot of the entire current page:
 * URL, full document height, scroll progress, every section/diagram/card/control anchor with its
 * vertical scroll coordinates (y_pct, scroll_y) and DOM `#id` / `href` fragment, plus visible text.
 */
export function collectPageContext(currentPath: string): LivePageSnapshot {
  const controlMap = new Map<string, HTMLElement>();
  const headingMap = new Map<string, HTMLElement>();
  const anchorMap = new Map<string, HTMLElement>();

  const root: HTMLElement = document.getElementById('main') ?? document.body;
  const h1 = root.querySelector<HTMLElement>('h1');
  const pageTitle = cleanText(h1?.textContent ?? document.title, 180);

  const docHeight = Math.max(
    1,
    document.documentElement.scrollHeight || 0,
    document.body.scrollHeight || 0,
    window.innerHeight || 0,
  );
  const maxScroll = Math.max(1, docHeight - (window.innerHeight || 0));
  const scrollPct = Math.round(Math.max(0, Math.min(100, (window.scrollY / maxScroll) * 100)));

  const anchors: PageAnchorInfo[] = [];
  const seenAnchorEl = new Set<HTMLElement>();
  const seenAnchorId = new Set<string>();

  const registerAnchor = (
    el: HTMLElement,
    id: string,
    kind: PageAnchorInfo['kind'],
    label: string,
  ): PageAnchorInfo | null => {
    if (!label || seenAnchorId.has(id)) return null;
    const coords = elementScrollCoords(el, docHeight);
    seenAnchorEl.add(el);
    seenAnchorId.add(id);
    anchorMap.set(id, el);
    const entry: PageAnchorInfo = {
      id,
      href: `#${id}`,
      kind,
      label: cleanText(label, 140),
      y_pct: coords.yPct,
      scroll_y: coords.scrollY,
      in_view: isInViewport(el),
    };
    if (anchors.length < 68) anchors.push(entry);
    return entry;
  };

  // Top landmark anchor.
  registerAnchor(root, 'saha-top', 'landmark', `Top of ${pageTitle || 'page'}`);
  anchorMap.set(root.id || 'main', root);

  const headings: PageHeadingInfo[] = [];
  root.querySelectorAll<HTMLElement>('h1, h2, h3, h4').forEach((el, idx) => {
    if (headings.length >= 22 || isElementHidden(el)) return;
    if (el.closest('.voice-nav') || el.closest('.comfort-checkin')) return;
    const text = cleanText(el.textContent, 140);
    if (!text) return;
    const hid = ensureDomAnchorId(el, 'saha-heading', idx);
    const coords = elementScrollCoords(el, docHeight);
    headingMap.set(hid, el);
    headings.push({
      id: hid,
      level: Number(el.tagName.slice(1)) || 2,
      text,
      in_view: isInViewport(el),
      y_pct: coords.yPct,
      scroll_y: coords.scrollY,
      href: `#${hid}`,
    });
    registerAnchor(el, hid, 'heading', text);
  });

  // Figures, inline diagrams, section landmarks, and cards across the full document.
  root
    .querySelectorAll<HTMLElement>(
      'section, article, figure, .inline-diagram, .diagram-card, .card, form, [role="region"]',
    )
    .forEach((el, idx) => {
      if (anchors.length >= 52 || isElementHidden(el)) return;
      if (el.closest('.voice-nav') || el.closest('.comfort-checkin') || seenAnchorEl.has(el)) {
        return;
      }
      const isDiagram =
        el.classList.contains('inline-diagram') ||
        el.classList.contains('diagram-card') ||
        el.tagName === 'FIGURE';
      const label =
        cleanText(el.getAttribute('aria-label'), 120) ||
        cleanText(el.querySelector('h2, h3, h4, figcaption, strong, legend')?.textContent, 120) ||
        cleanText(el.textContent, 100);
      if (!label) return;
      const aid = ensureDomAnchorId(el, isDiagram ? 'saha-diagram' : 'saha-sec', idx);
      registerAnchor(el, aid, isDiagram ? 'diagram' : 'section', label);
    });

  const controls: PageControlInfo[] = [];
  const candidates = document.querySelectorAll<HTMLElement>(
    'main button, main a[href], main summary, main input[type="radio"], main input[type="checkbox"], main input[type="file"], main select, main [role="tab"], header .read-on-hover, footer a[href], footer button',
  );
  candidates.forEach((el, idx) => {
    if (controls.length >= 48) return;
    if (el.closest('.voice-nav') || el.closest('.comfort-checkin')) return;
    if (isElementHidden(el)) return;
    if (
      (el instanceof HTMLButtonElement || el instanceof HTMLInputElement) &&
      (el.disabled || el.getAttribute('aria-disabled') === 'true')
    ) {
      return;
    }
    const label = accessibleLabel(el);
    if (!label) return;
    const cid = ensureDomAnchorId(el, 'saha-ctrl', idx);
    const coords = elementScrollCoords(el, docHeight);
    controlMap.set(cid, el);
    anchorMap.set(cid, el);
    controls.push({
      id: cid,
      kind: controlKind(el),
      label,
      state: controlState(el),
      in_view: isInViewport(el),
      y_pct: coords.yPct,
      scroll_y: coords.scrollY,
      href: `#${cid}`,
    });
    if (anchors.length < 66 && !seenAnchorEl.has(el)) {
      registerAnchor(el, cid, 'control', label);
    }
  });

  // Footer / bottom landmark anchor so bottom jumps always have a concrete target element.
  const bottomEl =
    document.querySelector<HTMLElement>('footer') ??
    (root.lastElementChild instanceof HTMLElement ? root.lastElementChild : root);
  anchorMap.set('saha-bottom', bottomEl);
  if (!seenAnchorId.has('saha-bottom')) {
    const bottomCoords = elementScrollCoords(bottomEl, docHeight);
    anchors.push({
      id: 'saha-bottom',
      href: '#saha-bottom',
      kind: 'landmark',
      label: 'Bottom of page & footer',
      y_pct: Math.max(bottomCoords.yPct, 95),
      scroll_y: Math.max(0, docHeight - (window.innerHeight || 720)),
      in_view: isInViewport(bottomEl),
    });
  }

  const textChunks: string[] = [];
  let charBudget = 0;
  const textEls = root.querySelectorAll<HTMLElement>(
    'h1, h2, h3, .chunk, .docx-page__para, .inline-diagram, .diagram-card__summary, .diagram-card__how, p.lede',
  );
  for (const el of textEls) {
    if (charBudget >= 1400) break;
    if (isElementHidden(el)) continue;
    if (textEls.length > 6 && !isInViewport(el) && charBudget > 300) continue;
    const txt = cleanText(el.textContent, 260);
    if (!txt) continue;
    textChunks.push(txt);
    charBudget += txt.length + 1;
  }

  return {
    context: {
      url: currentPath,
      page_title: pageTitle,
      scroll_pct: scrollPct,
      doc_height: docHeight,
      headings,
      controls,
      anchors,
      visible_text: textChunks.join('\n').slice(0, 1400),
    },
    controlMap,
    headingMap,
    anchorMap,
  };
}

export function performScrollAction({
  direction,
  headingId,
  elementId,
  scrollPctTarget,
  headingMap,
  anchorMap,
  controlMap,
  reducedMotion,
}: {
  direction?: 'down' | 'up' | 'top' | 'bottom' | null;
  headingId?: string | null;
  elementId?: string | null;
  scrollPctTarget?: number | null;
  headingMap: Map<string, HTMLElement>;
  anchorMap?: Map<string, HTMLElement>;
  controlMap?: Map<string, HTMLElement>;
  reducedMotion: boolean;
}): { scrolledTo?: string } {
  const behavior: ScrollBehavior = reducedMotion ? 'auto' : 'smooth';
  const vh = window.innerHeight || document.documentElement.clientHeight || 720;
  const docHeight = Math.max(
    document.documentElement.scrollHeight || 0,
    document.body.scrollHeight || 0,
    vh,
  );
  const maxScroll = Math.max(0, docHeight - vh);

  const rawId = (elementId || headingId || '').replace(/^#/, '');
  if (rawId === 'saha-top' && typeof window.scrollTo === 'function') {
    window.scrollTo({ top: 0, behavior });
    return { scrolledTo: '#saha-top' };
  }
  if (rawId === 'saha-bottom' && typeof window.scrollTo === 'function') {
    window.scrollTo({ top: docHeight, behavior });
    return { scrolledTo: '#saha-bottom' };
  }

  if (rawId) {
    const target =
      anchorMap?.get(rawId) ??
      headingMap.get(rawId) ??
      controlMap?.get(rawId) ??
      document.getElementById(rawId);
    if (target) {
      const container = findScrollableAncestor(target);
      if (container && typeof container.scrollTo === 'function') {
        const cRect = container.getBoundingClientRect();
        const tRect = target.getBoundingClientRect();
        const innerY = Math.max(0, Math.round(container.scrollTop + (tRect.top - cRect.top) - 24));
        container.scrollTo({ top: innerY, behavior });
      }
      const rect = target.getBoundingClientRect();
      const hasLayout = docHeight > vh || rect.top !== 0 || rect.bottom !== 0;
      if (hasLayout && typeof window.scrollTo === 'function' && maxScroll > 0) {
        const targetY = Math.max(
          0,
          Math.min(maxScroll, Math.round(rect.top + (window.scrollY || 0) - STICKY_HEADER_OFFSET)),
        );
        window.scrollTo({ top: targetY, behavior });
      } else if (typeof target.scrollIntoView === 'function') {
        target.scrollIntoView({ block: 'start', behavior });
      }
      pulseScrolledTarget(target);
      return { scrolledTo: `#${target.id || rawId}` };
    }
  }

  if (typeof scrollPctTarget === 'number' && Number.isFinite(scrollPctTarget)) {
    const clamped = Math.max(0, Math.min(100, scrollPctTarget));
    if (typeof window.scrollTo === 'function') {
      const targetY = clamped >= 99 ? docHeight : Math.round((clamped / 100) * maxScroll);
      window.scrollTo({ top: targetY, behavior });
      return {};
    }
  }

  const step = Math.round(vh * 0.72);
  if (direction === 'top' && typeof window.scrollTo === 'function') {
    window.scrollTo({ top: 0, behavior });
    return { scrolledTo: '#saha-top' };
  }
  if (direction === 'bottom' && typeof window.scrollTo === 'function') {
    window.scrollTo({ top: docHeight, behavior });
    return { scrolledTo: '#saha-bottom' };
  }
  if (direction === 'up' && typeof window.scrollBy === 'function') {
    window.scrollBy({ top: -step, behavior });
  } else if (typeof window.scrollBy === 'function') {
    window.scrollBy({ top: step, behavior });
  }
  return {};
}
