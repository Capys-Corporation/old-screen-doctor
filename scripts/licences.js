// Writes THIRD-PARTY.md from what is really installed, and stops when a licence is not on the allowed list.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const ALLOWED = new Set(['MIT', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0', 'CC0-1.0', '0BSD', 'BlueOak-1.0.0']);
const lock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'));
const own = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const rows = new Map(), bad = [];
for (const [path, p] of Object.entries(lock.packages)) {
  if (!path) continue;
  const name = path.replace(/^.*node_modules\//, '');
  const file = new URL(`../${path}/package.json`, import.meta.url);
  const licence = (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).license : null) ?? p.license ?? 'unknown';
  if (!ALLOWED.has(licence)) bad.push(`${name}: ${licence}`);
  const direct = own.dependencies[name] ? 'used directly' : own.devDependencies[name] ? 'only for making the data table' : p.dev ? 'only for development' : 'brought in by another package';
  rows.set(name.startsWith('@esbuild/') ? '@esbuild/* (one per kind of computer)' : name, [p.version, licence, direct]);
}
const text = `# Third-party parts

old-screen-doctor itself is MIT. These packages are installed next to it by npm; none of their code is copied into this project.
This list is made by \`npm run licences\` from the installed packages, and the build fails when a licence is not on the allowed list.

| Package | Version | Licence | Why |
|---|---|---|---|
${[...rows].sort(([a], [b]) => a.localeCompare(b)).map(([n, r]) => `| ${n} | ${r.join(' | ')} |`).join('\n')}

## The data table

\`src/data.json\` is a small extract of [browser-compat-data](https://github.com/mdn/browser-compat-data) by Mozilla and contributors, which is in the public domain under CC0-1.0.

## The old browsers

The old Chromium builds are **not** part of this project and are not passed on by it. On first use your own computer downloads them from Google's public store of Chromium builds, and checks them against a fingerprint. Chromium is under a [BSD licence](https://chromium.googlesource.com/chromium/src/+/refs/heads/main/LICENSE), with other parts under their own licences.

For Chromium 63 two libraries that Linux may no longer have, GConf (LGPL-2.0-or-later) and dbus-glib (AFL-2.1 or GPL-2.0-or-later), are downloaded from Ubuntu's archive in the same way.

Samsung, LG, Google, Chrome, Chromium and Ubuntu are names of their owners. We use them only to say which browser version a TV has and where files come from. This project is not connected to, approved by or sponsored by any of them.
`;
if (bad.length) { console.error(`Not on the allowed list:\n${bad.join('\n')}`); process.exitCode = 1; }
if (process.argv.includes('--check')) { if (readFileSync(new URL('../THIRD-PARTY.md', import.meta.url), 'utf8').replace(/\r/g, '') !== text) { console.error('THIRD-PARTY.md is out of date. Run: npm run licences'); process.exitCode = 1; } } else writeFileSync(new URL('../THIRD-PARTY.md', import.meta.url), text);
console.log(`${rows.size} packages, ${bad.length} not allowed`);
