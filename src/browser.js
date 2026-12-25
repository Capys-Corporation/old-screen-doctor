// Starts an old browser that cannot reach the internet, and opens one page in it.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Cdp } from './cdp.js';
import { fetchFile } from './fetcher.js';
import { detail } from './png.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// A browser of our own must never outlive us, also when we are stopped halfway.
const running = new Set();
const stop = ({ p, profile }) => { try { process.kill(-p.pid, 'SIGKILL'); } catch { /* gone already */ } try { rmSync(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); } catch { /* the system clears its temporary folder */ } };
process.once('exit', () => running.forEach(stop));

/** Ways to start a program in a box of its own without any network. Linux allows it, unless a rule of the system says no. */
const BOXES = [['unshare', '--user', '--map-current-user', '--net', '--'], ['bwrap', '--die-with-parent', '--unshare-net', '--dev-bind', '/', '/', '--']];
/** Linux ends the browser for us when we are killed in a way that leaves no time to do it ourselves. */
const LEASH = ['setpriv', '--pdeathsig', 'KILL', '--'];
const works = ([c, ...a]) => spawnSync(c, [...a, 'true'], { stdio: 'ignore', timeout: 5000 }).status === 0;
let ways;
function findWays() {
  if (!ways) { const box = BOXES.find(works) ?? []; ways = { noNetwork: box.length > 0, before: works([...box, ...LEASH]) ? [...box, ...LEASH] : box }; }
  return ways;
}

const NO_BOX = `This computer does not let the old browser use its safety box. If the page is your own, run again with --no-sandbox. To allow the box, see "Safety" in the README.`;

/**
 * How we talk to the browser. It may have no network, so not over an address it opens by itself:
 * newer engines get a pipe, and 63 gets a socket that was opened outside the box.
 */
async function makeLine(chrome) {
  if (chrome >= 69) return { flag: '--remote-debugging-pipe', stdio: ['pipe', 'pipe'] };
  const server = createServer();
  await new Promise((ok, no) => { server.once('error', no); server.listen(0, '127.0.0.1', ok); });
  return { flag: '--remote-debugging-socket-fd=3', stdio: [server._handle.fd], port: server.address().port, handOver: () => new Promise((ok) => server.close(ok)) };
}

