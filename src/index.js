// The check itself: open the page in the old engine, find what it could not read, and prove the cause.
import { readFileSync } from 'node:fs';
import { openPage, startBrowser } from './browser.js';
import { ENGINES, SCREENS, getEngine, pickEngine } from './engines.js';
import { missingBuiltIn, since } from './facts.js';
import { isBlank } from './png.js';
import { cleanAll } from './print.js';
import { inlineScripts, makeTranslator, standIns } from './repair.js';
import { checkStyles } from './styles.js';
import { snippet, unreadableSyntax } from './syntax.js';
import { openTarget } from './target.js';

export { ENGINES, SCREENS, pickEngine, unreadableSyntax };
export const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

const short = (url, base) => { try { const u = new URL(url), b = new URL(base); return u.origin === b.origin ? u.pathname + u.search : u.host + u.pathname; } catch { return url || 'a script made by the page'; } };
const list = (items, most = 4) => items.slice(0, most).join(', ') + (items.length > most ? ` and ${items.length - most} more` : '');
// Losing these changes how something moves or which font shape is used, not whether you can use the page.
const DECORATION = new Set(['@starting-style', '@view-transition', '@font-feature-values', '@font-palette-values', '@counter-style']);
const buildHint = (chrome, next) => (next ? `This site is made with Next.js. Put "browserslist": "chrome ${chrome}" in package.json, and name packages that are still too new in "transpilePackages".` : `Set the target of your build tool to chrome${chrome} (for example Vite "build.target", esbuild "--target", Babel "targets") and check that it also translates the packages in node_modules.`);

/* Runs inside the old browser, so it is written in old JavaScript. */
/* eslint-disable no-var */
function measureText(smallest) {
  var walk = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT, null, false), n, small = 0, all = 0, least = 999, samples = [], seen = [];
  while ((n = walk.nextNode())) {
    var t = n.nodeValue.trim(), el = n.parentElement;
    if (t.length < 2 || !el || seen.indexOf(el) >= 0 || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|OPTION)$/.test(el.tagName)) continue;
    if (seen.length < 5000) seen.push(el);
    var b = el.getBoundingClientRect(), s = getComputedStyle(el);
    if (b.width < 2 || b.height < 2 || s.visibility === 'hidden' || +s.opacity === 0) continue;
    var size = parseFloat(s.fontSize);
    all += 1; if (size < least) least = size;
    if (size < smallest) { small += 1; samples.push([size, t.slice(0, 50)]); }
  }
  samples.sort(function (x, y) { return x[0] - y[0]; });
  return { all: all, small: small, least: least, samples: samples.slice(0, 5) };
}

/** Code and place for a script the engine refused. */
function readUnreadable(u, seen, chrome) {
  const file = seen.files.get((u.url ?? '').split('#')[0]);
  const isPage = file?.kind === 'html';
  const code = file && !isPage ? file.text : u.source;
  if (!code) return { url: u.url, found: [], readable: true };
  const r = unreadableSyntax(code, chrome);
  const shift = isPage ? u.startLine ?? 0 : 0;
  return { url: u.url, inPage: isPage, foreign: isPage && !file.main, readable: r.readable, error: r.error, found: r.found.map((f) => ({ ...f, code: snippet(code, f.line, f.column), line: f.line + shift })) };
}

// A script that cannot be read also gives an error; that is one fault, not two.
const faults = (seen) => seen.unreadable.length + seen.errors.filter((e) => !/SyntaxError/.test(e.message)).length;

/**
 * Checks one page.
 * @param {string} target web address or folder
 * `alsoAllow` names other sites on private addresses that the page may use, such as a local API at http://localhost:3000.
 * @param {{ screen?: string|number, path?: string, sandbox?: boolean, width?: number, height?: number, prove?: boolean, wait?: number, alsoAllow?: string[], say?: (text: string) => void }} [o]
 */
