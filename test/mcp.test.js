import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServer } from '../src/mcp.js';

const result = { tool: 'old-screen-doctor', version: '0', target: 'x', checkedAt: '', summary: { likelyWrong: 1, pleaseCheck: 0, notes: 0 }, drawn: false, proof: { drew: true, with: 'scripts' }, screen: { chrome: 63, likeTvs: [] }, notChecked: [],
  findings: [{ id: 'script-refused', level: 'likely-wrong', title: 't', detail: 'd', where: '/a.js:1:1', evidence: 'x'.repeat(500), howToFix: 'h', details: [] }] };

async function connect(run) {
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '0' });
  await Promise.all([createServer({ run }).connect(a), client.connect(b)]);
  return client;
}

test('offers three tools that only read', async () => {
  const { tools } = await (await connect()).listTools();
  assert.deepEqual(tools.map((t) => t.name), ['check_page', 'check_script', 'list_screens']);
  assert.ok(tools.every((t) => t.annotations.readOnlyHint && t.description.length > 40));
});

test('check_page gives a short answer, and the picture only when asked', async () => {
  const seen = [];
  const client = await connect(async (target, o) => { seen.push([target, o.screen, o.path]); return { result, pictures: { asIs: Buffer.from('png') } }; });
  const plain = await client.callTool({ name: 'check_page', arguments: { target: './dist', screen: 'LG 2021', path: '/about/' } });
  assert.deepEqual(seen[0], ['./dist', 'LG 2021', '/about/']);
  assert.equal(plain.content.length, 1);
  const said = JSON.parse(plain.content[0].text);
  assert.match(said.headline, /cause is proved/);
  assert.equal(said.findings[0].evidence.length, 200);
  const more = await client.callTool({ name: 'check_page', arguments: { target: 'x', picture: true } });
  assert.equal(more.content[1].mimeType, 'image/png');
});

test('check_script works without a browser', async () => {
  const r = await (await connect()).callTool({ name: 'check_script', arguments: { code: 'a?.b' } });
  const said = JSON.parse(r.content[0].text);
  assert.equal(said.readable, false);
  assert.equal(said.found[0].since, 80);
});

test('a problem comes back as a clear message, not as a crash', async () => {
  const client = await connect(async () => { throw new Error('There is no index.html in ./dist.'); });
  const r = await client.callTool({ name: 'check_page', arguments: { target: './dist' } });
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /no index\.html/);
});
