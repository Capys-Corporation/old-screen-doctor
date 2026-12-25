// Fetches files for the old browser. The old browser itself has no way to reach the internet.
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import { networkInterfaces } from 'node:os';
import { brotliDecompressSync, gunzipSync, inflateRawSync, inflateSync, zstdDecompressSync } from 'node:zlib';

const MAX_FILE = 40 * 1024 * 1024;

/** True for addresses that belong to this computer or a private network. */
export function isPrivateAddress(ip) {
  const v4 = /^(?:::ffff:)?(\d+)\.(\d+)\.(\d+)\.\d+$/i.exec(ip);
  if (v4) {
    const [a, b, c] = v4.slice(1).map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19))
      || (a === 192 && b === 0 && c === 0) || (a === 168 && b === 63 && c === 129); // the last one is Azure's own, inside GitHub's machines
  }
  // Only ordinary public IPv6 (2000::/3) counts as public; everything else is refused.
  return !/^[23]/i.test(ip) || /^2001:0?:/i.test(ip) || /^2002:/i.test(ip) || /^3fff:/i.test(ip) || ownNetworks().has(network6(ip));
}

/** At home every computer can have a public IPv6 address. Those of the network this computer is on count as private. */
const network6 = (ip) => { const [head, tail = ''] = ip.split('%')[0].split('::'); const h = head.split(':'), t = tail ? tail.split(':') : []; return [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t].slice(0, 4).map((x) => parseInt(x || '0', 16).toString(16)).join(':'); };
const ownNetworks = () => new Set(Object.values(networkInterfaces()).flat().filter((i) => i.family === 'IPv6' && !i.internal).map((i) => network6(i.address)));

const REFUSED = 'A page asked for an address on a private network; refused';

export async function pointsToPrivate(hostname) {
  const host = hostname.replace(/^\[|\]$/g, '');
  if (isIP(host)) return isPrivateAddress(host);
  const all = await dns.promises.lookup(host, { all: true });
  const mine = all.filter((a) => isPrivateAddress(a.address)).length;
  if (mine && mine < all.length) throw new Error(`The name ${host} has both a public and a private address. That is a known trick, so it was not opened.`);
  return mine > 0;
}

const guardedLookup = (host, options, done) => dns.lookup(host, { ...options, all: true }, (e, all) => {
  if (e) return done(e);
  if (all.some((a) => isPrivateAddress(a.address))) return done(new Error(REFUSED));
  return options.all ? done(null, all) : done(null, all[0].address, all[0].family);
});

// Connections are kept and shared, because a new one for every file is slow on a poor line. A proxy from HTTPS_PROXY is used when there is one.
const proxied = Boolean(process.env.HTTPS_PROXY ?? process.env.https_proxy ?? process.env.HTTP_PROXY ?? process.env.http_proxy);
const agent = (m, more) => new m.Agent({ keepAlive: true, maxSockets: 6, autoSelectFamilyAttemptTimeout: 5000, ...more });
const OUTSIDE = { 'http:': agent(http, { lookup: guardedLookup, proxyEnv: process.env }), 'https:': agent(https, { lookup: guardedLookup, proxyEnv: process.env }) };
const INSIDE = { 'http:': agent(http), 'https:': agent(https) };

/** With a proxy it is the proxy that looks the name up, so what we can check is checked here first. */
async function refusePrivateName(host) {
  if (!isIP(host.replace(/^\[|\]$/g, '')) && (!host.includes('.') || /\.(local|localhost|internal|intranet|corp|lan|home|private|invalid|test|home\.arpa)\.?$/i.test(host))) throw new Error(REFUSED);
  const all = await dns.promises.lookup(host, { all: true }).catch(() => []);
  if (all.some((a) => isPrivateAddress(a.address))) throw new Error(REFUSED);
}

const most = { maxOutputLength: MAX_FILE };
const OPEN = { gzip: (b) => gunzipSync(b, most), 'x-gzip': (b) => gunzipSync(b, most), br: (b) => brotliDecompressSync(b, most), zstd: (b) => zstdDecompressSync(b, most), deflate: (b) => { try { return inflateSync(b, most); } catch (e) { if (e.code === 'ERR_BUFFER_TOO_LARGE') throw e; return inflateRawSync(b, most); } } };

/** Unpacks an answer, with a limit: a few hundred bytes can hold gigabytes. */
function unpack(body, how) {
  const steps = (how ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean).reverse();
  if (steps.length > 2) throw new Error('The file is packed more than twice; refused');
  try { for (const c of steps) if (OPEN[c] && body.length) body = OPEN[c](body); } catch (e) { throw e.code === 'ERR_BUFFER_TOO_LARGE' ? new Error('File is larger than 40 MB once unpacked') : e; }
  return body;
}

