// Finds styles that the old engine ignores. The engine itself is asked; nothing is guessed from a table.
import postcss from 'postcss';
import { since } from './facts.js';

const VENDOR = /(^|[\s,(:])-(webkit|moz|ms|o|khtml)-|^_|^\*/;
const lineOf = (node) => node.source?.start?.line ?? 0;

/** Replaces var(--x, fallback) by its value. Returns null when a value is not known. */
export function fillVars(value, vars, depth = 0) {
  if (depth > 12) return null;
  const at = value.search(/\bvar\(/i);
  if (at < 0) return value;
  let open = 0, end = at + 3, comma = -1;
  for (; end < value.length; end++) {
    if (value[end] === '(') open += 1;
    else if (value[end] === ')') { open -= 1; if (!open) break; }
    else if (value[end] === ',' && open === 1 && comma < 0) comma = end;
  }
  if (end >= value.length) return null;
  const name = value.slice(at + 4, comma < 0 ? end : comma).trim();
  const known = vars.get(name) ?? (comma < 0 ? undefined : value.slice(comma + 1, end).trim());
  if (known === undefined) return null;
  return fillVars(value.slice(0, at) + known + value.slice(end + 1), vars, depth + 1);
}

/** Reads the style files and lists every question for the engine. */
export function readStyles(sheets) {
  const vars = new Map(), rules = [], unreadable = [];
  const roots = [];
  for (const { url, text } of sheets) {
    try { roots.push([url, postcss.parse(text)]); } catch (e) { unreadable.push({ url, message: e.reason ?? e.message }); }
  }
  for (const [, root] of roots) root.walkDecls(/^--/, (d) => { if (!vars.has(d.prop) || /:root|^html/.test(d.parent.selector ?? '')) vars.set(d.prop, d.value.trim()); });
  const atRules = [];
  for (const [url, root] of roots) {
    root.walkAtRules((a) => {
      const name = a.name.toLowerCase();
      if (since.atRule(name)) atRules.push({ url, line: lineOf(a), name, params: a.params, rules: countRules(a), block: Boolean(a.nodes) });
    });
    root.walkRules((r) => {
      const conditions = [];
      let nested = false, skip = false;
      for (let p = r.parent; p && p.type !== 'root'; p = p.parent) {
        if (p.type === 'rule') nested = true;
        else if (/keyframes$|^font-face$|^page$/i.test(p.name)) skip = true;
        else if (p.name === 'supports' || p.name === 'media') conditions.push([p.name, p.params]);
      }
      if (skip) return;
      rules.push({
        url, line: lineOf(r), selector: r.selector, nested, conditions,
        declarations: r.nodes.filter((d) => d.type === 'decl' && !d.prop.startsWith('--')).map((d) => ({ line: lineOf(d), prop: d.prop.toLowerCase(), value: d.value, filled: fillVars(d.value, vars), usesVar: /\bvar\(/i.test(d.value) })),
      });
    });
  }
  return { rules, atRules, unreadable };
}

function countRules(a) { let n = 0; a.walkRules?.(() => { n += 1; }); return n; }

/* Runs inside the old browser, so it is written in old JavaScript. */
/* eslint-disable no-var */
function askEngine(q) {
  var out = { pairs: [], selectors: [], conditions: [], gaps: [], total: document.querySelectorAll('body *').length };
  q.pairs.forEach(function (p) { var ok = true; try { ok = CSS.supports(p[0], p[1].replace(/\s*!important\s*$/i, '')); } catch (e) { /* leave as understood */ } out.pairs.push(ok); });
  q.conditions.forEach(function (c) {
    var ok = true;
    try { if (c[0] === 'supports') ok = CSS.supports(c[1]); else { var m = window.matchMedia(c[1]); ok = m.matches; if (m.media === 'not all' && c[1] !== 'not all') ok = 'unknown'; } } catch (e) { ok = true; }
    out.conditions.push(ok);
  });
  q.selectors.forEach(function (both) {
    var s = both[0];
    var r = { ok: true, count: 0, gap: 0, grid: 0, sample: '' };
    // Parts such as ::before cannot be looked up, but the element they belong to can.
    var plain = both[1].replace(/::?(before|after|first-line|first-letter|placeholder|selection|marker|backdrop)\b/g, '').replace(/::-webkit-[\w-]+(\([^)]*\))?/g, '').replace(/:(hover|focus-within|focus|active|visited)(?![\w-])/g, '');
    try { document.querySelector(s); } catch (e) { r.ok = false; }
    try {
      var all = document.querySelectorAll(plain);
      r.count = all.length;
      for (var i = 0; i < all.length && i < 400; i++) {
        var shown = getComputedStyle(all[i]);
        var kind = all[i].children.length > 1 && all[i].offsetWidth && /flex|grid/.exec(shown.display);
        if (kind) { // margins on the parts already make the space
          var part = getComputedStyle(all[i].children[1]), before = getComputedStyle(all[i].children[0]);
          if (parseFloat(part.marginLeft) || parseFloat(part.marginTop) || parseFloat(before.marginRight) || parseFloat(before.marginBottom)) kind = null;
        }
        if (kind) { r[kind[0] === 'flex' ? 'gap' : 'grid'] += 1; if (!r.sample) r.sample = all[i].tagName.toLowerCase() + (all[i].id ? '#' + all[i].id : ''); }
      }
    } catch (e) { r.count = 0; }
    out.selectors.push(r);
  });
  return out;
}

/* Runs inside the old browser. Counts the things that no other rule looks after. */
function askCovered(list) {
  return list.map(function (q) {
    var left = 0;
    try {
      var all = document.querySelectorAll(q.selector), other = q.others.join(',');
      for (var i = 0; i < all.length && i < 400; i++) { var ok = false; try { ok = other && all[i].matches(other); } catch (e) { ok = false; } if (!ok) left += 1; }
    } catch (e) { left = 1; }
    return left;
  });
}

const PSEUDO = /::?(before|after|first-line|first-letter|placeholder|selection|marker|backdrop)\b/gi;
const STATE = /:(hover|focus-within|focus|active|visited)(?![\w-])/gi;
const plain = (s) => s.replace(PSEUDO, '').replace(/::-webkit-[\w-]+(\([^)]*\))?/g, '');
/** Which part of a thing a selector is about: itself, or its ::before, and in which state. */
const part = (s) => [...(s.match(PSEUDO) ?? []).slice(-1).map((x) => x.replace(/^:+/, '')), ...(s.match(STATE) ?? []).slice(-1)].join().toLowerCase();

const OLDER_WAY = {
  inset: ['top', 'left', 'right', 'bottom'], 'margin-inline': ['margin-left', 'margin-right'], 'margin-block': ['margin-top', 'margin-bottom'], 'padding-inline': ['padding-left', 'padding-right'], 'padding-block': ['padding-top', 'padding-bottom'],
  'inset-inline': ['left', 'right'], 'inset-block': ['top', 'bottom'], 'inline-size': ['width'], 'block-size': ['height'], 'aspect-ratio': ['height', 'min-height', 'padding-top', 'padding-bottom'], translate: ['transform'], gap: ['grid-gap', 'grid-row-gap', 'grid-column-gap'], 'row-gap': ['grid-row-gap', 'grid-gap'], 'column-gap': ['grid-column-gap', 'grid-gap'], scale: ['transform'], rotate: ['transform'],
};
/** The same property, its short form, and the older way to write it. */
const olderWays = (prop) => new Set([prop, `-webkit-${prop}`, prop.split('-')[0], ...(/-(inline|block)/.test(prop) ? ['', '-left', '-right', '-top', '-bottom'].map((side) => prop.replace(/-(inline|block)(-(start|end))?/, side)) : []), ...(OLDER_WAY[prop] ?? OLDER_WAY[prop.replace(/-(start|end)$/, '')] ?? []), ...(prop === 'background' ? ['background-color', 'background-image'] : [])]);

const uniq = (list, key) => { const map = new Map(); return [list.map((x) => { const k = key(x); if (!map.has(k)) map.set(k, [map.size, x]); return map.get(k)[0]; }), () => [...map.values()].map(([, x]) => x)]; };
const functionsIn = (value) => [...value.matchAll(/([a-z][a-z-]*)\(/gi)].map((m) => m[1].toLowerCase());

/** Which Chrome understands this declaration; undefined when we cannot name it. */
export function declarationSince(prop, value) {
  const found = [since.property(prop), since.value(prop, value.trim().split(/\s+/)[0].toLowerCase()), ...functionsIn(value).map((f) => since.cssFunction(f))].filter(Boolean);
  return found.length ? Math.max(...found) : undefined;
}

/** Parts of a selector that came later than our oldest engine: [name, version]. */
const newParts = (s) => [
  ...[...s.matchAll(/::?([a-z-]+)/gi)].map((m) => [`:${m[1].toLowerCase()}`, since.selector(m[1].toLowerCase())]),
  ...(/:not\([^()]*[,\s>+~][^()]*\)/i.test(s) ? [[':not() with a list', 88]] : []),
];

/** The same selector without the parts this engine cannot know, to see whether it is about anything on the page. */
const withoutNew = (s, chrome) => s.replace(/::?([a-z-]+)(\((?:[^()]|\([^()]*\))*\))?/gi, (all, name) => (since.selector(name.toLowerCase()) > chrome || (name.toLowerCase() === 'not' && chrome < 88 && /[,\s>+~]/.test(all)) ? '' : all))
  .split(',').map((x) => x.trim() || '*').join(',');

// Without these the page looks a little plainer, but everything is where it should be.
const TOUCH = /^(text-(wrap|underline|decoration|box|spacing|autospace)|scroll-|scrollbar-|overscroll-|backdrop-filter|accent-color|color-scheme|font-(optical|variation|synthesis|palette|variant|size-adjust|kerning|display)|content-visibility|contain|will-change|view-|transition-|animation-|interpolate-|hyphen|hanging-|outline-offset|touch-action|user-select|print-color|forced-color|math-|image-|line-break|word-|caret-|field-sizing|interactivity|corner-|mask-|box-decoration|transform-box|paint-order|rendering-intent|d$)/;

/** @returns list of { kind, name, since, count (elements touched), uses, where, sample } */
export async function checkStyles(cdp, sheets, chrome) {
  const { rules, atRules, unreadable } = readStyles(sheets);
  const live = rules.filter((r) => !r.nested);
  const conditions = live.flatMap((r) => r.conditions);
  const [conditionIds, conditionList] = uniq(conditions, (c) => c.join('|'));
  const [selectorIds, selectorList] = uniq(live, (r) => r.selector);
  const pairs = live.flatMap((r) => r.declarations.filter((d) => d.filled !== null).map((d) => [d.prop, d.filled]));
  const [pairIds, pairList] = uniq(pairs, (p) => p.join('|'));
  const said = await cdp.run(askEngine, { pairs: pairList(), selectors: selectorList().map((r) => [r.selector, withoutNew(r.selector, chrome)]), conditions: conditionList() });

  const found = new Map();
  const note = (kind, name, n, count, place, extra = {}) => {
    const key = `${kind}|${name}`;
    const old = found.get(key);
    if (old) { old.uses += 1; old.count = Math.max(old.count, count); if (extra.beatsFallback) old.beatsFallback = true; if (old.where.length < 5) old.where.push(place); } else found.set(key, { kind, name, since: n, count, uses: 1, where: [place], ...extra });
  };

  const works = [], doubts = [];
  let c = 0, p = 0;
  live.forEach((r, i) => {
    const answers = r.conditions.map((cond) => [cond, said.conditions[conditionIds[c++]]]);
    const s = said.selectors[selectorIds[i]];
    const place = { url: r.url, line: r.line, text: r.selector.replace(/\s+/g, ' ').slice(0, 100) };
    const answersFor = r.declarations.map((d) => (d.filled === null ? null : said.pairs[pairIds[p++]]));
    const odd = answers.find(([cond, a]) => a === 'unknown' && /[<>]=?/.test(cond[1]));
    if (odd) note('media', `@media ${odd[0][1]}`, 104, s.count, place);
    if (answers.some(([, a]) => a !== true)) return; // not in use on this screen
    if (!s.ok) {
      if (VENDOR.test(r.selector)) return;
      const top = newParts(r.selector).filter(([, n]) => n > chrome).sort((a, b) => b[1] - a[1])[0];
      if (!top || /view-transition/.test(top[0]) || !s.count) return;
      const tell = (count) => note('selector', top[0], top[1], count, place, { rules: 1 });
      // The usual way to serve old browsers here is a plain :focus rule somewhere else.
      if (top[0] === ':focus-visible') doubts.push({ focus: true, prop: r.declarations.map((d) => d.prop), selector: withoutNew(r.selector, chrome).replace(/^\*|,\*/g, (x) => x.replace('*', 'a[href],button,input,select,textarea,[tabindex]')), tell }); else tell(s.count);
      return;
    }
    r.declarations.forEach((d, k) => { if (answersFor[k] !== false) works.push([d.prop, r.selector]); });
    r.declarations.forEach((d, k) => {
      if (/^(gap|grid-gap|row-gap|column-gap)$/.test(d.prop)) {
        const spot = { ...place, line: d.line, text: `${place.text} { ${d.prop}: ${d.value} }` };
        if (/^0\D*$/.test(d.value)) return;
        if (chrome < 84 && s.gap) note('flex-gap', 'gap between items in a flex row', 84, s.gap, spot, { sample: s.sample });
        else if (s.grid && answersFor[k] === false) doubts.push({ prop: d.prop, selector: r.selector, trap: false, tell: (count) => note('grid-gap', 'gap between items in a grid', 66, Math.min(count, s.grid), spot, { sample: s.sample }) });
        return;
      }
      if (answersFor[k] !== false || VENDOR.test(d.prop) || VENDOR.test(d.value)) return;
      const n = declarationSince(d.prop, d.filled);
      if (!n || n <= chrome) return; // a typing mistake, or something no browser knows: not about age
      const other = r.declarations.some((o, j) => j !== k && o.prop === d.prop && answersFor[j] === true);
      if (other && !d.usesVar) return; // the older value next to it is used, as the author planned
      if (!s.count) return;
      const fn = functionsIn(d.filled).find((f) => since.cssFunction(f) === n);
      doubts.push({ prop: d.prop, selector: r.selector, trap: d.usesVar && other, tell: (count) => note('declaration', since.property(d.prop) === n ? d.prop : fn ? `${fn}()` : `${d.prop}: ${d.value}`, n, count, { ...place, line: d.line, text: `${place.text} { ${d.prop}: ${d.value} }`.slice(0, 160) }, { beatsFallback: d.usesVar && other, touch: TOUCH.test(d.prop) }) });
    });
  });
  // An author can also give the older value in another rule, or in a file made for old screens. Then nothing is lost.
  const questions = doubts.map((d) => { const ways = d.focus ? new Set(d.prop) : olderWays(d.prop); return { selector: plain(d.selector).replace(STATE, ''), others: d.trap ? [] : [...new Set(works.filter(([q, s]) => ways.has(q) && part(s) === (d.focus ? ':focus' : part(d.selector))).map(([, s]) => plain(s).replace(STATE, '')))] }; });
  if (questions.length) (await cdp.run(askCovered, questions)).forEach((left, i) => { if (left) doubts[i].tell(left); });
  for (const r of rules.filter((x) => x.nested && chrome < 112)) note('nesting', 'rules written inside other rules', 112, 0, { url: r.url, line: r.line, text: r.selector.replace(/\s+/g, ' ').slice(0, 100) });
  for (const a of atRules) if (since.atRule(a.name) > chrome && (a.block ? a.rules : true) && a.name !== 'property') note('at-rule', `@${a.name}`, since.atRule(a.name), 0, { url: a.url, line: a.line, text: `@${a.name} ${a.params}`.slice(0, 100) }, { lost: a.rules });
  return { found: [...found.values()].sort((a, b) => b.count * b.uses - a.count * a.uses), unreadable, things: said.total, rules: rules.length };
}
