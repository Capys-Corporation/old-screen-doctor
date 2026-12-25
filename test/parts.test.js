import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, symlinkSync, writeFileSync, mkdirSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { deflateSync, gzipSync } from 'node:zlib';
import { SCREENS, ENGINES, getEngine, pickEngine } from '../src/engines.js';
import { fetchOnce, isPrivateAddress, reason } from '../src/fetcher.js';
import { decodePng, detail, isBlank } from '../src/png.js';
import { clean, proofLine, toMarkdown, toText } from '../src/print.js';
import { inlineScripts, makeTranslator } from '../src/repair.js';
import { toHtml } from '../src/report.js';
import { openTarget, serveFolder } from '../src/target.js';

const get = (url, options) => fetchOnce(url, { allowPrivate: true, ...options });

function png(width, height, colour) {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) raw.set(colour(x, y), y * (width * 3 + 1) + 1 + x * 3);
  const part = (kind, body) => { const b = Buffer.alloc(body.length + 12); b.writeUInt32BE(body.length); b.write(kind, 4, 'latin1'); body.copy(b, 8); return b; };
  const head = Buffer.alloc(13); head.writeUInt32BE(width); head.writeUInt32BE(height, 4); head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), part('IHDR', head), part('IDAT', deflateSync(raw)), part('IEND', Buffer.alloc(0))]);
}

test('a plain colour and a soft fade are blank, a few words are not', () => {
  assert.ok(isBlank(detail(png(200, 100, () => [20, 30, 40]))));
  assert.ok(isBlank(detail(png(200, 100, (x) => [x, x, 200]))));
  assert.ok(!isBlank(detail(png(200, 100, (x, y) => (x > 50 && x < 70 && y % 8 < 4 && y > 40 && y < 60 ? [0, 0, 0] : [255, 255, 255])))));
  assert.equal(decodePng(png(5, 4, () => [1, 2, 3])).data.length, 60);
});

test('knows private addresses from public ones', () => {
  for (const a of ['127.0.0.1', '10.1.2.3', '192.168.1.1', '172.20.0.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', '::', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '2002:7f00:1::', '64:ff9b::7f00:1']) assert.ok(isPrivateAddress(a), a);
  for (const a of ['1.1.1.1', '172.32.0.1', '196.25.1.1', '2606:4700::1']) assert.ok(!isPrivateAddress(a), a);
});

test('a public page cannot reach the private network through us', async () => {
  await assert.rejects(fetchOnce('http://127.0.0.1:9/'), /private network/);
  await assert.rejects(fetchOnce('http://[::1]:9/'), /private network/);
  await assert.rejects(fetchOnce('http://localhost:9/'), /private network/);
  await assert.rejects(fetchOnce('file:///etc/passwd'), /Not a web address/);
});

test('says why a file did not arrive, also when Node gives a bundle of errors', async () => {
  const timeout = Object.assign(new Error('connect ETIMEDOUT'), { code: 'ETIMEDOUT' });
  assert.match(reason(new AggregateError([timeout], '')), /did not answer in time/);
  assert.equal(reason(new Error('odd')), 'odd');
  await assert.rejects(get('http://127.0.0.1:9/'), /nothing answers/);
});

test('a slow file is waited for, a silent one is not', async (t) => {
  const s = http.createServer(async (q, r) => {
    r.writeHead(200);
    if (q.url === '/silent') return r.write('a');
    for (let i = 0; i < 6; i++) { r.write('a'); await new Promise((ok) => setTimeout(ok, 100)); }
    return r.end();
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok)); t.after(() => { s.closeAllConnections(); s.close(); });
  const at = `http://127.0.0.1:${s.address().port}`;
  assert.equal((await get(`${at}/slow`, { timeout: 300 })).body.length, 6);
  await assert.rejects(get(`${at}/silent`, { timeout: 300 }), /No answer/);
});

test('unpacks a compressed answer and does not follow a redirect by itself', async (t) => {
  const s = http.createServer((q, r) => (q.url === '/go' ? r.writeHead(302, { location: '/x' }).end() : r.writeHead(200, { 'content-encoding': 'gzip', 'content-type': 'text/plain' }).end(gzipSync('good morning'))));
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok)); t.after(() => s.close());
  const at = `http://127.0.0.1:${s.address().port}`;
  assert.equal((await get(`${at}/`)).body.toString(), 'good morning');
  const go = await get(`${at}/go`);
  assert.equal(go.status, 302);
});

test('a folder is served without letting anything outside it out', async (t) => {
  const top = mkdtempSync(join(tmpdir(), 'osd-test-'));
  const site = join(top, 'site'); mkdirSync(site); writeFileSync(join(site, 'index.html'), 'home'); writeFileSync(join(top, 'secret.txt'), 'secret'); writeFileSync(join(site, 'a.js'), '1');
  let linked = true; try { symlinkSync(join(top, 'secret.txt'), join(site, 'link.txt')); } catch { linked = false; }
  const s = await serveFolder(site); t.after(s.close);
  assert.equal((await get(s.url)).body.toString(), 'home');
  assert.equal((await get(`${s.url}some/app/page`)).body.toString(), 'home');
  assert.match((await get(`${s.url}a.js`)).headers['content-type'], /javascript/);
  for (const p of ['%2e%2e%2fsecret.txt', '..%5csecret.txt', '%2e%2e/secret.txt', ...(linked ? ['link.txt'] : [])]) assert.equal((await get(s.url + p)).status, 404, p);
  assert.equal((await get(`${s.url}%E0%A4%A`)).status, 400);
});

