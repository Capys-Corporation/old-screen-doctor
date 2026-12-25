// One self-contained page with the pictures and the findings. It asks nothing from the internet.
import { clean, headline, proofLine } from './print.js';

const esc = (s) => clean(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const WORD = { 'likely-wrong': 'Likely wrong', 'please-check': 'Please check', note: 'Note' };
const picture = (png, title, text) => `<figure><div class="set"><img alt="${esc(title)}: ${esc(text)}" src="data:image/png;base64,${png.toString('base64')}"></div><figcaption><b>${esc(title)}</b> ${esc(text)}</figcaption></figure>`;

export function toHtml(r, pictures) {
  const tvs = r.screen.likeTvs.join(' and ');
  const tone = r.summary.likelyWrong ? 'bad' : r.summary.pleaseCheck ? 'look' : 'good';
  const cards = r.findings.map((f) => `<li class="${f.level}"><p class="level">${WORD[f.level]}</p><h3>${esc(f.title)}</h3><p>${esc(f.detail)}</p>${f.where ? `<p class="where">${esc(f.where)}</p>` : ''}${f.evidence ? `<pre>${esc(f.evidence)}</pre>` : ''}${f.howToFix ? `<p class="fix"><b>How to fix</b> ${esc(f.howToFix)}</p>` : ''}</li>`).join('');
  return `<!doctype html>
<html lang="en-ZA"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><title>${esc(headline(r))}</title>
<style>
:root{color-scheme:light dark;--page:#f4f2ee;--card:#fff;--ink:#1d2329;--soft:#58616b;--line:#d9d5cc;--bad:#b3261e;--look:#8a5a00;--good:#1c6b45;--note:#2c5d8f;--set:#22262b}
@media (prefers-color-scheme:dark){:root{--page:#14171a;--card:#1d2226;--ink:#eceae5;--soft:#a5adb5;--line:#343b42;--bad:#ff9c92;--look:#f0c069;--good:#7fd6a6;--note:#93c1ee;--set:#000}}
*{box-sizing:border-box}body{margin:0;background:var(--page);color:var(--ink);font:1rem/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:68rem;margin:0 auto;padding:clamp(1.25rem,4vw,3rem) clamp(1rem,4vw,2rem)}
h1{font-size:clamp(1.6rem,4.5vw,2.5rem);line-height:1.15;margin:.2rem 0 .8rem;text-wrap:balance;max-width:26ch}h1.bad{color:var(--bad)}h1.look{color:var(--look)}h1.good{color:var(--good)}
h2{font-size:1.25rem;margin:2.5rem 0 .75rem}h3{font-size:1.1rem;margin:.1rem 0 .35rem;overflow-wrap:anywhere}p{margin:0 0 .5rem;max-width:70ch}
.about{color:var(--soft);overflow-wrap:anywhere}.screens{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,26rem),1fr));gap:1.5rem;margin-top:2rem}
figure{margin:0}.set{background:var(--set);padding:.6rem;border-radius:.6rem}.set img{display:block;width:100%;height:auto;border-radius:.15rem;background:#fff}
.set::after{content:"";display:block;width:34%;height:.35rem;margin:.6rem auto -.95rem;background:var(--set);border-radius:0 0 .3rem .3rem}figcaption{margin-top:1.1rem;color:var(--soft)}figcaption b{color:var(--ink)}
ol{list-style:none;margin:0;padding:0;display:grid;gap:.9rem}li{background:var(--card);border:1px solid var(--line);border-radius:.6rem;padding:1rem 1.15rem}
.level{font-weight:700;font-size:.9rem;margin:0}.likely-wrong .level{color:var(--bad)}.please-check .level{color:var(--look)}.note .level{color:var(--note)}
.where{font-family:ui-monospace,Consolas,monospace;font-size:.875rem;color:var(--soft);overflow-wrap:anywhere}pre{margin:.4rem 0 .7rem;padding:.6rem .75rem;background:var(--page);border-radius:.35rem;white-space:pre-wrap;overflow-wrap:anywhere;font:.875rem/1.5 ui-monospace,Consolas,monospace}
.not{color:var(--soft);padding-left:1.1rem;margin:0}.not li{all:revert;margin:.25rem 0;max-width:75ch}footer{margin-top:2.5rem;padding-top:1rem;border-top:1px solid var(--line);color:var(--soft);font-size:.9rem}
</style></head><body><main>
<p class="about">${esc(r.target)}</p><h1 class="${tone}">${esc(headline(r))}</h1>
${proofLine(r) ? `<p>${esc(proofLine(r))}</p>
` : ''}<p class="about">Seen in Chromium ${r.screen.chrome}${tvs ? `, the version in ${esc(tvs)} TVs` : ''}, at ${r.screen.width} by ${r.screen.height}.</p>
<div class="screens">${picture(pictures.asIs, 'As it is.', r.drawn ? 'What the old browser shows today.' : 'What the old browser shows today: nothing.')}${pictures.translated ? picture(pictures.translated, 'After translating the files.', `Same browser, same page, only the ${r.proof.with} changed.`) : ''}</div>
<h2>${r.findings.length ? 'What we found' : 'Nothing found'}</h2><ol>${cards}</ol>
<h2>Not checked</h2><ul class="not">${r.notChecked.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>
<footer>Made by old-screen-doctor ${esc(r.version)} on ${esc(r.checkedAt.slice(0, 16).replace('T', ' '))} UTC. A pass means nothing was found in this engine, not that the TV itself was tested.</footer>
</main></body></html>
`;
}
