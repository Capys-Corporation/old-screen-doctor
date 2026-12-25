// Makes src/data.json: what each Chrome version was the first to understand. Source: @mdn/browser-compat-data (CC0-1.0).
// Only things newer than our oldest engine are kept, so the file stays small.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const bcd = JSON.parse(readFileSync(createRequire(import.meta.url).resolve('@mdn/browser-compat-data')));
const OLDEST = 63;

function since(node) {
  const s = node?.__compat?.support?.chrome;
  const all = [].concat(s ?? []).filter((e) => !e.flags && !e.prefix && !e.alternative_name && e.version_added)
    .map((e) => parseInt(String(e.version_added).replace('≤', ''), 10)).filter(Boolean);
  return all.length ? Math.min(...all) : null; // the first version that could do it, even if only in part
}
const newer = (n) => n && n > OLDEST;
const kids = (o) => Object.entries(o ?? {}).filter(([k]) => !k.startsWith('__'));

const css = { properties: {}, values: {}, atRules: {}, selectors: {}, functions: {} };
for (const [name, node] of kids(bcd.css.properties)) {
  if (newer(since(node))) css.properties[name] = since(node);
  for (const [value, v] of kids(node)) if (newer(since(v)) && /^[a-z-]+$/.test(value)) css.values[`${name}:${value}`] = since(v);
}
for (const [name, node] of kids(bcd.css['at-rules'])) if (newer(since(node))) css.atRules[name] = since(node);
for (const [name, node] of kids(bcd.css.selectors)) if (newer(since(node))) css.selectors[name] = since(node);
(function walk(o) { for (const [k, v] of kids(o)) { if (newer(since(v)) && /^[a-z-]+$/.test(k)) css.functions[k] ??= since(v); walk(v); } })(bcd.css.types);

const globals = Object.create(null), members = Object.create(null); // no built-in names such as toString
const existedBefore = new Set();
function add(owner, name, n, language) {
  if (!/^[A-Za-z_$][\w$]*$/.test(name) || name in Object.prototype) return;
  if (newer(n)) (members[name] ??= []).push([owner, n, language]); else if (n) existedBefore.add(name);
}
for (const [name, node] of kids(bcd.javascript.builtins)) {
  if (newer(since(node))) globals[name] = since(node);
  for (const [m, v] of kids(node)) if (m !== name) add(name, m, since(v), true);
}
for (const [name, node] of kids(bcd.api)) {
  if (newer(since(node))) globals[name] ??= since(node);
  for (const [m, v] of kids(node)) {
    if (m === name) continue;
    if (name === 'Window' || name === 'WorkerGlobalScope') { if (newer(since(v))) globals[m] ??= since(v); }
    add(name, m.replace(/_(static|event)$/, ''), since(v));
  }
}
// A name that older browsers already had on something else says little, unless it belongs to the language itself (String.matchAll).
for (const name of Object.keys(members)) {
  const keep = members[name].filter(([, , language]) => language || !existedBefore.has(name)).map(([owner, n]) => [owner, n]);
  if (keep.length) members[name] = keep; else delete members[name];
}
const out = JSON.stringify({ source: `@mdn/browser-compat-data ${bcd.__meta.version}`, css, globals, members });
writeFileSync(new URL('../src/data.json', import.meta.url), `${out}\n`);
console.log(`${Math.round(out.length / 1000)} kB,`, Object.keys(css.properties).length, 'properties,', Object.keys(globals).length, 'globals,', Object.keys(members).length, 'members');
