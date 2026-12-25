// Translates files for an old engine while they are on their way to it. This is how a cause is proved:
// if the page draws once only the language of its files is changed, the language was the cause.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import * as esbuild from 'esbuild';

const plain = (e) => (e.errors?.[0]?.text ?? e.message).split('\n')[0];

export function translateScript(code, { chrome, url, module }) {
  const r = esbuild.transformSync(code, {
    loader: 'js', target: `chrome${chrome}`, format: module ? 'esm' : undefined, legalComments: 'none', logLevel: 'silent', charset: 'utf8',
    define: chrome < 64 ? { 'import.meta.url': JSON.stringify(url) } : {},
  });
  return r.code;
}

export const translateStyle = (code, { chrome }) => esbuild.transformSync(code, { loader: 'css', target: `chrome${chrome}`, legalComments: 'none', logLevel: 'silent', charset: 'utf8' }).code;

/**
 * Finds <script> or <style> elements. Written by hand instead of as one pattern, because a hostile page can make such a
 * pattern run for minutes. This reads every sign once.
 */
function* elements(html, tag) {
  const open = new RegExp(`<${tag}(?=[\\s>/])`, 'gi'), close = new RegExp(`</${tag}(?=[\\s>/])`, 'gi');
  for (let m; (m = open.exec(html));) {
    const inner = html.indexOf('>', m.index) + 1;
    if (!inner) return;
    close.lastIndex = inner;
    const end = close.exec(html);
    if (!end) return;
    yield { start: m.index, inner, end: end.index, attributes: html.slice(m.index + tag.length + 1, inner - 1), code: html.slice(inner, end.index) };
    open.lastIndex = end.index;
  }
}

/** Puts new text in place of old: a list of [from, to, text] in order. */
function replaceParts(text, parts) {
  let out = '', at = 0;
  for (const [from, to, now] of parts) { out += text.slice(at, from) + now; at = to; }
  return out + text.slice(at);
}

