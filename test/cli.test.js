import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
const run = (...args) => new Promise((ok) => execFile(process.execPath, [cli, ...args], (e, out, err) => ok({ code: e?.code ?? 0, out, err })));

test('help and the list of screens', async () => {
  const [help, screens, version] = await Promise.all([run('--help'), run('screens'), run('--version')]);
  assert.match(help.out, /old-screen-doctor check/);
  assert.match(screens.out, /Chrome 63 +Samsung 2019/);
  assert.match(screens.out, /next older engine: .*Samsung 2021 \(76\)/);
  assert.match(version.out, /^\d+\.\d+\.\d+\n$/);
});

test('mistakes give exit code 2 and one clear line', async () => {
  const all = await Promise.all([run('check'), run('check', '.', '--size', 'big'), run('check', '.', '--fail-on', 'x'), run('check', '.', '--screen', 'fridge'), run('--nonsense')]);
  for (const r of all) { assert.equal(r.code, 2); assert.match(r.err, /^Could not check: .+\n$/); }
});
