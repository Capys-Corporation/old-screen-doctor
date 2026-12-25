// A small client for the DevTools protocol. Old engines (63) are too old for today's automation libraries.
export class Cdp {
  #ws; #id = 0; #waiting = new Map(); #handlers = new Map(); #closed = false;

  static async connect(url) {
    const c = new Cdp();
    c.#ws = new WebSocket(url);
    await new Promise((ok, no) => {
      c.#ws.addEventListener('open', ok, { once: true });
      c.#ws.addEventListener('error', () => no(new Error('Could not connect to the browser')), { once: true });
    });
    c.#ws.addEventListener('message', (e) => c.#receive(JSON.parse(e.data)));
    c.#ws.addEventListener('close', () => {
      c.#closed = true;
      for (const { no } of c.#waiting.values()) no(new Error('The browser closed'));
      c.#waiting.clear();
    });
    return c;
  }

  #receive(m) {
    if (m.id) {
      const w = this.#waiting.get(m.id);
      if (!w) return;
      this.#waiting.delete(m.id);
      if (m.error) w.no(new Error(`${w.method}: ${m.error.message}`)); else w.ok(m.result);
      return;
    }
    for (const h of this.#handlers.get(m.method) ?? []) h(m.params);
  }

  on(event, handler) {
    if (!this.#handlers.has(event)) this.#handlers.set(event, []);
    this.#handlers.get(event).push(handler);
  }

  send(method, params = {}, timeout = 30000) {
    if (this.#closed) return Promise.reject(new Error('The browser closed'));
    const id = ++this.#id;
    return new Promise((ok, no) => {
      const t = setTimeout(() => { this.#waiting.delete(id); no(new Error(`${method}: no answer in ${timeout / 1000} s`)); }, timeout);
      t.unref?.();
      this.#waiting.set(id, { method, ok: (v) => { clearTimeout(t); ok(v); }, no: (e) => { clearTimeout(t); no(e); } });
      this.#ws.send(JSON.stringify({ id, method, params }));
    });
  }

  /** Runs a function in the page. It must be written in JavaScript the old engine can read. */
  async run(fn, ...args) {
    const src = typeof fn === 'string' ? fn : `(${fn})(${args.map((a) => JSON.stringify(a)).join(',')})`;
    const r = await this.send('Runtime.evaluate', { expression: src, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  }

  close() { this.#ws.close(); }
}