/** A line a person can use. Node reports a failed connection as a bundle of errors with an empty message. */
export function reason(e) {
  const one = e.errors?.[0] ?? e;
  const known = { ENOTFOUND: 'the name could not be found', EAI_AGAIN: 'the name could not be looked up; is this computer online?', ECONNREFUSED: 'nothing answers at that address', ETIMEDOUT: 'the server did not answer in time', ENETUNREACH: 'the network cannot be reached; is this computer online?', EHOSTUNREACH: 'the server cannot be reached', ECONNRESET: 'the server broke off the connection' }[one.code];
  return known ? `${known} (${one.code})` : one.message || one.code || 'unknown reason';
}

/** One request, no redirects followed. `allowPrivate` is only true for the site under test, when that is itself on a private address. */
export async function fetchOnce(url, options = {}) {
  if (proxied && !options.allowPrivate) await refusePrivateName(new URL(url).hostname);
  return request(url, options);
}

function request(url, { headers = {}, allowPrivate = false, timeout = 30000, method = 'GET' }) {
  return new Promise((ok, no) => {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol)) return no(new Error(`Not a web address: ${u.protocol}`));
    const host = u.hostname.replace(/^\[|\]$/g, '');
    if (!allowPrivate && isIP(host) && isPrivateAddress(host)) return no(new Error(REFUSED));
    const req = (u.protocol === 'https:' ? https : http).request(u, {
      method,
      agent: (allowPrivate ? INSIDE : OUTSIDE)[u.protocol],
      headers: { ...headers, 'accept-encoding': 'gzip, br', host: u.host },
    }, (res) => {
      const parts = [];
      let size = 0;
      res.on('data', (d) => { clock.refresh(); size += d.length; if (size > MAX_FILE) req.destroy(new Error('File is larger than 40 MB')); else parts.push(d); });
      res.on('error', no);
      res.on('end', () => {
        clearTimeout(clock);
        let body;
        try { body = unpack(Buffer.concat(parts), res.headers['content-encoding']); } catch (e) { return no(e); }
        ok({ status: res.statusCode, rawHeaders: res.rawHeaders, headers: res.headers, body });
      });
    });
    // Silence ends a request, not slowness: every piece that arrives starts the clock again. Nothing may take longer than four times that.
    const stop = () => req.destroy(new Error(`No answer in ${timeout / 1000} s`));
    const clock = setTimeout(stop, timeout);
    const end = setTimeout(stop, timeout * 4);
    req.on('close', () => { clearTimeout(clock); clearTimeout(end); });
    req.on('error', (e) => { clearTimeout(clock); no(new Error(reason(e), { cause: e })); });
    req.end();
  });
}

// A page may show these from other sites, but never read them. Everything else it could read.
const SHOWN = new Set(['Document', 'Image', 'Media', 'Font', 'Stylesheet', 'Script', 'Manifest', 'TextTrack']);

/**
 * Fetches a file. For a picture or script, redirects are followed here; for a page, the new address is returned as `goTo`.
 * Only `home` (the site under test, when it is on a private address) and the sites in `also` may be on a private address.
 */
export async function fetchFile(link, { home = null, also = [], kind = 'Document', headers = {}, ...options }) {
  let at = link;
  for (let hop = 0; hop < 10; hop++) {
    const { origin } = new URL(at);
    const o = { ...options, headers, allowPrivate: origin === home || also.includes(origin) };
    // One second chance: on a poor line a single file is easily lost, and the answer would be wrong without it.
    const got = await fetchOnce(at, o).catch((e) => { if (e.message === REFUSED) throw e; return fetchOnce(at, o); });
    if (![301, 302, 303, 307, 308].includes(got.status) || !got.headers.location) {
      // We follow redirects for the old browser, so it cannot see that the answer comes from elsewhere. Its rule is applied here.
      const allowed = got.headers['access-control-allow-origin'];
      const asker = Object.entries(headers).find(([k]) => /^origin$/i.test(k))?.[1];
      if (origin !== new URL(link).origin && !SHOWN.has(kind) && allowed !== '*' && !(allowed && allowed === asker)) throw new Error(`${new URL(at).host} does not allow other sites to read this`);
      return got;
    }
    at = new URL(got.headers.location, at).href;
    if (!/^https?:/.test(at)) throw new Error('Redirect to something that is not a web address');
    if (kind === 'Document') return { ...got, goTo: at };
    // Never hand a sign-in to another site.
    if (new URL(at).origin !== new URL(link).origin) headers = Object.fromEntries(Object.entries(headers).filter(([k]) => !/^(cookie|authorization)$/i.test(k)));
  }
  throw new Error('Too many redirects');
}