export async function check(target, { screen = 63, path, sandbox = true, width = 1920, height = 1080, prove = true, userAgent, wait = 3, alsoAllow = [], say = () => {} } = {}) {
  const { chrome, exact, asked } = pickEngine(screen);
  const also = alsoAllow.map((a) => { if (!URL.canParse(a) || !/^https?:/.test(a)) throw new Error(`"${a}" is not a web address such as http://localhost:3000.`); return new URL(a).origin; });
  const place = await openTarget(target, { path });
  let browser;
  const findings = [], notChecked = [], pictures = {};
  const add = (id, level, title, detail, extra = {}) => findings.push({ id, level, title, detail, where: null, evidence: null, howToFix: null, ...extra });
  try {
    browser = await startBrowser({ ...(await getEngine(chrome, { say })), sandbox, chrome });
    if (!browser.noNetwork) say('Note: this runs without the safety box, so only open pages that you trust.');
    const ua = userAgent ?? `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${browser.version.replace(/^\D+/, '')} Safari/537.36`;
    const cache = new Map();
    const open = (extra) => openPage(browser, place.url, { width, height, userAgent: ua, home: place.private ? new URL(place.url).origin : null, also, cache, settle: wait * 1000, ...extra });
    say(`Opening ${place.name} in Chromium ${chrome}`);

    const first = await open();
    const { seen } = first;
    const main = place.url;
    pictures.asIs = seen.picture;
    const blank = isBlank(seen.detail);
    const refused = seen.unreadable.map((u) => readUnreadable(u, seen, chrome));
    const missing = new Map();
    const otherErrors = [];
    for (const e of seen.errors) {
      const m = missingBuiltIn(e.message, chrome);
      if (m) { const old = missing.get(m.name); if (old) old.count += 1; else missing.set(m.name, { ...m, ...e, count: 1 }); } else if (!/^(Uncaught )?SyntaxError/.test(e.message)) otherErrors.push(e);
    }

    // Styles and text are read while the page is still open.
    const sheets = [...seen.files].filter(([, f]) => f.kind === 'css').map(([url, f]) => ({ url, text: f.text }));
    const inPage = await first.cdp.run('[].map.call(document.querySelectorAll("style"), function (s) { return s.textContent; })').catch(() => []);
    inPage.forEach((text, i) => text.trim() && sheets.push({ url: `${main}#style-${i + 1}`, text }));
    const styles = await checkStyles(first.cdp, sheets, chrome).catch((e) => { notChecked.push(`Styles: ${e.message}`); return { found: [], unreadable: [], rules: 0, things: 0 }; });
    const smallest = Math.round((20 * height) / 1080);
    const text = await first.cdp.run(measureText, smallest).catch(() => null);
    await first.close();

    const own = seen.failed.filter((f) => !/favicon/.test(f.url));
    // Without its own scripts and styles we did not see the page that visitors see.
    const lost = own.filter((f) => (f.error || f.waiting) && (f.kind === 'Stylesheet' || (f.kind === 'Script' && new URL(f.url).origin === new URL(seen.finalUrl ?? main).origin)));

    // Proof: the same page again, with only the language of its files changed.
    let proof = null;
    if (prove && !lost.length && (blank || faults(seen))) {
      const steps = [
        ['scripts', { scripts: true }, null],
        ['scripts and stand-ins', { scripts: true }, standIns()],
        ['scripts, stand-ins and styles', { scripts: true, styles: true }, standIns()],
      ];
      for (const [name, options, before] of steps) {
        if (name === 'scripts' && !seen.unreadable.length) continue;
        if (name.endsWith('styles') && !blank) continue;
        say(`Trying again with translated ${name}`);
        const t = makeTranslator({ chrome, ...options });
        const again = await open({ translate: t.translate, before });
        await again.close();
        // Once the scripts can be read they get further, and may then miss something else. Say so now, not after the next build.
        if (name === 'scripts') for (const e of again.seen.errors) { const m = missingBuiltIn(e.message, chrome); if (m && !missing.has(m.name)) missing.set(m.name, { ...m, ...e, count: 1, later: true }); }
        const now = { name, blank: isBlank(again.seen.detail), faults: faults(again.seen), detail: again.seen.detail, problems: t.problems, changed: t.changed.size };
        const drew = blank && !now.blank;
        const better = (drew && !proof?.drew) || ((drew || !blank) && now.faults < (proof?.faults ?? faults(seen)));
        if (better) { proof = { ...now, drew }; pictures.translated = again.seen.picture; }
        if ((drew || !blank) && !now.faults) break;
        if (t.problems.length) t.problems.slice(0, 3).map((x) => `Could not translate ${short(x.url, main)}: ${x.message}`).filter((x) => !notChecked.includes(x)).forEach((x) => notChecked.push(x));
      }
    }

    // Now the findings, worst first.
    const known = refused.some((r) => r.found.length) || missing.size > 0;
    if (blank && !lost.length) {
      add('blank-screen', 'likely-wrong', 'The screen stays blank',
        proof?.drew ? `Proved: with translated ${proof.name} the same page draws in the same browser.` : known ? 'The page draws nothing. The causes below were found, but translating the files did not make it draw, so there may be another cause.' : 'The page draws nothing, and no cause to do with its age was found. It may be blank in a new browser too, need a sign-in, or need longer to load.',
        { where: place.folder ? new URL(main).pathname : main, evidence: seen.detail ? `Only ${(seen.detail * 100).toFixed(3)}% of the picture has any detail.` : 'The whole picture is one plain colour or a soft fade.' });
    }
    const next = [...seen.files.keys()].some((u) => u.includes('/_next/'));
    const hint = buildHint(chrome, next);
    const reasons = (rs) => { const all = new Map(); for (const r of rs) for (const f of r.found) if (!all.has(f.name)) all.set(f.name, f.since); return [...all].map(([n, s]) => `${n} (new in Chrome ${s})`); };
    const details = (r) => ({ file: short(r.url, main), found: r.found.map(({ name, since: s, line, column, count }) => ({ name, since: s, line, column: column + 1, count })) });
    // Many files with the same illness are one finding, not many.
    const mine = refused.filter((r) => !r.foreign);
    const groups = mine.length > 3 ? [mine] : mine.map((r) => [r]);
    for (const g of groups) {
      const r = g.find((x) => x.found.length) ?? g[0];
      const name = short(r.url, main);
      const worst = r.found[0];
      const why = reasons(g);
      add('script-refused', 'likely-wrong', g.length > 1 ? `${g.length} scripts cannot be read, so none of them run` : `${r.inPage ? 'A script inside the page' : name} cannot be read, so none of it runs`,
        `${why.length ? `${g.length > 1 ? 'They use' : 'It uses'} ${list(why, 3)}.` : `The engine refused it${r.error ? `: ${r.error}` : ''}. We could not name the reason.`}${g.length > 1 ? ' The first one is shown here; the JSON report lists them all.' : ''}`,
        { where: worst ? `${name}:${worst.line}:${worst.column + 1}` : name, evidence: worst?.code ?? null, howToFix: hint, details: g.map(details) });
    }
    for (const r of refused.filter((x) => x.foreign)) {
      const host = new URL(r.url).host;
      add('frame-script-refused', 'please-check', `A script in the frame from ${host} cannot be read`, `${r.found.length ? `It uses ${list(reasons([r]), 3)}. ` : ''}That part of the page belongs to ${host}, so only they can change it.`, { where: host, howToFix: `Check what your page looks like without it, or ask ${host} which browsers they support.` });
    }
    for (const m of missing.values()) {
      add('missing-built-in', 'likely-wrong', `${m.name} does not exist here`, `${m.later ? 'You will meet this one after the scripts above are translated. ' : ''}It came with Chrome ${m.since}. The script stops at this point${m.count > 1 ? `; it happened ${m.count} times` : ''}.`,
        { where: m.later ? short(m.url, main) : `${short(m.url, main)}:${m.line}:${m.column + 1}`, evidence: m.message, howToFix: `Load a stand-in (polyfill) before your own scripts, or use an older way to do the same. Changing the build target does not add it.` });
    }
    const fixedOthers = proof && proof.faults === 0 && otherErrors.length > 0;
    for (const e of otherErrors.slice(0, 5)) {
      add('script-error', fixedOthers ? 'likely-wrong' : 'please-check', 'A script stopped with an error', fixedOthers ? 'It goes away when the scripts are translated, so it comes from the age of the browser.' : 'We could not tell if this has to do with the age of the browser. Check if it also happens in a new one.', { where: `${short(e.url, main)}:${e.line}:${e.column + 1}`, evidence: e.message });
    }

    const touches = styles.found.filter((s) => s.touch);
    for (const s of styles.found.filter((x) => !x.touch).slice(0, 12)) {
      const w = s.where[0];
      const touched = s.count ? `${s.count} ${s.count === 1 ? 'thing' : 'things'} on this page` : null;
      const base = { where: `${short(w.url, main)}:${w.line}`, evidence: w.text, uses: s.uses };
      if (s.kind === 'at-rule') {
        const share = styles.rules ? (s.lost * s.uses) / styles.rules : 0;
        add('style-block-ignored', s.name === '@layer' && s.lost > 5 ? 'likely-wrong' : DECORATION.has(s.name) ? 'note' : 'please-check', `Everything inside ${s.name} is ignored`, `${s.name} came with Chrome ${s.since}. The first of ${s.uses} such ${s.uses === 1 ? 'block' : 'blocks'} holds ${s.lost} ${s.lost === 1 ? 'rule' : 'rules'}${share > 0.5 ? ', which is most of the styles' : ''}.`, { ...base, howToFix: s.name === '@layer' ? 'Unpack the layers in your build, for example with @csstools/postcss-cascade-layers.' : 'Give a simple version outside the block first.' });
      } else if (s.kind === 'nesting') add('style-block-ignored', 'please-check', 'Rules inside other rules are ignored', `Nesting came with Chrome 112; ${s.uses} ${s.uses === 1 ? 'rule is' : 'rules are'} lost.`, { ...base, howToFix: 'Unpack nesting in your build, for example with postcss-nesting.' });
      else if (s.kind === 'selector') add('style-rule-ignored', 'please-check', `Rules with ${s.name} are dropped whole`, `${s.name} came with Chrome ${s.since}. One unknown part drops the complete rule, also for the other selectors in it.`, { ...base, howToFix: `Put the ${s.name} part in a rule of its own.` });
      else if (s.kind === 'media') add('style-rule-ignored', 'please-check', 'A screen-size rule is not understood', `The form with < and > came with Chrome 104, so ${s.name} never applies.`, { ...base, howToFix: 'Write min-width or max-width.' });
      else if (s.kind === 'flex-gap') add('style-ignored', 'please-check', 'Space between items is missing', `gap in a flex row came with Chrome 84. ${touched} ${s.count === 1 ? 'sits' : 'sit'} against each other${s.sample ? `, for example <${s.sample}>` : ''}.`, { ...base, howToFix: 'Use margins on the items, or grid with grid-gap.' });
      else if (s.kind === 'grid-gap') add('style-ignored', 'please-check', 'Space between items is missing', `gap in a grid came with Chrome 66; before that it was called grid-gap. ${touched} ${s.count === 1 ? 'has' : 'have'} no space between the parts.`, { ...base, howToFix: 'Write grid-gap on the line above.' });
      else add('style-ignored', 'please-check', `${s.name} is ignored`, `It came with Chrome ${s.since} and touches ${touched}.${s.beatsFallback ? ' The older value next to it does not help: a value with var() always wins first and only then fails.' : ''}`, { ...base, howToFix: s.beatsFallback ? 'Put the new value inside @supports, so that the older one stays in use.' : 'Give an older value first, on the line above.' });
    }
    if (touches.length) add('finishing-touches', 'note', `${touches.length} finishing ${touches.length === 1 ? 'touch is' : 'touches are'} ignored`, `${list(touches.map((s) => s.name), 8)}. The page looks a little plainer, but nothing moves out of place.`, { where: `${short(touches[0].where[0].url, main)}:${touches[0].where[0].line}`, evidence: touches[0].where[0].text });
    if (styles.unreadable.length) add('style-unreadable', 'note', 'A style file has a mistake in it', styles.unreadable[0].message, { where: short(styles.unreadable[0].url, main) });

    if (!blank && text?.small) {
      add('small-text', 'please-check', 'Some text is small for a couch', `${text.small} of ${text.all} pieces of text are under ${smallest} pixels, the smallest size in LG's guide for TVs. The smallest is ${Math.round(text.least)} pixels.`, { where: place.folder ? new URL(main).pathname : main, evidence: text.samples.map(([size, t]) => `${Math.round(size)} px: ${t}`).join(' · '), howToFix: 'Make text larger on wide screens that are far away.' });
    }
    if (lost.length) add('page-incomplete', 'please-check', 'The page did not load completely, so there is no verdict', `${lost.length} style or script ${lost.length === 1 ? 'file' : 'files'} did not arrive, also not the second time. Check the connection and try again.`, { where: short(lost[0].url, main), evidence: list(lost.map((f) => `${short(f.url, main)}: ${f.error ?? 'still on its way after two minutes'}`), 3) });
    else if (own.length) add('file-missing', 'note', `${own.length} ${own.length === 1 ? 'file' : 'files'} did not arrive`, 'This is not about the age of the browser, but it can change what you see.', { where: short(own[0].url, main), evidence: list(own.map((f) => `${short(f.url, main)} (${f.error ?? f.status ?? 'still on its way'})`), 3) });

    if (seen.blocked.length) notChecked.push(`${seen.blocked.length} ${seen.blocked.length === 1 ? 'request that sends' : 'requests that send'} data (${list([...new Set(seen.blocked.map((b) => `${b.method} ${short(b.url, main)}`))], 2)}): this tool only reads, so it stopped them.`);
    if (seen.waitedTooLong) notChecked.push('The page was still loading after two minutes; it was judged as it stood.');
    if (blank) notChecked.push('Text size: there was nothing on the screen to measure.');
    notChecked.push('Video, sound, video calls, remote-control keys, memory limits and the TV maker\'s own changes: this is the same browser engine, not the TV itself.');
    if (!exact) notChecked.push(`Chrome ${asked} itself: we have no build of it, so the next older one (${chrome}) was used, which is stricter.`);

    const order = { 'likely-wrong': 0, 'please-check': 1, note: 2 };
    findings.sort((a, b) => order[a.level] - order[b.level]);
    const count = (l) => findings.filter((f) => f.level === l).length;
    return {
      result: cleanAll({
        tool: 'old-screen-doctor', version: VERSION, target: place.name, checkedAt: new Date().toISOString(),
        summary: { likelyWrong: count('likely-wrong'), pleaseCheck: count('please-check'), notes: count('note') },
        findings, notChecked,
        screen: { chrome, browser: browser.version, width, height, likeTvs: SCREENS.filter((s) => s.chrome === chrome).map((s) => s.name) },
        complete: !lost.length, drawn: !blank, proof: proof && { with: proof.name, drew: proof.drew, errorsBefore: faults(seen), errorsAfter: proof.faults },
      }),
      pictures,
    };
  } finally {
    await browser?.close();
    await place.close();
  }
}

/** Reads one script without opening a browser. */
export function checkScript(code, screen = 63) {
  const { chrome } = pickEngine(screen);
  const r = unreadableSyntax(code, chrome);
  return { chrome, readable: r.readable && !r.found.length, error: r.error ?? null, found: r.found.map((f) => ({ ...f, code: snippet(code, f.line, f.column) })) };
}

export { inlineScripts, since };
