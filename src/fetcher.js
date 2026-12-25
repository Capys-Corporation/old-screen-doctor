// Fetches files for the old browser. The old browser itself has no way to reach the internet.
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import { brotliDecompressSync, gunzipSync, inflateRawSync, inflateSync, zstdDecompressSync } from 'node:zlib';

const MAX_FILE = 40 * 1024 * 1024;

/** True for addresses that belong to this computer or a private network. */
export function isPrivateAddress(ip) {
  const v4 = /^(?:::ffff:)?(\d+)\.(\d+)\.\d+\.\d+$/i.exec(ip);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19));
  }
  // Only ordinary public IPv6 (2000::/3) counts as public; everything else is refused.
  return !/^[23]/i.test(ip) || /^2001:0?:/i.test(ip) || /^2002:/i.test(ip);
}

export async function pointsToPrivate(hostname) {
  const host = hostname.replace(/^\[|\]$/g, '');
  if (isIP(host)) return isPrivateAddress(host);
  const all = await dns.promises.lookup(host, { all: true });
  return all.some((a) => isPrivateAddress(a.address));
}

const guardedLookup = (host, options, done) => dns.lookup(host, { ...options, all: true }, (e, all) => {
  if (e) return done(e);
  if (all.some((a) => isPrivateAddress(a.address))) return done(new Error('A public page asked for an address on a private network; refused'));
  return options.all ? done(null, all) : done(null, all[0].address, all[0].family);
});

// Connections are kept and shared, because a new one for every file is slow on a poor line. A proxy from HTTPS_PROXY is used when there is one.
const proxied = Boolean(process.env.HTTPS_PROXY ?? process.env.https_proxy ?? process.env.HTTP_PROXY ?? process.env.http_proxy);
const agent = (m, more) => new m.Agent({ keepAlive: true, maxSockets: 6, autoSelectFamilyAttemptTimeout: 5000, ...more });
const OUTSIDE = { 'http:': agent(http, { lookup: guardedLookup, proxyEnv: process.env }), 'https:': agent(https, { lookup: guardedLookup, proxyEnv: process.env }) };
const INSIDE = { 'http:': agent(http), 'https:': agent(https) };

/** With a proxy it is the proxy that looks the name up, so the check on private addresses is done here first. */
async function refusePrivateName(host) {
  const all = await dns.promises.lookup(host, { all: true }).catch(() => []);
  if (all.some((a) => isPrivateAddress(a.address))) throw new Error('A public page asked for an address on a private network; refused');
}

const OPEN = { gzip: gunzipSync, 'x-gzip': gunzipSync, br: brotliDecompressSync, zstd: zstdDecompressSync, deflate: (b) => { try { return inflateSync(b); } catch { return inflateRawSync(b); } } };

/** A line a person can use. Node reports a failed connection as a bundle of errors with an empty message. */
export function reason(e) {
  const one = e.errors?.[0] ?? e;
  const known = { ENOTFOUND: 'the name could not be found', EAI_AGAIN: 'the name could not be looked up; is this computer online?', ECONNREFUSED: 'nothing answers at that address', ETIMEDOUT: 'the server did not answer in time', ENETUNREACH: 'the network cannot be reached; is this computer online?', EHOSTUNREACH: 'the server cannot be reached', ECONNRESET: 'the server broke off the connection' }[one.code];
  return known ? `${known} (${one.code})` : one.message || one.code || 'unknown reason';
}

/** One request, no redirects followed. `allowPrivate` is only true when the page under test is itself on a private address. */
export async function fetchOnce(url, options = {}) {
  if (proxied && !options.allowPrivate) await refusePrivateName(new URL(url).hostname);
  return request(url, options);
}

function request(url, { headers = {}, allowPrivate = false, timeout = 30000, method = 'GET' }) {
  return new Promise((ok, no) => {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol)) return no(new Error(`Not a web address: ${u.protocol}`));
    const host = u.hostname.replace(/^\[|\]$/g, '');
    if (!allowPrivate && isIP(host) && isPrivateAddress(host)) return no(new Error('A public page asked for an address on a private network; refused'));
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
        let body = Buffer.concat(parts);
        try { for (const c of (res.headers['content-encoding'] ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean).reverse()) if (OPEN[c] && body.length) body = OPEN[c](body); } catch (e) { return no(e); }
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
