// The answer as text for a terminal.
const paint = (on) => { const c = (n) => (s) => (on ? `\u001b[${n}m${s}\u001b[0m` : s); return { red: c('1;31'), yellow: c('1;33'), blue: c('1;34'), green: c('1;32'), dim: c(2), bold: c(1) }; };
const wrap = (text, width, pad) => { const out = []; let line = ''; for (const w of text.split(/\s+/)) { if (line && (line + w).length + 1 > width) { out.push(line); line = w; } else line = line ? `${line} ${w}` : w; } out.push(line); return out.join(`\n${pad}`); };
// Text from a web page must not be able to move the cursor or change colours in your terminal.
export const clean = (s) => String(s).replace(/\s*[\n\t]\s*/g, ' ').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]/g, ' ');

/** The same for every piece of text in an answer, so that no reader of it has to think of this. */
export const cleanAll = (v) => (typeof v === 'string' ? clean(v) : Array.isArray(v) ? v.map(cleanAll) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, cleanAll(x)])) : v);

export function headline(r) {
  const { likelyWrong: w, pleaseCheck: c } = r.summary;
  if (r.complete === false) return 'The page did not load completely, so there is no verdict.';
  if (!r.drawn) return r.proof?.drew ? 'The screen stays blank, and the cause is proved.' : 'The screen stays blank.';
  if (w) return `The page draws, but ${w} ${w === 1 ? 'thing is' : 'things are'} likely wrong.`;
  if (c) return `The page draws. ${c} ${c === 1 ? 'thing' : 'things'} to look at.`;
  return 'The page draws and nothing is likely wrong.';
}

/** What the second look showed, in one line. */
export function proofLine(r) {
  if (!r.proof) return null;
  const { with: what, drew, errorsBefore: a, errorsAfter: b } = r.proof;
  const change = b ? `${a} script ${a === 1 ? 'fault' : 'faults'} became ${b}` : a === 1 ? 'the script fault is gone' : `all ${a} script faults are gone`;
  return `Proof: with translated ${what}, ${drew ? 'the page draws' : change}${drew && a ? ` and ${change}` : ''}, in the same browser.`;
}

export function toText(r, { colour = false, width = 96 } = {}) {
  const p = paint(colour);
  const mark = { 'likely-wrong': p.red('LIKELY WRONG'), 'please-check': p.yellow('PLEASE CHECK'), note: p.blue('NOTE') };
  const like = r.screen.likeTvs.length ? ` (the version in ${r.screen.likeTvs.join(' and ')} TVs)` : '';
  const out = ['', p.bold(clean(r.target)), p.dim(`Chromium ${r.screen.chrome}${like}, ${r.screen.width}x${r.screen.height}`), '', (r.summary.likelyWrong ? p.red : r.summary.pleaseCheck ? p.yellow : p.green)(headline(r)), ...(proofLine(r) ? [proofLine(r)] : []), ''];
  for (const f of r.findings) {
    out.push(`${mark[f.level]}  ${p.bold(clean(f.title))}`, `  ${wrap(clean(f.detail), width - 2, '  ')}`);
    if (f.where) out.push(p.dim(`  at  ${clean(f.where)}`));
    if (f.evidence) out.push(p.dim(`      ${clean(f.evidence).slice(0, 220)}`));
    if (f.howToFix) out.push(`  fix ${wrap(clean(f.howToFix), width - 6, '      ')}`);
    out.push('');
  }
  out.push(p.dim('Not checked'), ...r.notChecked.map((n) => p.dim(`  - ${wrap(clean(n), width - 4, '    ')}`)), '');
  return out.join('\n');
}

export function toMarkdown(r) {
  const safe = (s) => clean(s).replace(/[\\`*_{}[\]<>|#@!]/g, '\\$&').replace(/\n/g, ' ');
  const code = (s) => `\`${clean(s).replace(/[`\n|]/g, ' ').slice(0, 160)}\``;
  const word = { 'likely-wrong': 'Likely wrong', 'please-check': 'Please check', note: 'Note' };
  return [`### ${safe(headline(r))}`, '', ...(proofLine(r) ? [safe(proofLine(r)), ''] : []), `${safe(r.target)} in Chromium ${r.screen.chrome}${r.screen.likeTvs.length ? `, the version in ${r.screen.likeTvs.join(' and ')} TVs` : ''}`, '',
    ...(r.findings.length ? ['| | What | Where | How to fix |', '|---|---|---|---|', ...r.findings.map((f) => `| ${word[f.level]} | **${safe(f.title)}** ${safe(f.detail)} | ${f.where ? code(f.where) : ''} | ${f.howToFix ? safe(f.howToFix) : ''} |`), ''] : []),
    '<details><summary>Not checked</summary>', '', ...r.notChecked.map((n) => `- ${safe(n)}`), '', '</details>', ''].join('\n');
}
