// The old engines: which TV uses which Chromium, where to get it, and how to check that it is the right file.
import { createHash } from 'node:crypto';
import { chmodSync, createWriteStream, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { spawnSync } from 'node:child_process';
import { unzip } from 'fflate';

const BUCKET = 'https://commondatastorage.googleapis.com/chromium-browser-snapshots/Linux_x64';

/** Only builds that were downloaded, run and measured by us are listed. The hash is checked before a file is opened. */
export const ENGINES = {
  63: { build: 508578, sha256: 'da0bbeb0e28b4bc1a92af44f62c996deebcac7ee933d7e7c75582e4d889586b2' },
  69: { build: 576753, sha256: 'd5e70bff740347cdefec5a462632e007a6dfac4c82370d44d0ed51eb13d263c0' },
  79: { build: 706915, sha256: '647c9f1a9be953a7bdbcb59ec52fece3ef192945a674443114572e98b56b7e59' },
  87: { build: 812847, sha256: '36759ed6d151645d00a3a015200334edc70188b422eec51bcaa5790c8e906e27' },
  108: { build: 1058922, sha256: 'd253a3510ff5e46c676b794344c24cad3064a4e45af90cc5bbfdb549f0d01524' },
};

/** TV years, from the makers' own tables (read 25 December 2026). */
export const SCREENS = [
  { name: 'Samsung 2019', chrome: 63 }, { name: 'LG 2020', chrome: 68 }, { name: 'Samsung 2020', chrome: 69 },
  { name: 'Samsung 2021', chrome: 76 }, { name: 'LG 2021', chrome: 79 }, { name: 'Samsung 2022', chrome: 85 },
  { name: 'LG 2022', chrome: 87 }, { name: 'Samsung 2023', chrome: 94 }, { name: 'LG 2023', chrome: 94 },
  { name: 'Samsung 2024', chrome: 108 }, { name: 'LG 2024', chrome: 108 },
];

// Chromium 63 needs GConf, which Linux no longer ships, and GConf needs dbus-glib, which many computers lack. Both come from Ubuntu's own archive.
const OLD_LIBRARIES = [
  { url: 'https://archive.ubuntu.com/ubuntu/pool/universe/g/gconf/libgconf-2-4_3.2.6-7ubuntu2_amd64.deb', sha256: 'ad86a4ee82b2631dab97d16736580f03108524a8040a790a6ef8b20cbd358be4' },
  { url: 'https://archive.ubuntu.com/ubuntu/pool/main/d/dbus-glib/libdbus-glib-1-2_0.110-5fakssync1_amd64.deb', sha256: '55cacf0768cf8551623c36ff4ec0c2ce15b3b2511eb1ad72bc57e53f4e428d60' },
];

/** A copy of the files closer to you: <mirror>/<build>/chrome-linux.zip. It cannot swap a file, because the fingerprint is still checked. */
const mirror = () => process.env.OLD_SCREEN_DOCTOR_MIRROR?.replace(/\/$/, '');

export const cacheDir = () => process.env.OLD_SCREEN_DOCTOR_CACHE ?? join(process.env.XDG_CACHE_HOME ?? join(homedir(), '.cache'), 'old-screen-doctor');

const sha256 = (buffer) => createHash('sha256').update(buffer).digest('hex');

async function download(url, file, hash, say) {
  mkdirSync(dirname(file), { recursive: true });
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Could not download ${url} (answer ${r.status})`);
  const size = Number(r.headers.get('content-length'));
  say?.(`Downloading ${Math.round(size / 1e6)} MB from ${new URL(url).host} (once only)`);
  let total = 0;
  const limit = new Transform({ transform(d, _, next) { total += d.length; next(total > 250e6 ? new Error(`The file from ${url} is far too large. It was not opened.`) : null, d); } });
  await pipeline(Readable.fromWeb(r.body), limit, createWriteStream(file, { mode: 0o600 }));
  const data = readFileSync(file);
  rmSync(file);
  if (sha256(data) !== hash) throw new Error(`The file from ${url} is not the one we checked. It was not opened.`);
  return data;
}

/** Keeps every unpacked file inside the target folder. */
function inside(folder, name) {
  const full = resolve(folder, name);
  if (full !== resolve(folder) && !full.startsWith(resolve(folder) + sep)) throw new Error(`Unsafe name in the archive: ${name}`);
  return full;
}

async function unpackZip(data, folder) {
  const files = await new Promise((ok, no) => unzip(new Uint8Array(data), (e, r) => (e ? no(e) : ok(r))));
  for (const [name, body] of Object.entries(files)) {
    const to = inside(folder, name);
    if (name.endsWith('/')) { mkdirSync(to, { recursive: true }); continue; }
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, body);
  }
}

function unxz(data) {
  const r = spawnSync('xz', ['-dc'], { input: data, maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error('The program "xz" is needed to open a library for this old browser. On Ubuntu or Debian: sudo apt install xz-utils');
  return r.stdout;
}

/** Takes the libraries out of a .deb file (an `ar` archive with a tar inside). */
export function unpackDeb(data, folder, decompress = unxz) {
  let at = 8;
  while (at < data.length) {
    const name = data.toString('latin1', at, at + 16).trim();
    const size = Number(data.toString('latin1', at + 48, at + 58).trim());
    const body = data.subarray(at + 60, at + 60 + size);
    if (name.startsWith('data.tar')) return unpackTar(decompress(body), folder);
    at += 60 + size + (size % 2);
  }
  throw new Error('The library package has no data in it');
}

function unpackTar(tar, folder) {
  for (let at = 0; at + 512 <= tar.length;) {
    const text = (from, len) => tar.toString('latin1', at + from, at + from + len).replace(/\0.*$/s, '');
    const name = text(0, 100);
    if (!name) break;
    const size = parseInt(text(124, 12).trim() || '0', 8);
    const kind = text(156, 1);
    if (/\.so/.test(name)) {
      const to = inside(folder, name);
      mkdirSync(dirname(to), { recursive: true });
      if (kind === '2') { inside(dirname(to), text(157, 100)); rmSync(to, { force: true }); symlinkSync(text(157, 100), to); }
      else if (kind === '0' || kind === '') writeFileSync(to, tar.subarray(at + 512, at + 512 + size));
    }
    at += 512 + Math.ceil(size / 512) * 512;
  }
}

/** Finds the engine for a Chrome number or a TV name such as "samsung 2019". */
export function pickEngine(wanted = 63) {
  const text = String(wanted).trim().toLowerCase();
  const number = /^\d+$/.test(text) ? Number(text) : SCREENS.find((s) => s.name.toLowerCase() === text)?.chrome;
  const have = Object.keys(ENGINES).map(Number);
  if (number && ENGINES[number]) return { chrome: number, exact: true };
  // No build for this exact number: take the next older one, which is the stricter test.
  const older = number && Math.max(...have.filter((h) => h < number));
  if (older && older > 0) return { chrome: older, exact: false, asked: number };
  throw new Error(`Unknown screen "${wanted}". Use one of: ${have.join(', ')}, or: ${SCREENS.map((s) => s.name).join(', ')}`);
}

/** The folder must be ours alone: whoever can write in it decides which program runs. */
function safeCache() {
  const folder = cacheDir();
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const s = lstatSync(folder);
  if (s.isSymbolicLink() || s.uid !== process.getuid() || (s.mode & 0o022)) throw new Error(`${folder} can be changed by others on this computer. Make it yours alone (chmod 700) or set OLD_SCREEN_DOCTOR_CACHE to another folder.`);
  return folder;
}

const busy = new Map();

/** Makes sure the engine is on this computer and returns how to start it. */
export async function getEngine(chrome, { say } = {}) {
  const own = process.env.OLD_SCREEN_DOCTOR_CHROME;
  if (own) return { path: own, libraries: process.env.OLD_SCREEN_DOCTOR_LIBS ?? '' };
  if (process.platform !== 'linux' || process.arch !== 'x64') {
    throw new Error('The old engines only run on 64-bit Linux here. On Windows use WSL, on a Mac use a Linux container, or use the GitHub Action.');
  }
  // Two checks at once wait for the same download.
  if (!busy.has(chrome)) busy.set(chrome, install(chrome, say).finally(() => busy.delete(chrome)));
  return busy.get(chrome);
}

async function install(chrome, say) {
  const engine = ENGINES[chrome];
  const folder = join(safeCache(), `chromium-${chrome}-${engine.build}`);
  const ready = () => existsSync(join(folder, 'ready'));
  if (!ready()) {
    const temporary = mkdtempSync(`${folder}.new-`);
    try {
      await unpackZip(await download(`${mirror() ?? BUCKET}/${engine.build}/chrome-linux.zip`, join(temporary, 'browser.zip'), engine.sha256, say), temporary);
      for (const f of ['chrome', 'chrome_sandbox', 'nacl_helper', 'chrome_crashpad_handler', 'crashpad_handler']) {
        const full = join(temporary, 'chrome-linux', f);
        if (existsSync(full)) chmodSync(full, 0o755);
      }
      for (const { url, sha256: hash } of chrome < 64 ? OLD_LIBRARIES : []) {
        unpackDeb(await download(mirror() ? `${mirror()}/${url.split('/').pop()}` : url, join(temporary, 'library.deb'), hash), join(temporary, 'libraries'));
      }
      writeFileSync(join(temporary, 'ready'), new Date().toISOString());
      if (!ready()) rmSync(folder, { recursive: true, force: true }); // left over from a run that was stopped
      try { renameSync(temporary, folder); } catch (e) { if (!ready()) throw e; } // another run was first
    } finally { rmSync(temporary, { recursive: true, force: true }); }
  }
  return { path: join(folder, 'chrome-linux', 'chrome'), libraries: join(folder, 'libraries', 'usr', 'lib', 'x86_64-linux-gnu') };
}