/** Takes integrity and nonce out of the tags: the file changed, so its fingerprint does too. */
function withoutFingerprints(html) {
  const parts = [], tag = /<(?:script|link)(?=[\s>/])/gi;
  for (let m; (m = tag.exec(html));) {
    const end = html.indexOf('>', m.index);
    if (end < 0) break;
    parts.push([m.index, end, html.slice(m.index, end).replace(/\s(integrity|nonce)=("[^"]*"|'[^']*'|[^\s"']+)/gi, '')]);
    tag.lastIndex = end;
  }
  return replaceParts(html, parts);
}

const isModule = (attributes) => /type\s*=\s*["']?module/i.test(attributes);
const isInline = (e) => !/\bsrc\s*=/i.test(e.attributes) && isJavaScript(e.attributes) && Boolean(e.code.trim());

/** Scripts written inside a page: { attributes, code, line }. */
export function inlineScripts(html) {
  return [...elements(html, 'script')].filter(isInline).map((e) => ({ module: isModule(e.attributes), code: e.code, line: html.slice(0, e.inner).split('\n').length }));
}
const isJavaScript = (attributes) => { const t = /type\s*=\s*["']?([^"'\s>]+)/i.exec(attributes)?.[1]; return !t || /javascript|ecmascript|^module$/i.test(t); };

/**
 * Makes a translator for openPage. What could not be translated is written down in `problems`.
 * @param {{ chrome: number, scripts?: boolean, styles?: boolean }} o
 */
export function makeTranslator({ chrome, scripts = true, styles = false }) {
  const problems = [], changed = new Set();
  const attempt = (url, text, f) => {
    try { const out = f(); if (out !== text) changed.add(url); return out; } catch (e) { problems.push({ url, message: plain(e) }); return text; }
  };
  return {
    problems, changed,
    translate({ url, kind, body }) {
      const text = body.toString('utf8');
      if (kind === 'js' && scripts) return Buffer.from(attempt(url, text, () => translateScript(text, { chrome, url, module: /^[ \t]*(import|export)\b|\bimport\s*\.\s*meta|[;}\s](import\s*[{"'*\w]|export\s*[{*]|export\s+(default|const|let|var|function|class|async)\b)/m.test(text) })));
      if (kind === 'css' && styles) return Buffer.from(attempt(url, text, () => translateStyle(text, { chrome })));
      if (kind === 'html') {
        let out = text;
        if (scripts) out = replaceParts(out, [...elements(out, 'script')].filter(isInline).map((e) => [e.inner, e.end, attempt(url, e.code, () => translateScript(e.code, { chrome, url, module: isModule(e.attributes) }))]));
        if (styles) out = replaceParts(out, [...elements(out, 'style')].map((e) => [e.inner, e.end, attempt(url, e.code, () => translateStyle(e.code, { chrome }))]));
        return Buffer.from(withoutFingerprints(out));
      }
      return body;
    },
  };
}

/** core-js adds the missing parts of the language; the few lines after it add common browser parts that core-js leaves out. */
export function standIns() {
  const core = readFileSync(createRequire(import.meta.url).resolve('core-js-bundle/minified.js'), 'utf8');
  return `${core}\n;(${webStandIns})();`;
}

/* Runs inside the old browser, so it is written in old JavaScript. They only need to be good enough for a first drawing. */
/* eslint-disable no-var */
function webStandIns() {
  function add(o, name, f) { if (o && !(name in o)) Object.defineProperty(o, name, { value: f, configurable: true, writable: true }); }
  add(window, 'ResizeObserver', (function () {
    function R(cb) { var me = this; me.all = []; me.cb = cb; me.look = function () { var l = []; me.all.forEach(function (x) { var b = x.el.getBoundingClientRect(); if (b.width !== x.w || b.height !== x.h) { x.w = b.width; x.h = b.height; var s = [{ inlineSize: b.width, blockSize: b.height }]; l.push({ target: x.el, contentRect: b, borderBoxSize: s, contentBoxSize: s }); } }); if (l.length) me.cb(l, me); }; }
    R.prototype.observe = function (el) { var me = this; me.all.push({ el: el, w: -1, h: -1 }); requestAnimationFrame(me.look); if (!me.t) me.t = setInterval(me.look, 250); };
    R.prototype.unobserve = function (el) { this.all = this.all.filter(function (x) { return x.el !== el; }); };
    R.prototype.disconnect = function () { this.all = []; clearInterval(this.t); this.t = 0; };
    return R;
  })());
  if (!('AbortController' in window)) {
    var Signal = function () { var t = document.createElement('i'); this.aborted = false; this.reason = undefined; this.onabort = null; this.addEventListener = t.addEventListener.bind(t); this.removeEventListener = t.removeEventListener.bind(t); this.dispatchEvent = t.dispatchEvent.bind(t); this.throwIfAborted = function () { if (this.aborted) throw this.reason; }; };
    var Controller = function () { this.signal = new Signal(); };
    Controller.prototype.abort = function (why) { var s = this.signal; if (s.aborted) return; s.aborted = true; s.reason = why || new DOMException('Aborted', 'AbortError'); var e = new Event('abort'); if (s.onabort) s.onabort(e); s.dispatchEvent(e); };
    add(window, 'AbortSignal', Signal); add(window, 'AbortController', Controller);
    var listen = EventTarget.prototype.addEventListener;
    EventTarget.prototype.addEventListener = function (type, f, o) { var me = this; if (o && o.signal) { o.signal.addEventListener('abort', function () { me.removeEventListener(type, f, o); }); } return listen.call(me, type, f, o); };
    var get = window.fetch;
    window.fetch = function (u, o) { if (o && o.signal instanceof Signal) { o = Object.assign({}, o); delete o.signal; } return get.call(window, u, o); };
  }
  [Element, Document, DocumentFragment].forEach(function (k) { add(k.prototype, 'replaceChildren', function () { while (this.lastChild) this.removeChild(this.lastChild); this.append.apply(this, arguments); }); });
  add(Element.prototype, 'toggleAttribute', function (n, on) { if (on === undefined) on = !this.hasAttribute(n); if (on) this.setAttribute(n, ''); else this.removeAttribute(n); return on; });
  if (window.MediaQueryList) { add(MediaQueryList.prototype, 'addEventListener', function (t, f) { this.addListener(f); }); add(MediaQueryList.prototype, 'removeEventListener', function (t, f) { this.removeListener(f); }); }
  if (window.crypto) add(Crypto.prototype, 'randomUUID', function () { return '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, function (c) { return (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16); }); });
  if (window.CanvasRenderingContext2D) {
    var round = function (x, y, w, h, r) { r = Math.min(+(Array.isArray(r) ? r[0] : r) || 0, w / 2, h / 2); this.moveTo(x + r, y); this.arcTo(x + w, y, x + w, y + h, r); this.arcTo(x + w, y + h, x, y + h, r); this.arcTo(x, y + h, x, y, r); this.arcTo(x, y, x + w, y, r); this.closePath(); };
    add(CanvasRenderingContext2D.prototype, 'roundRect', round); add(window.Path2D && Path2D.prototype, 'roundRect', round);
  }
}
