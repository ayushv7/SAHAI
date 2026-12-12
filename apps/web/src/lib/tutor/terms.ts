/** Turns text into comparable search terms: lower case, no stop words, light plural stemming. */

const STOP_WORDS = new Set(
  (
    'a an and are as at be by can do does for from how i if in into is it its me of on or so ' +
    'tell that the their then there these this to was we what whats when where which who why ' +
    'will with you your mean means explain define state'
  ).split(' '),
);

/** Words that end in -s but are not plurals. */
const INVARIANT = new Set(
  'series species physics mathematics economics always gas lens bus plus minus thus perhaps'.split(
    ' ',
  ),
);

export function stem(term: string): string {
  if (INVARIANT.has(term)) return term;
  if (term.length > 4 && term.endsWith('ies')) return `${term.slice(0, -3)}y`;
  if (term.length > 4 && /(ches|shes|xes|sses)$/.test(term)) return term.slice(0, -2);
  if (term.length > 3 && term.endsWith('s') && !term.endsWith('ss')) return term.slice(0, -1);
  return term;
}

/** Returns null for stop words, which is what MiniSearch's processTerm expects. */
export function processTerm(term: string): string | null {
  const lower = term.toLowerCase().replace(/['’]s$/, '');
  if (!lower || STOP_WORDS.has(lower)) return null;
  return stem(lower);
}

export function terms(text: string): string[] {
  return text
    .split(/[^\p{L}\p{N}'’]+/u)
    .map(processTerm)
    .filter((t): t is string => t !== null);
}
