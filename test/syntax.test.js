import assert from 'node:assert/strict';
import { test } from 'node:test';
import { snippet, unreadableSyntax } from '../src/syntax.js';

const names = (code, chrome = 63) => unreadableSyntax(code, chrome).found.map((f) => [f.since, f.line]);

test('names each piece of new syntax with its Chrome version and line', () => {
  const cases = {
    'a?.b': 80, 'a ?? b': 80, 'a ||= b': 85, 'try { a } catch { b }': 66, 'class A { #x = 1 }': 74, 'class A { x = 1 }': 72, 'class A { #m() {} }': 84,
    'class A { static { a } }': 94, 'class A { #x = 1; has(o) { return #x in o } }': 91, 'a = 10n': 67, 'a = 1_000': 75, 'import.meta.url': 64, 'export * as a from "b"': 72,
    'await a; export {}': 89, 'a = /x/d': 90, 'a = /[a--b]/v': 112, 'a = /(?<year>\\d)/': 64, 'a = /\\p{L}/u': 64,
  };
  for (const [code, since] of Object.entries(cases)) assert.ok(names(`\n${code}`).some(([s, line]) => s === since && line === 2), `${code} should need Chrome ${since}, got ${JSON.stringify(names(`\n${code}`))}`);
});

test('leaves old syntax alone', () => {
  assert.deepEqual(names('async function f() { await a; for (const x of [1]) { yes(...x) } } const g = async () => { await b }; class A extends B { m() {} static n() {} } `${a}`; a ** 2; ({ ...a })'), []);
});

test('says nothing about syntax the engine does understand', () => {
  assert.deepEqual(names('a?.b ?? c', 80), []);
  assert.equal(names('a ||= b', 80).length, 1);
});

test('counts repeats and keeps the first place', () => {
  const { found } = unreadableSyntax('x;\na?.b;\nc?.d; e?.f', 63);
  assert.equal(found[0].count, 3);
  assert.deepEqual(unreadableSyntax('x = a?.b ?? "?."', 63).found.map((f) => [f.name.slice(0, 8), f.column]), [['optional', 5], ['nullish ', 9]]);
  assert.equal(found[0].line, 2);
});

test('says when a script is broken for every browser', () => {
  const r = unreadableSyntax('const = 5', 63);
  assert.equal(r.readable, false);
  assert.match(r.error, /Unexpected/);
});

test('cuts a readable piece out of a file that is one long line', () => {
  const code = `${'a;'.repeat(500)}b?.c;${'d;'.repeat(500)}`;
  const s = snippet(code, 1, 1000);
  assert.ok(s.includes('b?.c') && s.length < 130 && s.startsWith('…') && s.endsWith('…'));
});
