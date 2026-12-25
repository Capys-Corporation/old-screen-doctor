import assert from 'node:assert/strict';
import { test } from 'node:test';
import { missingBuiltIn, since } from '../src/facts.js';

test('finds the missing built-in behind an error', () => {
  assert.deepEqual(missingBuiltIn('ReferenceError: globalThis is not defined', 63), { name: 'globalThis', since: 71 });
  assert.deepEqual(missingBuiltIn('TypeError: Object.fromEntries is not a function', 63), { name: 'Object.fromEntries()', since: 73 });
  assert.equal(missingBuiltIn('TypeError: breads.at is not a function', 63).since, 92);
  assert.match(missingBuiltIn('TypeError: breads.at is not a function', 63).name, /at\(\) on Array or String/);
  assert.equal(missingBuiltIn('TypeError: ctx.roundRect is not a function', 63).since, 99);
  assert.equal(missingBuiltIn('ReferenceError: ResizeObserver is not defined', 63).since, 64);
});

test('does not blame age for ordinary mistakes', () => {
  assert.equal(missingBuiltIn('ReferenceError: myShop is not defined', 63), null);
  assert.equal(missingBuiltIn('TypeError: a.openDoor is not a function', 63), null);
  assert.equal(missingBuiltIn('TypeError: a.toString is not a function', 63), null);
  assert.equal(missingBuiltIn('TypeError: a.constructor is not a function', 63), null);
  assert.equal(missingBuiltIn('TypeError: a.push is not a function', 63), null);
  assert.equal(missingBuiltIn('ReferenceError: globalThis is not defined', 71), null);
});

test('still sees a new string method when an old browser part has the same name', () => {
  assert.deepEqual(missingBuiltIn('TypeError: text.matchAll is not a function', 63), { name: '.matchAll() on String', since: 73 });
});

test('knows the styles that matter most', () => {
  assert.deepEqual([since.property('inset'), since.property('gap'), since.cssFunction('clamp'), since.atRule('layer'), since.selector('has')], [87, 66, 79, 99, 105]);
  assert.equal(since.property('constructor'), undefined);
});
