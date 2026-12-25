// Looks up which Chrome version was the first to understand something.
import { readFileSync } from 'node:fs';

const data = JSON.parse(readFileSync(new URL('./data.json', import.meta.url), 'utf8'));
const get = (table, key) => (Object.hasOwn(table, key) ? table[key] : undefined);

export const since = {
  // The table counts the old name grid-gap; the plain names came with 66.
  property: (name) => (/^(gap|row-gap|column-gap)$/.test(name) ? 66 : get(data.css.properties, name)),
  value: (property, value) => get(data.css.values, `${property}:${value}`),
  atRule: (name) => get(data.css.atRules, name),
  cssFunction: (name) => ({ min: 79, max: 79, clamp: 79, env: 69, constant: undefined })[name] ?? get(data.css.functions, name),
  selector: (name) => get(data.css.selectors, name),
  global: (name) => get(data.globals, name),
  member: (name) => get(data.members, name),
};

/**
 * Turns a script error into the missing built-in behind it, when there is one.
 * @returns {{ name: string, since: number } | null}
 */
export function missingBuiltIn(message, chrome) {
  let m = /(?:^|\s)([A-Za-z_$][\w$]*) is not defined/.exec(message);
  if (m) { const n = since.global(m[1]); return n > chrome ? { name: m[1], since: n } : null; }
  m = /([\w$.\][()"'… ]*?)([A-Za-z_$][\w$]*) is not a (?:function|constructor)/.exec(message);
  if (!m) return null;
  const owner = /([A-Za-z_$][\w$]*)\.$/.exec(m[1])?.[1];
  const all = (since.member(m[2]) ?? []).filter(([, n]) => n > chrome);
  if (!all.length) { const n = !owner && since.global(m[2]); return n > chrome ? { name: m[2], since: n } : null; }
  const exact = all.find(([o]) => o === owner);
  if (exact) return { name: `${owner}.${m[2]}()`, since: exact[1] };
  // The error does not say what kind of thing it was called on, so name the kinds it could be.
  const kinds = [...new Set(all.map(([o]) => o))].filter((o) => o !== 'Symbol').slice(0, 3);
  return { name: `.${m[2]}() on ${kinds.join(' or ')}`, since: Math.min(...all.map(([, n]) => n)) };
}
