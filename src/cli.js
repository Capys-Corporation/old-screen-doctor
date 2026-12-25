#!/usr/bin/env node
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { ENGINES, SCREENS, VERSION, check } from './index.js';
import { toMarkdown, toText } from './print.js';
import { toHtml } from './report.js';

const HELP = `old-screen-doctor ${VERSION}
Opens your website in the Chromium version of an old TV and tells you why it is blank or broken.

  old-screen-doctor check <address or folder> [options]
  old-screen-doctor screens          the TV years you can choose
  old-screen-doctor mcp              run as an MCP server for an AI assistant

Options
  --screen <name or number>   "Samsung 2019", "LG 2021", or a Chrome number (default 63)
  --path <path>               page inside a folder, for example /about/
  --size <width>x<height>     default 1920x1080
  --report <folder>           write report.html, report.json and the pictures
  --json                      print the answer as JSON
  --fail-on <level>           likely-wrong (default), please-check or never
  --wait <seconds>            how long a page must be quiet before it is judged (default 3)
  --also-allow <address>      a second site on your own computer that the page uses, for example
                              http://localhost:3000; may be given more than once
  --no-prove                  skip the second look that proves the cause
  --no-sandbox                turn off the old browser's safety box; only for your own pages
  --user-agent <text>         say you are another browser

Exit code: 0 nothing likely wrong, 1 something likely wrong, 2 could not check.
Only check pages you own or may test. An old browser has known security holes.`;

async function main() {
  const { values: o, positionals } = parseArgs({ allowPositionals: true, options: {
    screen: { type: 'string', default: '63' }, path: { type: 'string' }, 'also-allow': { type: 'string', multiple: true, default: [] }, wait: { type: 'string', default: '3' }, size: { type: 'string', default: '1920x1080' }, report: { type: 'string' }, json: { type: 'boolean' }, summary: { type: 'string' },
    'fail-on': { type: 'string', default: 'likely-wrong' }, 'no-prove': { type: 'boolean' }, 'no-sandbox': { type: 'boolean' }, 'user-agent': { type: 'string' }, help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' },
  } });
  if (o.version) return void console.log(VERSION);
  let [command, target] = positionals;
  if (o.help || !command) return void console.log(HELP);
  if (command === 'screens') {
    console.log(Object.keys(ENGINES).map((c) => `Chrome ${c.padEnd(4)} ${SCREENS.filter((s) => s.chrome === Number(c)).map((s) => s.name).join(', ') || '-'}`).join('\n'));
    const without = SCREENS.filter((s) => !ENGINES[s.chrome]);
    if (without.length) console.log(`\nChecked with the next older engine: ${without.map((s) => `${s.name} (${s.chrome})`).join(', ')}`);
    return;
  }
  if (command === 'mcp') { await (await import('./mcp.js')).serve(); return; }
  if (command !== 'check') { target = command; } // "old-screen-doctor example.com" also works
  if (!target) throw new Error('Give a web address or a folder to check. See --help.');
  const size = /^(\d{3,4})x(\d{3,4})$/.exec(o.size);
  if (!size) throw new Error('Write --size as 1920x1080.');
  if (!['likely-wrong', 'please-check', 'never'].includes(o['fail-on'])) throw new Error('--fail-on takes likely-wrong, please-check or never.');
  const wait = Number(o.wait);
  if (!(wait >= 0.5 && wait <= 30)) throw new Error('--wait takes a number of seconds from 0.5 to 30.');
  const { result, pictures } = await check(target, { wait, alsoAllow: o['also-allow'], screen: o.screen, path: o.path, width: Number(size[1]), height: Number(size[2]), prove: !o['no-prove'], sandbox: !o['no-sandbox'], userAgent: o['user-agent'], say: (t) => process.stderr.write(`${t}\n`) });
  if (o.report) {
    mkdirSync(o.report, { recursive: true });
    writeFileSync(join(o.report, 'report.json'), `${JSON.stringify(result, null, 2)}\n`);
    writeFileSync(join(o.report, 'report.html'), toHtml(result, pictures));
    writeFileSync(join(o.report, 'as-it-is.png'), pictures.asIs);
    if (pictures.translated) writeFileSync(join(o.report, 'translated.png'), pictures.translated);
  }
  if (o.summary) appendFileSync(o.summary, toMarkdown(result));
  console.log(o.json ? JSON.stringify(result, null, 2) : toText(result, { colour: process.stdout.isTTY && !process.env.NO_COLOR }));
  if (o.report) process.stderr.write(`Report: ${join(o.report, 'report.html')}\n`);
  const { likelyWrong: w, pleaseCheck: c } = result.summary;
  if (!result.complete) process.exitCode = 2;
  else if (o['fail-on'] !== 'never' && (w || (o['fail-on'] === 'please-check' && c))) process.exitCode = 1;
}

// Stopped by a person, a closed window or a time limit: leave through the door, so that the old browser is cleaned up.
for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) process.once(signal, () => process.exit(code));

main().catch((e) => { process.stderr.write(`Could not check: ${e.message}\n`); process.exitCode = 2; })
  // Downloads that are still hanging must not keep the command open. The server for assistants has to stay, of course.
  .finally(() => { if (process.argv[2] !== 'mcp') setTimeout(() => process.exit(), 300); });
