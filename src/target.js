// Works out what to open: a web address, or a folder with a finished website in it.
import { createReadStream, existsSync, realpathSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { pointsToPrivate } from './fetcher.js';

const TYPES = { '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json', '.mp3': 'audio/mpeg', '.mp4': 'video/mp4', '.webm': 'video/webm', '.txt': 'text/plain; charset=utf-8' };

/** Serves one folder on this computer only. */
export function serveFolder(folder) {
  const root = realpathSync(resolve(folder));
  const find = (path) => {
    for (const p of [path, join(path, 'index.html'), `${path}.html`]) {
      if (!existsSync(p) || !statSync(p).isFile()) continue;
      const real = realpathSync(p); // also stops links that lead out of the folder
      if (real === root || real.startsWith(root + sep)) return real;
    }
    return null;
  };
  const server = createServer((req, res) => {
    let path;
    try { path = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400).end(); return; }
    const full = path.includes('\0') ? null : resolve(root, `.${path}`);
    let file = full && (full === root || full.startsWith(root + sep)) ? find(full) : null;
    if (!file && !extname(path)) file = find(join(root, 'index.html')); // apps with their own addresses
    if (!file) { res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found'); return; }
    res.writeHead(200, { 'content-type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream' });
    createReadStream(file).on('error', () => res.destroy()).pipe(res);
  });
  return new Promise((ok, no) => { server.once('error', no); server.listen(0, '127.0.0.1', () => ok({ url: `http://127.0.0.1:${server.address().port}/`, close: () => { server.closeAllConnections(); return new Promise((r) => server.close(r)); } })); });
}

export async function openTarget(text, { path = '/' } = {}) {
  if (!/^https?:\/\//i.test(text) && existsSync(text)) {
    if (!statSync(text).isDirectory()) throw new Error('Give a web address, or the folder your website is built into (not a single file).');
    if (!existsSync(join(text, 'index.html'))) throw new Error(`There is no index.html in ${text}. Build your website first and give the finished folder.`);
    const s = await serveFolder(text);
    return { url: new URL(path, s.url).href, name: text, folder: true, allowPrivate: true, close: s.close };
  }
  let url;
  try { url = new URL(/^[a-z][a-z\d+.-]*:/i.test(text) && !/^localhost:/i.test(text) ? text : `https://${text}`); } catch { throw new Error(`"${text}" is not a web address and not a folder here.`); }
  if (!/^https?:$/.test(url.protocol)) throw new Error('Only http and https addresses can be opened.');
  if (url.username || url.password) throw new Error('Please leave names and passwords out of the address.');
  const allowPrivate = await pointsToPrivate(url.hostname).catch(() => { throw new Error(`The name ${url.hostname} could not be found.`); });
  return { url: url.href, name: url.href, folder: false, allowPrivate, close: async () => {} };
}
