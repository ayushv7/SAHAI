/** Pointer narration: what to say for the element under a mouse, pen or finger. Pure DOM reads. */
import { computeAccessibleName, getRole } from 'dom-accessibility-api';

/** Elements worth naming, nearest first. `data-narration` lets a component (DiagramVoice) speak for itself. */
const MEANINGFUL = [
  '[data-narration]',
  'a[href]',
  'button',
  'input',
  'select',
  'textarea',
  'summary',
  '[role="button"]',
  '[role="link"]',
  '[role="tab"]',
  '[role="checkbox"]',
  '[role="radio"]',
  '[role="switch"]',
  '[role="menuitem"]',
  '[role="option"]',
  '[role="slider"]',
  '[role="application"]',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'img[alt]:not([alt=""])',
  'td',
  'th',
  'li',
  'p',
  'main',
  'nav',
  'aside',
  'header',
  'footer',
  'section[aria-label]',
  'section[aria-labelledby]',
  '[role="region"]',
].join(',');

const ROLE_WORDS: Record<string, string> = {
  button: 'Button',
  link: 'Link',
  textbox: 'Text field',
  searchbox: 'Search field',
  combobox: 'Drop-down',
  checkbox: 'Checkbox',
  radio: 'Radio button',
  switch: 'Switch',
  tab: 'Tab',
  menuitem: 'Menu item',
  option: 'Option',
  slider: 'Slider',
  img: 'Image',
  cell: 'Cell',
  columnheader: 'Column header',
  rowheader: 'Row header',
  listitem: 'List item',
  main: 'Main content',
  navigation: 'Navigation',
  complementary: 'Side panel',
  banner: 'Header',
  contentinfo: 'Footer',
  region: 'Region',
  application: 'Interactive area',
};

const LONG_TEXT = 160;

export interface Narration {
  text: string;
  /** The full text when `text` was cut to its first sentence. */
  more: string | null;
}

/** The nearest meaningful element, or null. Content hidden from assistive tech is skipped. */
export function narrationTarget(start: Element | null): Element | null {
  const el = start?.closest(MEANINGFUL) ?? null;
  if (!el) return null;
  if (el.hasAttribute('data-narration')) return el;
  if (el.closest('[aria-hidden="true"], [hidden], [inert]'))
    return narrationTarget(el.parentElement);
  return el;
}

function states(el: Element): string[] {
  const out: string[] = [];
  const attr = (name: string) => el.getAttribute(name);
  if (attr('aria-pressed') === 'true') out.push('pressed');
  if (attr('aria-expanded') === 'true') out.push('expanded');
  if (attr('aria-expanded') === 'false') out.push('collapsed');
  const checked =
    el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')
      ? el.checked
      : attr('aria-checked') === 'true';
  if (checked) out.push('checked');
  if ((el as HTMLButtonElement).disabled || attr('aria-disabled') === 'true') out.push('disabled');
  const current = attr('aria-current');
  if (current === 'page') out.push('current page');
  else if (current && current !== 'false') out.push('current');
  return out;
}

function firstSentence(text: string): string {
  const match = /^.+?[.!?](\s|$)/.exec(text);
  return (match ? match[0] : text.slice(0, LONG_TEXT)).trim();
}

/** "Role, name, states". Paragraphs read their text; long ones only the first sentence. */
export function describeElement(el: Element): Narration {
  const own = el.getAttribute('data-narration');
  if (own) return { text: own, more: null };

  const tag = el.tagName.toLowerCase();
  const role = getRole(el) ?? '';
  if (tag === 'p' || tag === 'li') {
    const full = el.textContent.replace(/\s+/g, ' ').trim();
    const word = tag === 'li' ? 'List item' : 'Paragraph';
    if (full.length <= LONG_TEXT) return { text: `${word}: ${full}`, more: null };
    return {
      text: `${word}: ${firstSentence(full)} Press Enter to read more.`,
      more: full,
    };
  }

  const name = computeAccessibleName(el).trim();
  let word = ROLE_WORDS[role] ?? (role ? role.charAt(0).toUpperCase() + role.slice(1) : 'Item');
  if (role === 'heading') {
    const level = el.getAttribute('aria-level') ?? /^h([1-6])$/.exec(tag)?.[1] ?? '2';
    word = `Heading level ${level}`;
  }
  const text = [word, name, ...states(el)].filter(Boolean).join(', ');
  return { text, more: null };
}
