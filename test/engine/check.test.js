// These tests open small broken sites in the real old engine. They need Linux and download the engine once.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { check } from '../../src/index.js';
import { getEngine } from '../../src/engines.js';

const screen = process.env.SCREEN ?? '63';
const sandbox = !process.env.OLD_SCREEN_DOCTOR_NO_SANDBOX;
const site = (name) => fileURLToPath(new URL(`../sites/${name}`, import.meta.url));
const run = async (name, o) => (await check(site(name), { screen, sandbox, ...o })).result;
const find = (r, id) => r.findings.find((f) => f.id === id);
const old = Number(screen) < 79 ? test : test.skip;

before(() => getEngine(Number(screen)));

test('a healthy page passes with nothing to say', async () => {
  const r = await run('healthy');
  assert.equal(r.drawn, true);
  assert.deepEqual(r.findings, []);
});

old('new syntax: blank, named with its line, and proved', async () => {
  const r = await run('syntax');
  assert.equal(r.drawn, false);
  assert.deepEqual(r.proof, { with: 'scripts', drew: true, errorsBefore: 1, errorsAfter: 0 });
  const f = find(r, 'script-refused');
  assert.match(f.detail, /optional chaining.*Chrome 80.*nullish/);
  assert.match(f.where, /^\/app\.js:3:24$/);
  assert.match(f.evidence, /shop\.hours\?\.monday/);
});

old('a missing built-in: blank, named, and proved with a stand-in', async () => {
  const r = await run('builtin');
  assert.equal(r.drawn, false);
  assert.equal(r.proof.with, 'scripts and stand-ins');
  assert.equal(r.proof.drew, true);
  const f = find(r, 'missing-built-in');
  assert.match(f.title, /at\(\)/);
  assert.match(f.where, /^\/app\.js:2:/);
  assert.equal(find(r, 'script-refused'), undefined);
});

(Number(screen) < 64 ? test : test.skip)('import.meta in a module: blank, named and proved', async () => {
  const r = await run('module');
  assert.equal(r.drawn, false);
  assert.match(find(r, 'script-refused').detail, /import\.meta \(new in Chrome 64\)/);
  assert.equal(r.proof.drew, true);
});

(Number(screen) < 66 ? test : test.skip)('a script inside the page gets the line of the page', async () => {
  const r = await run('inline');
  assert.equal(r.drawn, false);
  assert.match(find(r, 'script-refused').title, /inside the page/);
  assert.match(find(r, 'script-refused').where, /:3:\d+$/);
  assert.equal(r.proof.drew, true);
});

old('styles: finds what is really lost and stays quiet about what has a plan B', async () => {
  const r = await run('styles');
  assert.equal(r.drawn, true);
  const titles = r.findings.map((f) => f.title);
  assert.ok(titles.includes('Space between items is missing'), titles.join());
  assert.ok(titles.some((t) => /:focus-visible/.test(t)), titles.join());
  assert.ok(titles.includes('inset is ignored'), titles.join());
  const trap = r.findings.find((f) => /var\(\)/.test(f.detail));
  assert.match(trap.title, /clamp\(\)/);
  assert.match(trap.evidence, /^body/);
  assert.ok(!r.findings.some((f) => /^h1/.test(f.evidence ?? '') || /aspect-ratio|colour|webkit/.test(f.title)), titles.join());
});

old('styles inside @layer are lost', async () => {
  const f = find(await run('layers'), 'style-block-ignored');
  assert.equal(f.level, 'likely-wrong');
  assert.match(f.detail, /holds 6 rules, which is most of the styles/);
});

test('small text is pointed out, with the guide it comes from', async () => {
  const f = find(await run('small'), 'small-text');
  assert.equal(f.level, 'please-check');
  assert.match(f.detail, /1 of 2 .* LG/);
  assert.match(f.evidence, /12 px: Fresh/);
});

test('an empty page is blank, but is not blamed on age', async () => {
  const r = await run('empty');
  assert.equal(r.drawn, false);
  assert.equal(r.proof, null);
  assert.match(find(r, 'blank-screen').detail, /no cause to do with its age/);
});

test('a script the engine never runs is not reported', async () => {
  assert.deepEqual((await run('fallback')).findings, []);
});

test('nothing is ever sent: a POST is stopped and mentioned', async () => {
  const r = await run('post');
  assert.ok(r.notChecked.some((n) => /1 request that sends data \(POST \/count\)/.test(n)), r.notChecked.join());
});

let server, address, asked = [];
before(async () => {
  server = createServer((q, s) => {
    asked.push(q.url);
    if (q.url === '/') return s.writeHead(302, { location: '/home', 'set-cookie': 'a=1' }).end();
    if (q.url === '/home') return s.writeHead(200, { 'content-type': 'text/html', 'content-security-policy': "upgrade-insecure-requests; script-src 'self'" }).end('<!doctype html><title>Home</title><body style="font:60px sans-serif"><p id="p">Waiting</p><script src="/a.js"></script>');
    if (q.url === '/a.js') return s.writeHead(301, { location: '/b.js' }).end();
    if (q.url === '/b.js') return s.writeHead(200, { 'content-type': 'text/javascript' }).end('document.getElementById("p").textContent = "Good morning";');
    if (q.url === '/slow') return undefined;
    return s.writeHead(404).end();
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  address = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.closeAllConnections(); server.close(); });

test('follows a redirect, and an upgrade rule does not break a local server', async () => {
  const { result } = await check(`${address}/`, { screen, sandbox });
  assert.equal(result.drawn, true);
  assert.deepEqual(result.findings, []);
  assert.ok(asked.includes('/a.js'));
});

test('a page that cannot be fetched is an error, not a finding', async () => {
  await assert.rejects(check('http://127.0.0.1:9/', { screen, sandbox }), /could not be fetched/);
});
