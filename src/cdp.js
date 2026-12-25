// A small client for the DevTools protocol. Old engines (63) are too old for today's automation libraries.

/** One line to the browser: a pipe or a web socket. It can hold several sessions, one for each page. */
class Line {
  #send; #id = 0; #waiting = new Map(); #sessions = new Map(); #closed = false;
  constructor(send) { this.#send = send; }

  receive(text) {
    const m = JSON.parse(text);
    if (!m.id) return this.#sessions.get(m.sessionId ?? '')?.hear(m.method, m.params);
    const w = this.#waiting.get(m.id);
    if (!w) return undefined;
    this.#waiting.delete(m.id);
    return m.error ? w.no(new Error(`${w.method}: ${m.error.message}`)) : w.ok(m.result);
  }

  gone() {
    this.#closed = true;
    for (const { no } of this.#waiting.values()) no(new Error('The browser closed'));
    this.#waiting.clear();
  }

  ask(sessionId, method, params, timeout) {
    if (this.#closed) return Promise.reject(new Error('The browser closed'));
    const id = ++this.#id;
    return new Promise((ok, no) => {
      const t = setTimeout(() => { this.#waiting.delete(id); no(new Error(`${method}: no answer in ${timeout / 1000} s`)); }, timeout);
      t.unref?.();
      this.#waiting.set(id, { method, ok: (v) => { clearTimeout(t); ok(v); }, no: (e) => { clearTimeout(t); no(e); } });
      this.#send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }

  session(id, close) { const s = new Cdp(this, id, () => { this.#sessions.delete(id); close?.(); }); this.#sessions.set(id, s); return s; }
}

export class Cdp {
  #line; #id; #close; #handlers = new Map();
  constructor(line, id, close) { this.#line = line; this.#id = id; this.#close = close; }

  /** Engine 63: one web socket for each page. */
  static async overSocket(url) {
    const ws = new WebSocket(url);
    await new Promise((ok, no) => {
      ws.addEventListener('open', ok, { once: true });
      ws.addEventListener('error', () => no(new Error('Could not connect to the browser')), { once: true });
    });
    const line = new Line((text) => ws.send(text));
    ws.addEventListener('message', (e) => line.receive(e.data));
    ws.addEventListener('close', () => line.gone());
    return line.session('', () => ws.close());
  }

  /** Newer engines: one pipe that only we can use. Messages end with a zero byte. */
  static overPipe(to, from) {
    const line = new Line((text) => to.write(`${text}\0`));
    let parts = [];
    from.on('data', (d) => {
      for (let at; (at = d.indexOf(0)) >= 0; d = d.subarray(at + 1)) { parts.push(d.subarray(0, at)); const text = Buffer.concat(parts).toString('utf8'); parts = []; line.receive(text); }
      if (d.length) parts.push(d);
    });
    for (const s of [to, from]) { s.on('error', () => line.gone()); s.on('close', () => line.gone()); }
    return line.session('');
  }

  /** Another session on the same pipe. */
  session(id) { return this.#line.session(id); }

  hear(event, params) { for (const h of this.#handlers.get(event) ?? []) h(params); }

  on(event, handler) {
    if (!this.#handlers.has(event)) this.#handlers.set(event, []);
    this.#handlers.get(event).push(handler);
  }

  send(method, params = {}, timeout = 30000) { return this.#line.ask(this.#id, method, params, timeout); }

  /** Runs a function in the page. It must be written in JavaScript the old engine can read. */
  async run(fn, ...args) {
    const src = typeof fn === 'string' ? fn : `(${fn})(${args.map((a) => JSON.stringify(a)).join(',')})`;
    const r = await this.send('Runtime.evaluate', { expression: src, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  }

  close() { this.#close(); }
}
