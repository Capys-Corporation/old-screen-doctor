import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkStyles, declarationSince, fillVars, readStyles } from '../src/styles.js';

test('fills in variables, fallbacks and variables inside variables', () => {
  const vars = new Map([['--a', '10px'], ['--b', 'var(--a)'], ['--loop', 'var(--loop)']]);
  assert.equal(fillVars('calc(var(--b) + 1px)', vars), 'calc(10px + 1px)');
  assert.equal(fillVars('var(--none, clamp(1px, 2px, 3px))', vars), 'clamp(1px, 2px, 3px)');
  assert.equal(fillVars('var(--none, var(--a))', vars), '10px');
  assert.equal(fillVars('var(--none)', vars), null);
  assert.equal(fillVars('var(--loop)', vars), null);
  assert.equal(fillVars('var(--a', vars), null);
});

test('names the version for properties and functions', () => {
  assert.equal(declarationSince('inset', '0'), 87);
  assert.equal(declarationSince('width', 'clamp(1px, 2vw, 3px)'), 79);
  assert.equal(declarationSince('colour', 'red'), undefined);
});

test('leaves font and animation blocks out and survives a broken file', () => {
  const r = readStyles([{ url: 'a', text: '@font-face{font-display:swap}@keyframes x{to{inset:0}}p{color:red}' }, { url: 'b', text: 'p{color:red' }, { url: 'c', text: 'p{color:red}}}' }]);
  assert.equal(r.rules.filter((x) => x.url === 'a').length, 1);
  assert.equal(r.unreadable.length, 2);
});

/** A stand-in engine: understands what the test says it does. */
const engine = (no, { selectors = {}, conditions = {}, covered = () => 2 } = {}) => ({ run: async (_, q) => (Array.isArray(q) ? q.map(covered) : {
  total: 10, pairs: q.pairs.map(([p, v]) => !no.some((n) => p === n || v.includes(n))), conditions: q.conditions.map((c) => conditions[c[1]] ?? true),
  selectors: q.selectors.map(([s]) => ({ ok: true, count: 2, gap: 0, sample: '', ...selectors[s] })),
}) });
const run = async (css, no, more) => (await checkStyles(engine(no, more), [{ url: 'a', text: css }], 63)).found;

test('is quiet when an older value stands next to the new one', async () => {
  assert.deepEqual(await run('h1{width:60px;width:clamp(1px,2vw,3px)}', ['clamp(']), []);
  assert.equal((await run('h1{width:clamp(1px,2vw,3px)}', ['clamp(']))[0].name, 'clamp()');
});

test('sees that an older value does not help when the new one uses var()', async () => {
  const [f] = await run(':root{--w:clamp(1px,2vw,3px)}h1{width:60px;width:var(--w)}', ['clamp(']);
  assert.equal(f.name, 'clamp()');
  assert.equal(f.beatsFallback, true);
});

test('skips styles that are not in use, vendor styles and typing mistakes', async () => {
  assert.deepEqual(await run('@supports (inset:0){h1{inset:0}}h1{-webkit-foo:1;colour:red}', ['inset', '-webkit-foo', 'colour'], { conditions: { '(inset:0)': false } }), []);
  assert.deepEqual(await run('.gone{inset:0}', ['inset'], { selectors: { '.gone': { count: 0 } } }), []);
});

test('counts what a block with a new name takes away', async () => {
  const [f] = await run('@layer a{h1{color:red}p{color:red}}', []);
  assert.equal(f.name, '@layer');
  assert.equal(f.lost, 2);
});

test('names the part of a selector that is really unknown', async () => {
  const selectors = { ':focus:not(:focus-visible)': { ok: false }, 'p:not(.a, .b)': { ok: false } };
  const found = await run(':focus:not(:focus-visible){outline:0}p:not(.a, .b){color:red}', [], { selectors });
  assert.deepEqual(found.map((f) => [f.name, f.since]).sort(), [[':focus-visible', 86], [':not() with a list', 88]]);
});

test('says nothing about a gap that has nothing to separate, and finds it in a grid', async () => {
  assert.deepEqual(await run('.btn{gap:10px}', ['gap']), []);
  const [f] = await run('.g{gap:10px}', ['gap'], { selectors: { '.g': { grid: 1, sample: 'ul' } } });
  assert.equal(f.kind, 'grid-gap');
});

test('is quiet about a dropped rule that is about nothing on this page', async () => {
  let asked;
  const e = engine([], { selectors: { 'abbr:where([title])': { ok: false, count: 0 } } });
  const { found } = await checkStyles({ run: (f, q) => { if (!Array.isArray(q)) asked = q.selectors; return e.run(f, q); } }, [{ url: 'a', text: 'abbr:where([title]){color:red}a:is(.b,:not(.c)):hover,:focus-visible{color:red}' }], 63);
  assert.deepEqual(found, []);
  assert.deepEqual(asked.map(([, s]) => s), ['abbr', 'a:hover,*']);
});

test('a plain :focus rule elsewhere is enough for an old browser, and a gap of nothing is nothing', async () => {
  const selectors = { ':focus-visible': { ok: false } };
  const covered = (q) => (q.others.length ? 0 : 3);
  assert.deepEqual(await run(':focus-visible{outline:2px solid}a:focus{outline:2px solid}', [], { selectors, covered }), []);
  assert.equal((await run(':focus-visible{outline:2px solid}a:hover{outline:2px solid}', [], { selectors, covered }))[0].name, ':focus-visible');
  assert.deepEqual(await run('.g{gap:0}', ['gap'], { selectors: { '.g': { grid: 1 } } }), []);
});

test('is quiet when another rule gives the older value, also under its older name', async () => {
  let asked;
  const covered = (q) => { asked = q; return q.others.length ? 0 : 2; };
  assert.deepEqual(await run('h1{font-size:clamp(1px,2vw,3px)}.old h1{font-size:60px}', ['clamp('], { covered }), []);
  assert.deepEqual(asked, { selector: 'h1', others: ['.old h1'] });
  assert.deepEqual(await run('.a{inset:0}.a{top:0;left:0}', ['inset'], { covered }), []);
  assert.deepEqual(await run('.a{margin-inline:auto}.a{margin:0 auto}', ['margin-inline'], { covered }), []);
  assert.deepEqual(await run('.g{gap:1rem}.g{grid-gap:1rem}', ['none'], { covered }), []);
  assert.deepEqual(await run('.a{-webkit-appearance:none;appearance:none}', ['appearance'], { covered }), []);
  assert.deepEqual(await run('.a{border-block:1px solid}.a{border-top:1px solid}', ['border-block'], { covered }), []);
  assert.equal((await run('.a{inset:0}.a::before{top:0}', ['inset'], { covered })).length, 1);
});

test('tells finishing touches from styles that hold the page together', async () => {
  const found = await run('h1{text-wrap:balance;inset:0}', ['text-wrap', 'inset']);
  assert.deepEqual(found.map((f) => [f.name, f.touch]).sort(), [['inset', false], ['text-wrap', true]]);
});

test('finds the space that goes missing in a flex row', async () => {
  const [f] = await run('.row{display:flex;gap:1rem}', ['gap'], { selectors: { '.row': { gap: 1, sample: 'nav' } } });
  assert.equal(f.kind, 'flex-gap');
  assert.equal(f.count, 1);
});
