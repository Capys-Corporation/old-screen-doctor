// Reads a script and lists the words an old engine cannot read, with the line they are on.
import * as acorn from 'acorn';

const regexFlag = (f, name, since) => (n) => n.type === 'Literal' && n.regex && n.regex.flags.includes(f) && { name, since };

/** Each test gets one syntax node (and its parent) and returns { name, since } when it needs a newer Chrome. */
const TESTS = [
  (n) => (n.type === 'MemberExpression' || n.type === 'CallExpression') && n.optional && { name: 'optional chaining (?.)', since: 80, after: (n.object ?? n.callee).end, sign: '?.' },
  (n) => n.type === 'LogicalExpression' && n.operator === '??' && { name: 'nullish coalescing (??)', since: 80, after: n.left.end, sign: '??' },
  (n) => n.type === 'AssignmentExpression' && ['||=', '&&=', '??='].includes(n.operator) && { name: `logical assignment (${n.operator})`, since: 85 },
  (n) => n.type === 'CatchClause' && !n.param && { name: 'catch without a name (catch { })', since: 66 },
  (n) => n.type === 'PropertyDefinition' && n.key.type === 'PrivateIdentifier' && { name: 'private class field (#name)', since: 74 },
  (n) => n.type === 'PropertyDefinition' && n.key.type !== 'PrivateIdentifier' && { name: 'class field', since: 72 },
  (n) => n.type === 'MethodDefinition' && n.key.type === 'PrivateIdentifier' && { name: 'private method (#name())', since: 84 },
  (n) => n.type === 'StaticBlock' && { name: 'static block in a class', since: 94 },
  (n) => n.type === 'BinaryExpression' && n.left.type === 'PrivateIdentifier' && { name: 'private field check (#name in object)', since: 91 },
  (n) => n.type === 'Literal' && n.bigint && { name: 'BigInt number (10n)', since: 67 },
  (n) => n.type === 'Literal' && typeof n.value === 'number' && n.raw?.includes('_') && { name: 'number with underscores (1_000)', since: 75 },
  (n) => n.type === 'MetaProperty' && n.meta.name === 'import' && { name: 'import.meta', since: 64 },
  (n) => n.type === 'ExportAllDeclaration' && n.exported && { name: 'export * as name', since: 72 },
  (n) => n.type === 'ForOfStatement' && n.await && { name: 'for await', since: 63 },
  (n, inFunction) => n.type === 'AwaitExpression' && !inFunction && { name: 'await outside a function', since: 89 },
  regexFlag('d', 'regular expression flag d', 90),
  regexFlag('v', 'regular expression flag v', 112),
  (n) => n.type === 'Literal' && n.regex && /\(\?<[A-Za-z_$]/.test(n.regex.pattern) && { name: 'named group in a regular expression', since: 64 },
  (n) => n.type === 'Literal' && n.regex && /u|v/.test(n.regex.flags) && /\\p\{/i.test(n.regex.pattern) && { name: 'letter class in a regular expression (\\p{…})', since: 64 },
];
const FUNCTIONS = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression']);

function parse(code) {
  const base = { ecmaVersion: 'latest', locations: true, allowHashBang: true };
  // A classic script first; modules allow import, export and await at the top.
  let first;
  for (const sourceType of ['script', 'module']) {
    try { return acorn.parse(code, { ...base, sourceType }); } catch (e) { first ??= e; }
  }
  throw first;
}

/**
 * @returns {{ readable: boolean, error?: string, found: Array<{ name: string, since: number, line: number, column: number, count: number }> }}
 *   `readable: false` means that even today's language does not allow this script.
 */
export function unreadableSyntax(code, chrome) {
  let tree;
  try { tree = parse(code); } catch (e) { return { readable: false, error: e.message, found: [] }; }
  const found = new Map();
  const stack = [[tree, false]];
  while (stack.length) {
    const [n, inFunction] = stack.pop();
    for (const test of TESTS) {
      const hit = test(n, inFunction);
      if (!hit || hit.since <= chrome) continue;
      const { name, since, after, sign } = hit;
      // Point at the sign itself, not at the start of the sentence it is in.
      const spot = sign ? code.indexOf(sign, after) : -1;
      const { line, column } = spot < 0 ? n.loc.start : acorn.getLineInfo(code, spot);
      const at = { line, column };
      const old = found.get(name);
      if (!old) found.set(name, { name, since, ...at, count: 1 });
      else {
        old.count += 1;
        if (at.line < old.line || (at.line === old.line && at.column < old.column)) Object.assign(old, at);
      }
    }
    const inner = inFunction || FUNCTIONS.has(n.type) || n.type === 'PropertyDefinition';
    for (const key in n) {
      const v = n[key];
      if (key === 'loc' || !v || typeof v !== 'object') continue;
      if (Array.isArray(v)) { for (const c of v) if (c?.type) stack.push([c, inner]); } else if (typeof v.type === 'string') stack.push([v, inner]);
    }
  }
  return { readable: true, found: [...found.values()].sort((a, b) => a.line - b.line || a.column - b.column) };
}

/** A short piece of the code around a place, so a person can find it in a file that is one long line. */
export function snippet(code, line, column, around = 60) {
  const text = code.split('\n')[line - 1] ?? '';
  const from = Math.max(0, column - around);
  const to = Math.min(text.length, column + around);
  return `${from ? '…' : ''}${text.slice(from, to).trim()}${to < text.length ? '…' : ''}`;
}