export async function startBrowser({ path, libraries = '', sandbox = true, chrome = 63 }) {
  const { noNetwork, before: lead } = findWays();
  if (sandbox && !noNetwork) throw new Error(NO_BOX);
  const line = await makeLine(chrome);
  const profile = mkdtempSync(join(tmpdir(), 'old-screen-doctor-'));
  const [command, ...before] = [...lead, path];
  const p = spawn(command, [...before,
    '--headless', '--disable-gpu', line.flag, `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-extensions',
    '--mute-audio', '--hide-scrollbars', '--disable-dev-shm-usage',
    '--force-webrtc-ip-handling-policy=disable_non_proxied_udp', '--webrtc-ip-handling-policy=disable_non_proxied_udp', '--block-new-web-contents',
    // Frames of other sites stay in the same process, so that what we block is blocked there too.
    '--disable-site-isolation-trials', '--disable-features=IsolateOrigins,site-per-process',
    // No way out: every name fails. Files only arrive through fetcher.js.
    '--host-resolver-rules=MAP * ~NOTFOUND', '--proxy-server=http://127.0.0.1:9', '--proxy-bypass-list=<-loopback>',
    // Its filter for system calls is from its own year and stops at calls that today's Linux makes, so the page would never start.
    // The rest of its sandbox (no files, no network, no other programs) works, and our box is around all of it.
    ...(sandbox ? (chrome < 100 ? ['--disable-seccomp-filter-sandbox'] : []) : ['--no-sandbox']),
    'about:blank',
  ], { detached: true, env: { PATH: process.env.PATH, HOME: profile, LANG: 'en_ZA.UTF-8', LD_LIBRARY_PATH: libraries }, stdio: ['ignore', 'ignore', 'pipe', ...line.stdio] });
  const handedOver = line.handOver?.(); // until we have let go of the socket, a question could land with us
  const me = { p, profile };
  running.add(me);
  const gone = new Promise((r) => { p.once('exit', r); p.once('error', r); });
  const close = async () => { stop(me); await Promise.race([gone, wait(3000)]); stop(me); running.delete(me); };
  let said = '';
  p.stderr.on('data', (d) => { said = (said + d).slice(-4000); });
  const ended = new Promise((ok, no) => {
    p.once('error', (e) => no(new Error(`The browser could not be started: ${e.message}`)));
    p.once('exit', () => {
      if (/No usable sandbox|SUID sandbox|without --no-sandbox|namespace sandbox/i.test(said)) return no(new Error(NO_BOX));
      const missing = /while loading shared libraries: (\S+):/.exec(said);
      return no(new Error(missing ? `The old browser needs a library that is missing here: ${missing[1]}. See "Missing libraries" in the README.` : `The old browser stopped at once: ${said.trim().split('\n').pop() || 'no message'}`));
    });
  });
  ended.catch(() => {});
  const inTime = (f) => new Promise((ok, no) => {
    const t = setTimeout(() => no(new Error('The old browser did not start within 20 s')), 20000);
    Promise.race([f(), ended]).then(ok, no).finally(() => clearTimeout(t));
  });
  const started = { close, noNetwork };
  try {
    if (line.port) {
      const at = `http://127.0.0.1:${line.port}/json`;
      const json = async (path_, o) => { const r = await fetch(at + path_, o); if (!r.ok) throw new Error(`answer ${r.status}`); return r.json(); };
      const version = await inTime(async () => { await handedOver; for (;;) { try { return (await json('/version', { signal: AbortSignal.timeout(3000) })).Browser; } catch { await wait(50); } } });
      return { ...started, version, newPage: async () => {
        const target = await json('/new?about:blank');
        const cdp = await Cdp.overSocket(target.webSocketDebuggerUrl);
        return { cdp, control: cdp, known: new Set((await json('')).map((x) => x.id)), close: async () => { cdp.close(); await fetch(`${at}/close/${target.id}`).catch(() => {}); } };
      } };
    }
    const control = Cdp.overPipe(p.stdio[3], p.stdio[4]);
    const version = await inTime(async () => (await control.send('Browser.getVersion')).product);
    return { ...started, version, newPage: async () => {
      const { targetId } = await control.send('Target.createTarget', { url: 'about:blank' });
      const { sessionId } = await control.send('Target.attachToTarget', { targetId, flatten: true });
      const known = new Set((await control.send('Target.getTargets')).targetInfos.map((x) => x.targetId));
      const cdp = control.session(sessionId);
      return { cdp, control, known, close: async () => { cdp.close(); await control.send('Target.closeTarget', { targetId }, 5000).catch(() => {}); } };
    } };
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
export async function openPage(browser, url, { width = 1920, height = 1080, userAgent, home = null, also = [], translate, before, cache = new Map(), patience = 120000, settle = 1500 } = {}) {
  const page = await browser.newPage();
  const { cdp } = page;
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
        // A page that keeps asking for new files would fill the memory.
        if (cache.size > 3000 || (cache.bytes ?? 0) > 400e6) throw new Error('The page asks for too much; the rest was not fetched');
        cache.set(key, fetchFile(link, { headers, home, also, kind, method: request.method }).then((f) => { cache.bytes = (cache.bytes ?? 0) + f.body.length; return f; }));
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
  page.control.on('Target.targetCreated', ({ targetInfo: t }) => { if (!over && t.type === 'page' && !page.known.has(t.targetId)) { page.known.add(t.targetId); page.control.send('Target.closeTarget', { targetId: t.targetId }).catch(() => {}); } });
  await page.control.send('Target.setDiscoverTargets', { discover: true }).catch(() => {});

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
  if (seen.files.size === 0 && main) { over = true; await page.close(); throw new Error(`The page could not be fetched: ${main.waiting ? `no answer in ${patience / 1000} seconds` : main.error ?? `answer ${main.status}`}`); }
  // Text of scripts that are written inside the page or made while it runs.
  for (const u of seen.unreadable) u.source = await cdp.send('Debugger.getScriptSource', { scriptId: u.scriptId }).then((s) => s.scriptSource, () => undefined);
  seen.picture = Buffer.from((await cdp.send('Page.captureScreenshot', { format: 'png' })).data, 'base64');
  seen.detail = detail(seen.picture);
  seen.finalUrl = await cdp.run('location.href').catch(() => url);
  return { seen, cdp, close: async () => { over = true; await page.close(); } };
}
