// What a hostile page may try against the parts of the tool that run outside the old browser.
import assert from 'node:assert/strict';
import dns from 'node:dns';
import http from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { brotliCompressSync, gzipSync } from 'node:zlib';
import { fetchFile, fetchOnce, isPrivateAddress, pointsToPrivate } from '../src/fetcher.js';
import { clean, cleanAll } from '../src/print.js';
import { makeTranslator } from '../src/repair.js';
import { openTarget, serveFolder } from '../src/target.js';

const serve = async (t, answer) => {
  const s = http.createServer(answer);
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  t.after(() => { s.closeAllConnections(); s.close(); });
  return `http://127.0.0.1:${s.address().port}`;
};
const folder = () => { const f = mkdtempSync(join(tmpdir(), 'osd-safety-')); writeFileSync(join(f, 'index.html'), '<h1>Good morning</h1>'); return f; };

test('only the site under test may be on a private address, also after a redirect', async (t) => {
  const secret = await serve(t, (q, r) => r.writeHead(200, { 'access-control-allow-origin': '*' }).end('router page'));
  const home = await serve(t, (q, r) => (q.url === '/r' ? r.writeHead(302, { location: `${secret}/` }).end() : r.end('home')));
  assert.equal((await fetchFile(`${home}/`, { home })).body.toString(), 'home');
  await assert.rejects(fetchFile(`${secret}/`, { home }), /private network/);
  await assert.rejects(fetchFile(`${home}/r`, { home, kind: 'Script' }), /private network/);
  await assert.rejects(fetchFile(`${home}/`, {}), /private network/);
});

test('a script cannot read another site through a redirect, unless that site allows it', async (t) => {
  // The page is on `home`; both addresses are ours, so both are allowed here to look only at the second rule.
  const other = await serve(t, (q, r) => r.writeHead(200, q.url === '/open' ? { 'access-control-allow-origin': '*' } : {}).end('words'));
  const home = await serve(t, (q, r) => r.writeHead(302, { location: `${other}${q.url}` }).end());
  const o = { home, also: [other] };
  await assert.rejects(fetchFile(`${home}/shut`, { ...o, kind: 'XHR' }), /does not allow/);
  await assert.rejects(fetchFile(`${home}/shut`, { ...o, kind: 'Fetch' }), /does not allow/);
  await assert.rejects(fetchFile(`${home}/shut`, { ...o, kind: 'Other' }), /does not allow/);
  assert.equal((await fetchFile(`${home}/open`, { ...o, kind: 'XHR' })).body.toString(), 'words');
  assert.equal((await fetchFile(`${home}/shut`, { ...o, kind: 'Image' })).body.toString(), 'words');
});

test('a name with both a public and a private address is refused', async (t) => {
  t.mock.method(dns.promises, 'lookup', async () => [{ address: '93.184.215.14', family: 4 }, { address: '127.0.0.1', family: 4 }]);
  await assert.rejects(pointsToPrivate('both.example'), /both/);
  dns.promises.lookup.mock.mockImplementation(async () => [{ address: '127.0.0.1', family: 4 }]);
  assert.equal(await pointsToPrivate('mine.example'), true);
});

test('knows the private addresses that look public', () => {
  for (const ip of ['168.63.129.16', '192.0.0.8', '3fff::1', '::1', 'fe80::1', 'fd00::1']) assert.equal(isPrivateAddress(ip), true, ip);
  for (const ip of ['8.8.8.8', '192.0.66.1', '2606:4700::1111']) assert.equal(isPrivateAddress(ip), false, ip);
});

test('a small file that unpacks into a huge one is stopped', async (t) => {
  const big = Buffer.alloc(60 * 1024 * 1024);
  const at = await serve(t, (q, r) => (q.url === '/br'
    ? r.writeHead(200, { 'content-encoding': 'br' }).end(brotliCompressSync(big))
    : r.writeHead(200, { 'content-encoding': 'gzip, gzip, gzip' }).end(gzipSync(gzipSync(gzipSync('a'))))));
  await assert.rejects(fetchOnce(`${at}/br`, { allowPrivate: true }), /40 MB/);
  await assert.rejects(fetchOnce(`${at}/3`, { allowPrivate: true }), /packed/);
});

test('page text cannot make the tool stand still', () => {
  const tool = makeTranslator({ chrome: 63, styles: true });
  for (const [kind, text] of [['html', '<script>'.repeat(80000)], ['html', '<script '.repeat(80000)], ['html', '<style>'.repeat(80000)], ['html', '<link integrity="'.repeat(40000)], ['js', '\n'.repeat(400000)], ['html', `<script>${'</script '.repeat(80000)}`]]) {
    const start = Date.now();
    tool.translate({ url: 'http://x/', kind, body: Buffer.from(text) });
    assert.ok(Date.now() - start < 1500, `${text.slice(0, 20)}: ${Date.now() - start} ms`);
  }
});

test('--path stays inside the folder', async () => {
  const f = folder();
  for (const path of ['//evil.example/', 'http://169.254.169.254/latest/', 'file:///etc/passwd', 'http://a:b@host/']) await assert.rejects(openTarget(f, { path }), /inside the folder/, path);
  const ok = await openTarget(f, { path: '/about/' });
  assert.match(ok.url, /^http:\/\/127\.0\.0\.1:\d+\/about\/$/);
  await ok.close();
});

test('the folder server keeps hidden files to itself and answers only to its own name', async (t) => {
  const f = folder();
  writeFileSync(join(f, '.env'), 'KEY=1'); mkdirSync(join(f, '.git')); writeFileSync(join(f, '.git', 'config'), 'x');
  mkdirSync(join(f, '.well-known')); writeFileSync(join(f, '.well-known', 'a.txt'), 'fine');
  const s = await serveFolder(f); t.after(s.close);
  const status = (path, host) => new Promise((ok, no) => http.get(new URL(path, s.url), { headers: host ? { host } : {} }, (r) => { r.resume(); ok(r.statusCode); }).on('error', no));
  assert.deepEqual([await status('/.env'), await status('/.git/config'), await status('/%2egit/config'), await status('/.well-known/a.txt'), await status('/')], [404, 404, 404, 200, 200]);
  assert.equal(await status('/', 'evil.example'), 403);
});

test('page text cannot start a line of its own or hide its direction', () => {
  assert.equal(clean('a\n::error::b\tc'), 'a ::error::b c');
  const r = cleanAll({ findings: [{ title: 'x\u202e\u0085y', details: [{ file: 'a\nb' }] }], count: 3, proof: null });
  assert.deepEqual(r, { findings: [{ title: 'x  y', details: [{ file: 'a b' }] }], count: 3, proof: null });
});

test('the GitHub Action does not ask hashFiles for its own files, which lie outside the folder GitHub lets it read', () => {
  // The first run on GitHub stopped here: hashFiles only accepts files inside the project that uses the Action.
  assert.doesNotMatch(readFileSync(new URL('../action.yml', import.meta.url), 'utf8'), /hashFiles\(/);
});