test('explains a target it cannot open', async () => {
  await assert.rejects(openTarget('https://name:secret@example.com/'), /leave names and passwords out/);
  await assert.rejects(openTarget('ftp://example.com/'), /Only http and https/);
  await assert.rejects(openTarget(tmpdir()), /no index\.html/);
});

test('chooses the engine for a TV, and the next older one when it has no exact build', () => {
  assert.deepEqual(pickEngine('Samsung 2019'), { chrome: 63, exact: true });
  assert.deepEqual(pickEngine('lg 2021'), { chrome: 79, exact: true });
  assert.deepEqual(pickEngine('Samsung 2021'), { chrome: 69, exact: false, asked: 76 });
  assert.throws(() => pickEngine('fridge'), /Unknown screen/);
  assert.throws(() => pickEngine(40), /Unknown screen/);
  assert.ok(Object.values(ENGINES).every((e) => /^[0-9a-f]{64}$/.test(e.sha256)));
  assert.ok(SCREENS.every((s) => pickEngine(s.name).chrome <= s.chrome));
});

test('refuses a browser that is not the one we checked, and leaves nothing behind', { skip: process.platform !== 'linux' }, async (t) => {
  const s = http.createServer((q, r) => r.end('not a browser'));
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok)); t.after(() => s.close());
  const cache = mkdtempSync(join(tmpdir(), 'osd-cache-'));
  const keep = { ...process.env };
  t.after(() => { process.env = keep; });
  delete process.env.OLD_SCREEN_DOCTOR_CHROME;
  Object.assign(process.env, { OLD_SCREEN_DOCTOR_MIRROR: `http://127.0.0.1:${s.address().port}`, OLD_SCREEN_DOCTOR_CACHE: cache });
  await assert.rejects(getEngine(79), /not the one we checked/);
  assert.deepEqual(readdirSync(cache), []);
});

test('translates scripts, scripts inside the page and styles, and drops old fingerprints', () => {
  const t = makeTranslator({ chrome: 63, styles: true });
  const js = (code) => t.translate({ url: 'a', kind: 'js', body: Buffer.from(code) }).toString();
  assert.doesNotMatch(js('a?.b ?? c'), /\?\.|\?\?/);
  assert.doesNotMatch(js('export const u = import.meta.url'), /import\.meta/);
  const html = t.translate({ url: 'a', kind: 'html', body: Buffer.from('<script src="a.js" integrity="sha256-x"></script><script>a?.b</script><script type="application/json">{"a":"?."}</script>') }).toString();
  assert.doesNotMatch(html, /integrity|a\?\.b/);
  assert.match(html, /\{"a":"\?\."\}/);
  assert.match(t.translate({ url: 'a', kind: 'css', body: Buffer.from('p{inset:0}') }).toString(), /top:\s*0/);
  assert.equal(js('const = 5'), 'const = 5');
  assert.equal(t.problems.length, 1);
  assert.equal(inlineScripts('<p>\n<script>\nx</script><script src=a></script>')[0].line, 2);
});

test('says what the second look showed', () => {
  const say = (drew, a, b) => proofLine({ proof: { with: 'scripts', drew, errorsBefore: a, errorsAfter: b } });
  assert.equal(say(true, 1, 0), 'Proof: with translated scripts, the page draws and the script fault is gone, in the same browser.');
  assert.equal(say(false, 10, 0), 'Proof: with translated scripts, all 10 script faults are gone, in the same browser.');
  assert.equal(say(false, 10, 2), 'Proof: with translated scripts, 10 script faults became 2, in the same browser.');
  assert.equal(proofLine({ proof: null }), null);
});

const sample = { tool: 'old-screen-doctor', version: '0', target: 'https://example.com/\u001b[2J', checkedAt: '2026-01-01T00:00:00Z', summary: { likelyWrong: 1, pleaseCheck: 0, notes: 0 }, drawn: false, proof: null, screen: { chrome: 63, width: 1, height: 1, likeTvs: [] }, notChecked: ['x'],
  findings: [{ id: 'a', level: 'likely-wrong', title: '<img src=x onerror=alert(1)>', detail: 'a | b [link](http://x) ![i](http://x)', where: 'a`b', evidence: '\u001b]0;title\u0007</script>', howToFix: 'c' }] };

test('text from a page can harm neither the terminal, the report nor the job summary', () => {
  assert.doesNotMatch(toText(sample), /\u001b/);
  assert.equal(clean('a\u202eb'), 'a b');
  const html = toHtml(sample, { asIs: png(2, 2, () => [0, 0, 0]) });
  assert.doesNotMatch(html, /<img src=x|<script/);
  const md = toMarkdown(sample);
  assert.doesNotMatch(md, /(^|[^\\])<img|[^\\]!\[|[^\\]\[link/);
});
