'use strict';
/* Ayudas compartidas por las pruebas del servidor: arranque con relojes acelerados y clientes WebSocket reales. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const WebSocket = require('ws');
const { createApp, PROTOCOL } = require('../server.js');

const FAST = {
  questionMs: (secs) => secs * 100, graceMs: 150, settleMs: 40, revealMs: 400,
  hostGoneMs: 400, ghostMs: 700, emptyMs: 1500, tickMs: 15, helloMs: 600,
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function boot(extra = {}) {
  const app = createApp({ ...FAST, ...extra });
  const port = await app.listen(0, '127.0.0.1');
  app.wsUrl = `ws://127.0.0.1:${port}/ws`;
  app.base = `http://127.0.0.1:${port}`;
  app.port = port;
  return app;
}
/* Ejecuta el cuerpo con un servidor propio y lo apaga al terminar, pase lo que pase. */
function withApp(name, fn, extra, opts = {}) {
  test(name, opts, async () => {
    const app = await boot(extra);
    const clients = [];
    app.track = (c) => { clients.push(c); return c; };
    try { await fn(app); } finally { clients.forEach((c) => c.close()); await app.close(); }
  });
}

class Client {
  constructor(app, name = 'Ana', pid = crypto.randomBytes(12).toString('hex')) {
    this.app = app; this.name = name; this.pid = pid;
    this.state = null; this.log = []; this.errors = []; this.subs = new Set(); this.rid = 0;
    this.open = false; this.closeCode = null;
    app.track(this);
  }
  connect() {
    return new Promise((resolve, reject) => {
      const ws = (this.ws = new WebSocket(this.app.wsUrl));
      let first = true;
      ws.on('error', (e) => { if (first) { first = false; reject(e); } });
      ws.on('open', () => { this.open = true; this.send({ t: 'hello', v: PROTOCOL, pid: this.pid }); });
      ws.on('close', (code) => { this.open = false; this.closeCode = code; this._fire(); });
      ws.on('message', (d) => {
        const m = JSON.parse(d.toString());
        this.log.push(m);
        if (m.t === 'room') this.state = m;
        else if (m.t === 'none') this.state = null;
        else if (m.t === 'error') this.errors.push(m);
        if (first && (m.t === 'room' || m.t === 'none')) { first = false; resolve(this); }
        this._fire(m);
      });
    });
  }
  send(o) { this.ws.send(JSON.stringify(o)); }
  _fire(m) { for (const f of [...this.subs]) f(m); }
  /* Espera a que el último estado cumpla la condición (la mira ya y tras cada mensaje). */
  until(pred, label = 'la condición', ms = 3000) {
    return new Promise((resolve, reject) => {
      let t;
      const done = () => { clearTimeout(t); this.subs.delete(check); };
      const check = () => {
        try { if (pred(this.state, this)) { done(); resolve(this.state); } } catch (e) { done(); reject(e); }
      };
      t = setTimeout(() => {
        done();
        const s = this.state;
        reject(new Error(`Tiempo agotado esperando ${label}. Estado: ${s ? JSON.stringify({ phase: s.phase, q: s.q, order: s.order, host: s.host }) : 'ninguno'}; cierre: ${this.closeCode}`));
      }, ms);
      this.subs.add(check);
      check();
    });
  }
  request(o, ms = 2000) {
    const rid = ++this.rid;
    return new Promise((resolve, reject) => {
      let t;
      const done = () => { clearTimeout(t); this.subs.delete(check); };
      const check = (m) => { if (m && m.rid === rid) { done(); resolve(m); } };
      t = setTimeout(() => { done(); reject(new Error('Sin respuesta a ' + o.t)); }, ms);
      this.subs.add(check);
      this.send({ ...o, rid });
    });
  }
  waitClose(ms = 2000) { return this.until(() => !this.open, 'el cierre de la conexión', ms).catch(() => {}); }
  close() { try { this.ws.terminate(); } catch (e) { /* ya cerrado */ } }
}

async function connected(app, name, pid) { return new Client(app, name, pid).connect(); }

/* Crea una sala con n jugadores conectados; el primero es el anfitrión. */
async function lobby(app, n, names = ['Ana', 'Beto', 'Caro', 'Dani']) {
  const cs = [];
  for (let i = 0; i < n; i++) cs.push(await connected(app, names[i]));
  const r = await cs[0].request({ t: 'create', name: names[0], av: 'david' });
  assert.equal(r.t, 'room', JSON.stringify(r));
  for (let i = 1; i < n; i++) {
    const j = await cs[i].request({ t: 'join', code: r.code, name: names[i], av: 'david' });
    assert.equal(j.t, 'room', JSON.stringify(j));
  }
  await cs[0].until((s) => s.order.length === n, 'la sala completa');
  return { cs, code: r.code, room: app.rooms.get(r.code) };
}
const allUntil = (cs, pred, label) => Promise.all(cs.map((c) => c.until(pred, label)));

module.exports = { FAST, sleep, boot, withApp, Client, connected, lobby, allUntil };
