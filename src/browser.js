// Starts an old browser that cannot reach the internet, and opens one page in it.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Cdp } from './cdp.js';
import { fetchOnce } from './fetcher.js';
import { detail } from './png.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export async function startBrowser({ path, libraries = '', sandbox = true }) {
  const profile = mkdtempSync(join(tmpdir(), 'old-screen-doctor-'));
  const p = spawn(path, [
    '--headless', '--disable-gpu', '--remote-debugging-port=0', '--remote-allow-origins=*', `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-extensions',
    '--mute-audio', '--hide-scrollbars', '--disable-dev-shm-usage',
    '--force-webrtc-ip-handling-policy=disable_non_proxied_udp', '--webrtc-ip-handling-policy=disable_non_proxied_udp', '--block-new-web-contents',
    // Frames of other sites stay in the same process, so that what we block is blocked there too.
    '--disable-site-isolation-trials', '--disable-features=IsolateOrigins,site-per-process',
    // No way out: every name fails. Files only arrive through fetcher.js.
    '--host-resolver-rules=MAP * ~NOTFOUND', '--proxy-server=http://127.0.0.1:9', '--proxy-bypass-list=<-loopback>',
    ...(sandbox ? [] : ['--no-sandbox']),
    'about:blank',
  ], { env: { PATH: process.env.PATH, HOME: profile, LANG: 'en_ZA.UTF-8', LD_LIBRARY_PATH: libraries }, stdio: ['ignore', 'ignore', 'pipe'] });
  const gone = new Promise((r) => p.once('exit', r));
  const close = async () => {
    if (p.exitCode === null && p.signalCode === null) { p.kill(); await Promise.race([gone, wait(2000)]); if (p.exitCode === null && p.signalCode === null) { p.kill('SIGKILL'); await gone; } }
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  };
  let said = '';
  try {
    const port = await new Promise((ok, no) => {
      const t = setTimeout(() => no(new Error('The old browser did not start within 20 s')), 20000);
      const done = (f, v) => { clearTimeout(t); f(v); };
      p.once('error', (e) => done(no, new Error(`The browser could not be started: ${e.message}`)));
      p.stderr.on('data', (d) => { said = (said + d).slice(-4000); const m = /DevTools listening on ws:\/\/[^:]+:(\d+)/.exec(said); if (m) done(ok, m[1]); });
      p.once('exit', () => {
        if (/No usable sandbox|SUID sandbox|without --no-sandbox|namespace sandbox/i.test(said)) {
          return done(no, new Error('This computer does not let the old browser use its safety box (sandbox). If the page is your own, run again with --no-sandbox.'));
        }
        const missing = /while loading shared libraries: (\S+):/.exec(said);
        done(no, new Error(missing ? `The old browser needs a library that is missing here: ${missing[1]}. See "Missing libraries" in the README.` : `The old browser stopped at once: ${said.trim().split('\n').pop() ?? 'no message'}`));
      });
    });
    return { port, close, version: (await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()).Browser };
  } catch (e) { await close(); throw e; }
}

/* Runs in every page and frame before anything else. Video calls send network packets straight past a proxy (our tests
   caught that in Chromium 63, where the switch against it does nothing), and a new window would be outside our control. */
const LOCK = `(function () {
  function none() { throw new DOMException('Video calls are switched off in this check', 'NotSupportedError'); }
  ['RTCPeerConnection', 'webkitRTCPeerConnection', 'mozRTCPeerConnection', 'RTCDataChannel', 'WebTransport', 'RTCIceGatherer'].forEach(function (n) {
    if (n in window) Object.defineProperty(window, n, { value: none, writable: false, configurable: false });
  });
  Object.defineProperty(window, 'open', { value: function () { return null; }, writable: false, configurable: false });
  function here(e) { for (var a = e.target; a; a = a.parentNode) if (a.target && a.target !== '_self') { if (a.tagName === 'A' || a.tagName === 'AREA' || a.tagName === 'FORM') { e.preventDefault(); return; } } }
  window.addEventListener('click', here, true); window.addEventListener('submit', here, true);
})();`;

const DROP = /^(content-encoding|content-length|transfer-encoding|connection|keep-alive|alt-svc|strict-transport-security)$/i;

/** Response headers as pairs, without the ones that no longer fit once we have unpacked the file. */
function headerPairs(raw, { secure, translated }) {
  const out = [];
  for (let i = 0; i < raw.length; i += 2) {
    let [name, value] = [raw[i], raw[i + 1]];
    if (DROP.test(name)) continue;
    if (/^content-security-policy/i.test(name)) {
      if (translated) continue; // a translated file no longer matches the fingerprints in this rule
      if (!secure) value = value.replace(/upgrade-insecure-requests;?/gi, '');
    }
    out.push([name, value.replace(/[\r\n]+/g, ' ')]);
  }
  return out;
}

/** Fetches a file. For a picture or script, redirects are followed here; for a page, the new address is returned as `goTo`. */
async function fetchFile(link, options, isPage) {
  let at = link;
  for (let hop = 0; hop < 10; hop++) {
    // One second chance: on a poor line a single file is easily lost, and the answer would be wrong without it.
    const got = await fetchOnce(at, options).catch(() => fetchOnce(at, options));
    if (![301, 302, 303, 307, 308].includes(got.status) || !got.headers.location) return got;
    at = new URL(got.headers.location, at).href;
    if (!/^https?:/.test(at)) throw new Error('Redirect to something that is not a web address');
    if (isPage) return { ...got, goTo: at };
    // Never hand a sign-in to another site.
    if (new URL(at).origin !== new URL(link).origin) options = { ...options, headers: Object.fromEntries(Object.entries(options.headers).filter(([k]) => !/^(cookie|authorization)$/i.test(k))) };
  }
  throw new Error('Too many redirects');
}

/** Three generations of the same command. */
async function intercept(cdp, handle) {
  try {
    await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
    cdp.on('Fetch.requestPaused', (e) => handle(e.request, e.resourceType, {
      fulfil: (status, headers, body) => cdp.send('Fetch.fulfillRequest', { requestId: e.requestId, responseCode: status, responseHeaders: headers.map(([name, value]) => ({ name, value })), body: body.toString('base64') }),
      fail: (reason) => cdp.send('Fetch.failRequest', { requestId: e.requestId, errorReason: reason }),
    }));
    return;
  } catch (e) { if (!/wasn't found/.test(e.message)) throw e; }
  cdp.on('Network.requestIntercepted', (e) => handle(e.request, e.resourceType, {
    fulfil: (status, headers, body) => {
      const head = `HTTP/1.1 ${status} -\r\n${headers.map(([n, v]) => `${n}: ${v}\r\n`).join('')}Content-Length: ${body.length}\r\n\r\n`;
      return cdp.send('Network.continueInterceptedRequest', { interceptionId: e.interceptionId, rawResponse: Buffer.concat([Buffer.from(head, 'latin1'), body]).toString('base64') });
    },
    fail: (reason) => cdp.send('Network.continueInterceptedRequest', { interceptionId: e.interceptionId, errorReason: reason }),
  }));
  try { await cdp.send('Network.setRequestInterception', { patterns: [{ urlPattern: '*' }] }); } catch (e) {
    if (!/wasn't found/.test(e.message)) throw e;
    await cdp.send('Network.setRequestInterceptionEnabled', { enabled: true, patterns: ['*'] });
  }
}

/**
 * Opens a page and records what happened.
 * @param {object} o
 * @param {(file: {url:string, kind:string, body:Buffer, mime:string}) => Buffer} [o.translate] changes a file on its way in
 * @param {string} [o.before] script that runs before the page's own scripts
 * @param {Map} [o.cache] files already fetched, shared between runs so that each file is asked for once
 */
export async function openPage(browser, url, { width = 1920, height = 1080, userAgent, allowPrivate = false, translate, before, cache = new Map(), patience = 120000, settle = 1500 } = {}) {
  let r = await fetch(`http://127.0.0.1:${browser.port}/json/new?about:blank`, { method: 'PUT' });
  if (!r.ok) r = await fetch(`http://127.0.0.1:${browser.port}/json/new?about:blank`);
  const target = await r.json();
  const cdp = await Cdp.connect(target.webSocketDebuggerUrl);
  const seen = { url, files: new Map(), errors: [], unreadable: [], blocked: [], failed: [] };
  const scripts = new Map(), onTheWay = new Set();
  let mainAddress = new URL(url).href.split('#')[0];
  let pending = 0, lastChange = Date.now(), loaded = false, over = false;

  await Promise.all(['Page', 'Network', 'Runtime', 'Debugger'].map((d) => cdp.send(`${d}.enable`)));
  cdp.on('Debugger.scriptParsed', (e) => scripts.set(e.scriptId, e.url));
  // Without an address it is a trial by the page itself (new Function), often on purpose. If it does harm, an error follows.
  cdp.on('Debugger.scriptFailedToParse', (e) => { scripts.set(e.scriptId, e.url); if (e.url) seen.unreadable.push({ url: e.url, scriptId: e.scriptId, startLine: e.startLine, startColumn: e.startColumn }); });
  cdp.on('Debugger.paused', () => cdp.send('Debugger.resume').catch(() => {}));
  cdp.on('Runtime.exceptionThrown', ({ exceptionDetails: d }) => {
    const top = d.stackTrace?.callFrames?.[0];
    const message = (d.exception?.description ?? d.exception?.value ?? d.text ?? '').toString().split('\n    at ')[0].slice(0, 400);
    seen.errors.push({ message, url: d.url || top?.url || scripts.get(d.scriptId) || '', line: (d.lineNumber ?? top?.lineNumber ?? 0) + 1, column: d.columnNumber ?? top?.columnNumber ?? 0 });
  });
  cdp.on('Page.javascriptDialogOpening', () => cdp.send('Page.handleJavaScriptDialog', { accept: false }).catch(() => {}));
  cdp.on('Page.loadEventFired', () => { loaded = true; lastChange = Date.now(); });

  await intercept(cdp, async (request, kind, answer) => {
    if (over) return answer.fail('Aborted').catch(() => {});
    const link = request.url.split('#')[0];
    if (!/^https?:/.test(link)) return answer.fail('Failed').catch(() => {});
    if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method)) {
      seen.blocked.push({ method: request.method, url: link });
      return answer.fail('BlockedByClient').catch(() => answer.fail('Failed')).catch(() => {});
    }
    pending += 1; lastChange = Date.now();
    const waiting = { url: link, kind, waiting: true };
    onTheWay.add(waiting);
    try {
      const key = `${request.method} ${link}`;
      if (!cache.has(key)) {
        const headers = Object.fromEntries(Object.entries(request.headers).filter(([k]) => !/^(host|accept-encoding|connection|x-devtools.*)$/i.test(k)));
        cache.set(key, fetchFile(link, { headers, allowPrivate, method: request.method }, kind === 'Document'));
      }
      const got = await cache.get(key);
      if (got.goTo) {
        if (link === mainAddress) mainAddress = got.goTo.split('#')[0];
        // The oldest engines cannot take a redirect from us, so the page is sent on in a way that all of them know.
        const page = `<!doctype html><meta http-equiv="refresh" content="0;url=${got.goTo.replace(/[&"<>]/g, (c) => `&#${c.charCodeAt(0)};`)}">`;
        await answer.fulfil(200, [['Content-Type', 'text/html'], ...headerPairs(got.rawHeaders, { secure: true }).filter(([n]) => /^set-cookie$/i.test(n))], Buffer.from(page));
        return;
      }
      const mime = (got.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
      let body = got.body;
      const what = /javascript|ecmascript/.test(mime) ? 'js' : mime === 'text/css' ? 'css' : mime === 'text/html' ? 'html' : 'other';
      if (what !== 'other' && got.status < 300) {
        seen.files.set(link, { kind: what, text: body.toString('utf8'), main: link === mainAddress });
        if (translate) body = translate({ url: link, kind: what, body });
      }
      if (got.status >= 400) seen.failed.push({ url: link, kind, status: got.status });
      await answer.fulfil(got.status, headerPairs(got.rawHeaders, { secure: url.startsWith('https:'), translated: Boolean(translate) }), body);
    } catch (e) {
      if (!over) seen.failed.push({ url: link, kind, error: e.message });
      await answer.fail('Failed').catch(() => {});
    } finally { onTheWay.delete(waiting); pending -= 1; lastChange = Date.now(); }
  });

  if (userAgent) await cdp.send('Network.setUserAgentOverride', { userAgent });
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  for (const source of [LOCK, before].filter(Boolean)) {
    try { await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source }); } catch { await cdp.send('Page.addScriptToEvaluateOnLoad', { scriptSource: source }); }
  }
  // Whatever still manages to open a window of its own is closed at once.
  const known = new Set((await (await fetch(`http://127.0.0.1:${browser.port}/json`)).json()).map((x) => x.id));
  cdp.on('Target.targetCreated', ({ targetInfo: t }) => { if (t.type === 'page' && !known.has(t.targetId)) cdp.send('Target.closeTarget', { targetId: t.targetId }).catch(() => {}); });
  await cdp.send('Target.setDiscoverTargets', { discover: true }).catch(() => {});

  const started = Date.now();
  cdp.send('Page.navigate', { url }, patience).catch((e) => { seen.navigation = e.message; });
  while (Date.now() - started < patience) {
    await wait(100);
    const quiet = Date.now() - lastChange;
    // Files that make the page are waited for. A film, a live feed or a counter may stay open for ever, so those are not.
    const needed = [...onTheWay].some((w) => ['Document', 'Script', 'Stylesheet'].includes(w.kind));
    if (loaded && quiet > settle && (pending === 0 || (!needed && quiet > settle + 3000))) break;
  }
  const late = [...onTheWay].filter((w) => ['Document', 'Script', 'Stylesheet'].includes(w.kind));
  seen.waitedTooLong = !loaded || late.length > 0;
  seen.failed.push(...late);
  const main = seen.failed.find((f) => f.url === url.split('#')[0] || f.url === `${url}/`);
  if (seen.files.size === 0 && main) { over = true; cdp.close(); throw new Error(`The page could not be fetched: ${main.waiting ? `no answer in ${patience / 1000} seconds` : main.error ?? `answer ${main.status}`}`); }
  // Text of scripts that are written inside the page or made while it runs.
  for (const u of seen.unreadable) u.source = await cdp.send('Debugger.getScriptSource', { scriptId: u.scriptId }).then((s) => s.scriptSource, () => undefined);
  seen.picture = Buffer.from((await cdp.send('Page.captureScreenshot', { format: 'png' })).data, 'base64');
  seen.detail = detail(seen.picture);
  seen.finalUrl = await cdp.run('location.href').catch(() => url);
  return { seen, cdp, close: async () => { over = true; cdp.close(); await fetch(`http://127.0.0.1:${browser.port}/json/close/${target.id}`).catch(() => {}); } };
}
