'use strict';
/*
 * Sabios del Libro · servidor de partidas en línea.
 *
 * Un solo proceso Node que hace dos cosas:
 *   1. Sirve la página (carpeta public/) por HTTP.
 *   2. Arbitra las partidas por WebSocket (ruta /ws): salas, turnos, tiempos y puntos.
 *
 * El servidor es la autoridad. Los navegadores solo piden cosas («responder la opción 2») y
 * pintan lo que el servidor les cuenta. Por eso nadie puede darse puntos a sí mismo, y el tiempo
 * de cada respuesta lo mide el servidor, no el teléfono del jugador.
 *
 * Las salas viven en memoria: si el proceso se reinicia, las partidas en curso se pierden.
 * No hay base de datos, cuentas ni archivos que guardar.
 *
 * Protocolo (JSON). Cliente → servidor:
 *   hello{v,pid}  create{name,av}  join{code,name,av}  leave  settings{patch}  start
 *   answer{q,c}   next{q,n}        kick{uid}           rematch  ping{ts}
 *   roll{n}       end   (estas dos, solo en el Progreso del Peregrino; las reglas están en camino.js)
 *   flip{n,i}     (Memoria: dar vuelta la carta i en el turno n; las reglas están en memoria.js; «end» y «next» también valen)
 * Servidor → cliente:
 *   hello{v}  room{...estado completo...}  none  error{msg}  kicked  replaced  pong{ts}
 * Las peticiones que esperan respuesta llevan `rid`; la respuesta lo repite.
 */
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { WebSocketServer } = require('ws');

const PUBLIC_DIR = path.join(__dirname, 'public');
const QUESTIONS = require('./public/questions.js');
const SH = require('./public/shared.js').createShared(QUESTIONS);
const { createCamino } = require('./camino.js');
const { createMemoria } = require('./memoria.js');

const PROTOCOL = 2;
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // sin I, L, O, 0 ni 1 para no confundir
const CODE_LEN = 5;

/* Todos los tiempos en milisegundos. Las pruebas automáticas los acortan. */
const DEFAULTS = {
  maxRooms: 300,
  maxClients: 2000,
  questionMs: (secs) => secs * 1000, // duración de cada pregunta según el ajuste «segundos»
  graceMs: 700,       // respuestas que llegan un instante después de acabar el tiempo se aceptan
  settleMs: 600,      // pausa tras la última respuesta antes de mostrar el resultado
  revealMs: 9000,     // cuánto se muestra la respuesta antes de pasar a la siguiente pregunta
  hostGoneMs: 10000,  // sin conexión durante este tiempo, el anfitrión pasa a otro jugador
  ghostMs: 20000,     // en la sala de espera, quien lleva tanto sin conexión pierde su lugar
  // Progreso del Peregrino
  rollMs: 25000,      // tiempo para tirar el dado; si pasa, el servidor lo tira por ti
  moveMs: (steps) => 1000 + steps * 240 + 350, // el dado rueda, el peregrino camina y hay una pausa
  levelMs: 9000,      // cuánto dura la pausa entre un nivel y el siguiente
  eventMs: 4200,      // cuánto se muestra la tarjeta de un lugar especial
  campRevealMs: 7000, // cuánto se muestra la respuesta antes de pasar el turno
  specGraceMs: 4000,  // cuando quien tiró ya respondió, los demás tienen este plazo extra
  offTurnMs: 2500,    // quien pierde la conexión en su turno lo pierde a los pocos segundos
  memMatchMs: 5000,   // memoria: cuánto se ve una pareja (con su versículo o su nota)
  memMissMs: 2600,    // memoria: cuánto se ven dos cartas que no hacen pareja
  rollDie: null,      // para pruebas: () => número del 1 al 6 (por defecto, aleatorio del servidor)
  firstPlayer: null,  // para pruebas: (n) => asiento que abre la partida (por defecto, al azar)
  board: null,        // para pruebas: un camino fijo (texto con la longitud elegida) en vez del generado
  seed: null,         // para pruebas: la semilla de la partida (decide el camino y el orden de las preguntas)
  emptyMs: 180000,    // sala sin nadie conectado durante este tiempo: se borra
  tickMs: 200,
  pingMs: 25000,
  helloMs: 10000,
  allowedOrigins: [], // vacío = cualquiera; si se llena, solo esos orígenes pueden abrir el WebSocket
};

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self'",
  "font-src 'self'",
  "connect-src 'self' ws: wss:",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
  "object-src 'none'",
].join('; ');

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};
const COMPRESSIBLE = new Set(['.html', '.css', '.js', '.svg', '.json', '.txt', '.webmanifest']);

/* ---------- utilidades ---------- */
function randomCode() {
  let s = '';
  for (let i = 0; i < CODE_LEN; i++) s += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
  return s;
}
function normCode(c) {
  return typeof c === 'string' ? c.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12) : '';
}
/* Nombre limpio: sin caracteres de control ni de dirección de texto, espacios simples, 16 caracteres. */
function cleanName(s, fallback) {
  s = typeof s === 'string' ? s : '';
  s = s.normalize('NFC').replace(/[\p{C}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim();
  s = Array.from(s).slice(0, 16).join('').trim();
  return s || fallback;
}

/* =====================================================================================
 *  Aplicación
 * ===================================================================================== */
function createApp(options = {}) {
  const o = { ...DEFAULTS, ...options };
  const rooms = new Map();   // código -> sala
  const members = new Map(); // pid (secreto del navegador) -> { code, uid }: a qué sala volver al reconectar
  const live = new Map();    // pid -> conexión WebSocket activa
  const now = () => Date.now();
  const camino = createCamino(o, SH);
  const memoria = createMemoria(o, SH);
  const engineOf = (room) => (room.mode === 'memoria' ? memoria : camino); // las reglas de la partida en curso

  /* ----- envío ----- */
  function send(ws, obj) {
    if (ws && ws.readyState === 1) {
      try { ws.send(JSON.stringify(obj)); } catch (e) { /* conexión rota: el cierre lo gestionará */ }
    }
  }
  const fail = (ws, rid, msg) => send(ws, { t: 'error', rid, msg });

  /* ----- estructura de una sala -----
     players: uid público -> { uid, pid (secreto, nunca sale del servidor), name, av, seq, ws, offSince, left, cur }
     cur = respuesta del jugador a la pregunta en curso { c, ms } o null. */
  function newRoom(code) {
    const room = {
      code, createdAt: now(), host: null, phase: 'lobby', settings: SH.defaultSettings(), seq: 0,
      players: new Map(), banned: new Set(),
      qs: [], Qs: [], seed: '', q: -1, roster: [], rounds: {},
      totalMs: 0, qStart: 0, endsAt: 0, settleAt: 0, nextAt: 0, idleSince: 0,
    };
    camino.reset(room);
    memoria.reset(room);
    return room;
  }
  function addPlayer(room, pid, name, av) {
    const p = {
      uid: crypto.randomBytes(4).toString('hex'), pid, name, av, seq: ++room.seq,
      ws: null, offSince: 0, left: false, cur: null,
    };
    room.players.set(p.uid, p);
    members.set(pid, { code: room.code, uid: p.uid });
    return p;
  }
  const seated = (room) => [...room.players.values()].filter((p) => !p.left).sort((a, b) => a.seq - b.seq);
  const anyConnected = (room) => { for (const p of room.players.values()) if (p.ws) return true; return false; };
  /* Si ya no queda nadie conectado, la sala se congela y empieza a contar para borrarse. */
  function freezeIfEmpty(room) {
    if (!room.idleSince && !anyConnected(room)) room.idleSince = now();
  }
  function findByPid(room, pid) {
    for (const p of room.players.values()) if (p.pid === pid) return p;
    return null;
  }
  function pickAvatar(room, want) {
    const keys = SH.AVATARS.map((a) => a.k);
    const used = new Set(seated(room).map((p) => p.av));
    let av = keys.includes(want) ? want : keys[0];
    if (used.has(av)) av = keys.find((k) => !used.has(k)) || av;
    return av;
  }
  function uniqueCode() {
    for (let i = 0; i < 50; i++) { const c = randomCode(); if (!rooms.has(c)) return c; }
    return null;
  }

  /* ----- estado que se envía a los clientes ----- */
  function publicState(room, t) {
    const s = { t: 'room', code: room.code, host: room.host, phase: room.phase, settings: room.settings, players: {} };
    for (const p of room.players.values()) s.players[p.uid] = { name: p.name, av: p.av, left: p.left, off: !p.ws };
    if (room.phase === 'lobby') {
      s.order = seated(room).map((p) => p.uid);
      s.pool = SH.poolFor(room.settings).length;
      return s;
    }
    if (room.mode) return engineOf(room).state(room, s, t);
    s.roster = room.roster;
    s.q = room.q;
    s.total = room.qs.length;
    s.totals = SH.totalsFrom(room.rounds, room.roster);
    if (room.phase === 'final') { s.verse = SH.hashStr(room.seed) % SH.VERSES.length; return s; }
    const Qd = room.Qs[room.q];
    if (room.phase === 'question') {
      s.Q = { cat: Qd.cat, text: Qd.text, opts: Qd.opts }; // la respuesta correcta NO viaja hasta el resultado
      s.totalMs = room.totalMs;
      s.leftMs = Math.max(0, room.endsAt - t);
      s.answered = room.roster.filter((uid) => { const p = room.players.get(uid); return p && p.cur; });
    } else if (room.phase === 'reveal') {
      s.Q = { cat: Qd.cat, text: Qd.text, opts: Qd.opts, correct: Qd.correct, expl: Qd.expl, ref: Qd.ref };
      s.res = room.rounds[room.q].res;
      s.nextMs = Math.max(0, room.nextAt - t);
    }
    return s;
  }
  /* Envía el estado a todos los conectados. `reply` = { uid, rid } añade el rid a quien lo pidió. */
  function pushRoom(room, reply) {
    const base = publicState(room, now());
    for (const p of room.players.values()) {
      if (!p.ws) continue;
      const m = { ...base, you: p.uid };
      if (room.phase === 'question') m.mine = p.cur ? p.cur.c : null;
      if (reply && reply.uid === p.uid && reply.rid !== undefined) m.rid = reply.rid;
      send(p.ws, m);
    }
  }

  /* ----- ciclo de vida de la sala ----- */
  function attach(room, p, ws) {
    const t = now();
    if (room.idleSince) { // la sala estuvo congelada sin nadie: se descuenta ese tiempo
      const d = t - room.idleSince;
      room.idleSince = 0;
      if (room.qStart) room.qStart += d;
      if (room.endsAt) room.endsAt += d;
      if (room.nextAt) room.nextAt += d;
      camino.shift(room, d);
      memoria.shift(room, d);
      room.settleAt = 0;
      for (const x of room.players.values()) if (x.offSince) x.offSince += d;
    }
    p.ws = ws;
    p.offSince = 0;
  }
  function destroyRoom(room, notify = true) {
    for (const p of room.players.values()) {
      const m = members.get(p.pid);
      if (m && m.code === room.code) members.delete(p.pid);
      if (notify && p.ws) send(p.ws, { t: 'none', why: 'closed' });
    }
    rooms.delete(room.code);
  }
  /* Pasa el mando de la sala. Sin `force` solo elige a alguien conectado. */
  function transferHost(room, force) {
    const cands = seated(room).filter((p) => p.uid !== room.host && (force || p.ws));
    cands.sort((a, b) => (!!b.ws - !!a.ws) || (a.seq - b.seq));
    if (!cands.length) return false;
    room.host = cands[0].uid;
    return true;
  }
  /* Quita del todo a un jugador (sala de espera, expulsión o fantasma). */
  function dropPlayer(room, p) {
    room.players.delete(p.uid);
    const m = members.get(p.pid);
    if (m && m.uid === p.uid) members.delete(p.pid);
    if (!seated(room).length) { destroyRoom(room, false); return; }
    if (room.host === p.uid) transferHost(room, true);
    freezeIfEmpty(room);
  }
  function leaveRoom(room, p) {
    const m = members.get(p.pid);
    if (m && m.uid === p.uid) members.delete(p.pid);
    if (room.phase === 'lobby') dropPlayer(room, p);
    else {
      p.left = true; // en partida se conserva el registro para el marcador
      p.ws = null;
      if (!seated(room).length) { destroyRoom(room, false); return; }
      if (room.host === p.uid) transferHost(room, true);
      freezeIfEmpty(room);
    }
    if (rooms.has(room.code)) pushRoom(room);
  }
  function resetToLobby(room) {
    for (const p of [...room.players.values()]) {
      if (p.left) room.players.delete(p.uid);
      else p.cur = null;
    }
    room.phase = 'lobby'; room.q = -1; room.qs = []; room.Qs = []; room.roster = []; room.rounds = {};
    room.seed = ''; room.qStart = room.endsAt = room.nextAt = room.settleAt = 0;
    camino.reset(room);
    memoria.reset(room);
  }

  /* ----- fases de la partida ----- */
  function startQuestion(room, idx, t) {
    room.phase = 'question';
    room.q = idx;
    room.qStart = t;
    room.endsAt = t + room.totalMs;
    room.settleAt = 0;
    for (const p of room.players.values()) p.cur = null;
    if (!room.Qs[idx]) room.Qs[idx] = SH.buildQ(room.seed, idx, room.qs[idx]);
  }
  function reveal(room, t) {
    const Qd = room.Qs[room.q];
    const prev = room.rounds[room.q - 1] && room.rounds[room.q - 1].res;
    const res = SH.scoreRound(Qd, room.totalMs, room.roster, (uid) => { const p = room.players.get(uid); return p ? p.cur : null; }, prev);
    room.rounds[room.q] = { res };
    room.phase = 'reveal';
    room.nextAt = t + o.revealMs;
  }
  function advance(room, t) {
    if (room.q + 1 >= room.qs.length) { room.phase = 'final'; room.nextAt = 0; }
    else startQuestion(room, room.q + 1, t);
  }

  /* Se ejecuta cada `tickMs` para cada sala: cierra rondas, avanza y limpia. */
  function stepRoom(room, t) {
    if (room.idleSince) { // nadie conectado: todo en pausa hasta que alguien vuelva (o se agote la espera)
      if (t - room.idleSince > o.emptyMs) destroyRoom(room, false);
      return;
    }
    let changed = false;

    if (room.phase === 'lobby') {
      for (const p of [...room.players.values()]) {
        if (!p.ws && p.offSince && t - p.offSince > o.ghostMs) { dropPlayer(room, p); changed = true; }
      }
      if (!rooms.has(room.code)) return;
    }

    const host = room.players.get(room.host);
    if (!host || host.left || (!host.ws && t - host.offSince > o.hostGoneMs)) {
      if (transferHost(room, false)) changed = true;
    }

    if (room.mode && room.phase !== 'lobby') {
      if (engineOf(room).step(room, t)) changed = true;
    } else if (room.phase === 'question') {
      const active = room.roster.map((uid) => room.players.get(uid)).filter((p) => p && !p.left && p.ws);
      if (t >= room.endsAt + o.graceMs) { reveal(room, t); changed = true; }
      else if (active.length && active.every((p) => p.cur)) {
        if (!room.settleAt) room.settleAt = t + o.settleMs;
        if (t >= room.settleAt) { reveal(room, t); changed = true; }
      } else room.settleAt = 0;
    } else if (room.phase === 'reveal' && t >= room.nextAt) {
      advance(room, t);
      changed = true;
    }

    if (changed) pushRoom(room);
  }

  /* ----- mensajes del cliente ----- */
  function ctxOf(ws) {
    const m = ws.pid && members.get(ws.pid);
    const room = m && rooms.get(m.code);
    const p = room && room.players.get(m.uid);
    return p && p.ws === ws && !p.left ? { room, p } : null;
  }
  /* Si la persona ya estaba en otra sala, sale de ella antes de crear o unirse a una nueva. */
  function leaveCurrent(ws) {
    const c = ctxOf(ws);
    if (c) leaveRoom(c.room, c.p);
  }

  function onHello(ws, m) {
    if (ws.pid) return;
    const pid = typeof m.pid === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(m.pid) ? m.pid : null;
    if (!pid) { ws.close(1008, 'pid'); return; }
    clearTimeout(ws.helloTimer);
    const old = live.get(pid);
    if (old && old !== ws) { // el mismo jugador abrió otra pestaña o reconectó antes de que se notara la caída
      old.replaced = true;
      send(old, { t: 'replaced' });
      try { old.close(4001, 'replaced'); } catch (e) { /* ya cerrada */ }
    }
    ws.pid = pid;
    live.set(pid, ws);
    send(ws, { t: 'hello', v: PROTOCOL });
    const mem = members.get(pid);
    const room = mem && rooms.get(mem.code);
    const p = room && room.players.get(mem.uid);
    if (p && !p.left) { attach(room, p, ws); pushRoom(room, { uid: p.uid }); }
    else { if (mem) members.delete(pid); send(ws, { t: 'none' }); }
  }

  function onMessage(ws, text) {
    let m;
    try { m = JSON.parse(text); } catch (e) { return; }
    if (!m || typeof m !== 'object' || typeof m.t !== 'string') return;
    const rid = Number.isInteger(m.rid) ? m.rid : undefined;
    if (m.t === 'ping') { send(ws, { t: 'pong', ts: typeof m.ts === 'number' ? m.ts : 0 }); return; }
    if (m.t === 'hello') { onHello(ws, m); return; }
    if (!ws.pid) return;

    switch (m.t) {
      case 'create': {
        leaveCurrent(ws);
        if (rooms.size >= o.maxRooms) return fail(ws, rid, 'El servidor está lleno ahora mismo. Inténtalo de nuevo en unos minutos.');
        const code = uniqueCode();
        if (!code) return fail(ws, rid, 'No se pudo crear la sala. Inténtalo otra vez.');
        const room = newRoom(code);
        const p = addPlayer(room, ws.pid, cleanName(m.name, SH.avatarOf(m.av).n), pickAvatar(room, m.av));
        room.host = p.uid;
        rooms.set(code, room);
        attach(room, p, ws);
        pushRoom(room, { uid: p.uid, rid });
        return;
      }
      case 'join': {
        const code = normCode(m.code);
        if (code.length !== CODE_LEN) return fail(ws, rid, `El código tiene ${CODE_LEN} letras o números.`);
        const room = rooms.get(code);
        if (!room) return fail(ws, rid, 'Esa sala no existe. Revisa el código.');
        let p = findByPid(room, ws.pid);
        if (!p) {
          if (room.banned.has(ws.pid)) return fail(ws, rid, 'El anfitrión no te permite entrar a esta sala.');
          if (room.phase !== 'lobby') return fail(ws, rid, 'La partida ya empezó. Pídele a tu anfitrión una sala nueva o espera la revancha.');
          if (seated(room).length >= SH.MAX_PLAYERS) return fail(ws, rid, `La sala está llena (${SH.MAX_PLAYERS} de ${SH.MAX_PLAYERS}).`);
          leaveCurrent(ws);
          p = addPlayer(room, ws.pid, cleanName(m.name, SH.avatarOf(m.av).n), pickAvatar(room, m.av));
        } else {
          if (p.left) { // volvió a una partida de la que había salido
            leaveCurrent(ws);
            p.left = false;
            members.set(ws.pid, { code: room.code, uid: p.uid });
          } else {
            const cur = members.get(ws.pid);
            if (!cur || cur.code !== room.code) { leaveCurrent(ws); members.set(ws.pid, { code: room.code, uid: p.uid }); }
          }
        }
        if (p.ws && p.ws !== ws) { try { p.ws.close(4001, 'replaced'); } catch (e) { /* ya cerrada */ } }
        attach(room, p, ws);
        pushRoom(room, { uid: p.uid, rid });
        return;
      }
      case 'leave': {
        const c = ctxOf(ws);
        if (c) leaveRoom(c.room, c.p);
        send(ws, { t: 'none', rid });
        return;
      }
    }

    const c = ctxOf(ws);
    if (!c) return;
    const { room, p } = c;
    const isHost = room.host === p.uid;

    switch (m.t) {
      case 'settings': {
        if (!isHost || room.phase !== 'lobby') return;
        room.settings = SH.normalizeSettings(room.settings, m.patch);
        pushRoom(room);
        return;
      }
      case 'kick': {
        if (!isHost || room.phase !== 'lobby' || typeof m.uid !== 'string' || m.uid === p.uid) return;
        const target = room.players.get(m.uid);
        if (!target) return;
        room.banned.add(target.pid);
        send(target.ws, { t: 'kicked' });
        send(target.ws, { t: 'none' });
        dropPlayer(room, target);
        if (rooms.has(room.code)) pushRoom(room);
        return;
      }
      case 'start': {
        if (!isHost || room.phase !== 'lobby') return;
        const roster = seated(room).slice(0, SH.MAX_PLAYERS).map((x) => x.uid);
        if (room.settings.mode === 'camino' || room.settings.mode === 'memoria') {
          room.roster = roster;
          const err = (room.settings.mode === 'memoria' ? memoria : camino).start(room, now());
          if (err) { room.roster = []; return fail(ws, rid, err); }
          pushRoom(room);
          return;
        }
        const seed = crypto.randomBytes(5).toString('hex');
        const qs = SH.pickQuestions(room.settings, seed);
        if (!qs.length) return fail(ws, rid, 'No hay preguntas con esos filtros.');
        room.roster = roster;
        room.seed = seed;
        room.qs = qs;
        room.Qs = [];
        room.rounds = {};
        room.totalMs = o.questionMs(room.settings.secs);
        startQuestion(room, 0, now());
        pushRoom(room);
        return;
      }
      case 'answer': {
        if (room.phase !== 'question' || m.q !== room.q) return;
        if (!Number.isInteger(m.c) || m.c < 0 || m.c > 3) return;
        if (!room.roster.includes(p.uid) || p.cur) return;
        const t = now();
        if (t > room.endsAt + o.graceMs) return;
        p.cur = { c: m.c, ms: SH.clamp(t - room.qStart, 0, room.totalMs) };
        if (room.mode === 'camino') camino.onAnswer(room, p, t);
        pushRoom(room);
        return;
      }
      case 'next': {
        if (room.mode) { if (engineOf(room).skipWait(room, p, isHost, m, now())) pushRoom(room); return; }
        if (!isHost || room.phase !== 'reveal' || m.q !== room.q) return;
        advance(room, now());
        pushRoom(room);
        return;
      }
      case 'roll': {
        if (room.mode === 'camino' && camino.roll(room, p, m.n, now())) pushRoom(room);
        return;
      }
      case 'flip': {
        if (room.mode === 'memoria' && memoria.flip(room, p, m.n, m.i, now())) pushRoom(room);
        return;
      }
      case 'end': {
        if (isHost && room.mode && engineOf(room).end(room)) pushRoom(room);
        return;
      }
      case 'rematch': {
        if (!isHost || room.phase !== 'final') return;
        resetToLobby(room);
        pushRoom(room);
        return;
      }
      default:
    }
  }

  function onClose(ws) {
    clearTimeout(ws.helloTimer);
    if (ws.pid && live.get(ws.pid) === ws) live.delete(ws.pid);
    const m = ws.pid && members.get(ws.pid);
    const room = m && rooms.get(m.code);
    const p = room && room.players.get(m.uid);
    if (p && p.ws === ws) {
      p.ws = null;
      p.offSince = now();
      freezeIfEmpty(room);
      if (!room.idleSince) pushRoom(room);
    }
  }

  /* Límite de ritmo por conexión: ráfaga de 30 mensajes y 15 por segundo sostenidos. */
  function allow(ws) {
    const t = now();
    const b = ws.bucket;
    b.tokens = Math.min(30, b.tokens + (t - b.at) * 0.015);
    b.at = t;
    if (b.tokens < 1) return false;
    b.tokens -= 1;
    return true;
  }

  /* ----- WebSocket ----- */
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4096, perMessageDeflate: false });
  wss.on('connection', (ws) => {
    ws.isAlive = true;
    ws.pid = null;
    ws.strikes = 0;
    ws.bucket = { tokens: 30, at: now() };
    ws.helloTimer = setTimeout(() => { if (!ws.pid) ws.close(4000, 'hello'); }, o.helloMs);
    ws.on('pong', () => { ws.isAlive = true; });
    ws.on('error', () => { /* el cierre se gestiona en 'close' */ });
    ws.on('close', () => onClose(ws));
    ws.on('message', (data, isBinary) => {
      ws.isAlive = true;
      if (isBinary) return;
      if (!allow(ws)) { if (++ws.strikes > 60) ws.close(1008, 'rate'); return; }
      try { onMessage(ws, data.toString()); } catch (e) { console.error('Error al procesar un mensaje:', e); }
    });
  });

  /* ----- HTTP: archivos estáticos ----- */
  const fileCache = new Map();
  function loadFile(abs) {
    const st = fs.statSync(abs);
    if (!st.isFile()) return null;
    const c = fileCache.get(abs);
    if (c && c.mtimeMs === st.mtimeMs && c.size === st.size) return c;
    const raw = fs.readFileSync(abs);
    const ext = path.extname(abs).toLowerCase();
    const entry = {
      mtimeMs: st.mtimeMs, size: st.size, raw, ext, type: TYPES[ext],
      gz: COMPRESSIBLE.has(ext) && raw.length > 600 ? zlib.gzipSync(raw, { level: 9 }) : null,
      etag: '"' + crypto.createHash('sha1').update(raw).digest('base64url').slice(0, 22) + '"',
    };
    fileCache.set(abs, entry);
    return entry;
  }

  function handleHttp(req, res) {
    res.setHeader('Content-Security-Policy', CSP);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Método no permitido');
    }
    let pathname;
    try { pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); }
    catch (e) { res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Petición no válida'); }

    if (pathname === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(req.method === 'HEAD' ? undefined : '{"ok":true}');
    }
    if (pathname === '/') pathname = '/index.html';
    const abs = path.normalize(path.join(PUBLIC_DIR, pathname));
    let file = null;
    if (!pathname.includes('\0') && abs.startsWith(PUBLIC_DIR + path.sep)) {
      try { file = loadFile(abs); } catch (e) { file = null; }
    }
    if (!file || !file.type) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end('No encontrado');
    }
    const headers = {
      'Content-Type': file.type,
      ETag: file.etag,
      'Cache-Control': file.ext === '.woff2' ? 'public, max-age=2592000, immutable' : 'no-cache',
    };
    if (req.headers['if-none-match'] === file.etag) { res.writeHead(304, headers); return res.end(); }
    let body = file.raw;
    if (file.gz) {
      headers.Vary = 'Accept-Encoding';
      if (/\bgzip\b/.test(req.headers['accept-encoding'] || '')) { body = file.gz; headers['Content-Encoding'] = 'gzip'; }
    }
    headers['Content-Length'] = body.length;
    res.writeHead(200, headers);
    res.end(req.method === 'HEAD' ? undefined : body);
  }

  const server = http.createServer(handleHttp);
  server.keepAliveTimeout = 65000; // por encima del límite habitual de los balanceadores (evita errores 502)
  server.headersTimeout = 66000;
  server.on('clientError', (err, socket) => { try { socket.end('HTTP/1.1 400 Bad Request\r\n\r\n'); } catch (e) { /* ignorar */ } });
  server.on('upgrade', (req, socket, head) => {
    let ok = false;
    try { ok = new URL(req.url, 'http://localhost').pathname === '/ws'; } catch (e) { ok = false; }
    const origin = req.headers.origin;
    if (!ok) { socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n'); socket.destroy(); return; }
    if (origin && o.allowedOrigins.length && !o.allowedOrigins.includes(origin)) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); socket.destroy(); return;
    }
    if (wss.clients.size >= o.maxClients) {
      socket.write('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n'); socket.destroy(); return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  });

  /* ----- relojes ----- */
  const tickTimer = setInterval(() => {
    const t = now();
    for (const room of [...rooms.values()]) {
      try { stepRoom(room, t); } catch (e) { console.error('Error en la sala', room.code, e); }
    }
  }, o.tickMs);
  const pingTimer = setInterval(() => {
    for (const ws of wss.clients) {
      if (ws.isAlive === false) { ws.terminate(); continue; }
      ws.isAlive = false;
      try { ws.ping(); } catch (e) { /* ignorar */ }
    }
  }, o.pingMs);
  tickTimer.unref();
  pingTimer.unref();

  function listen(port, host) {
    return new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => { server.off('error', reject); resolve(server.address().port); });
    });
  }
  function close() {
    clearInterval(tickTimer);
    clearInterval(pingTimer);
    for (const ws of wss.clients) { try { ws.terminate(); } catch (e) { /* ignorar */ } }
    return new Promise((resolve) => {
      wss.close(() => server.close(() => resolve()));
      if (server.closeAllConnections) server.closeAllConnections();
    });
  }

  return { server, wss, rooms, members, options: o, listen, close };
}

/* =====================================================================================
 *  Arranque
 * ===================================================================================== */
function lanAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const i of list || []) if ((i.family === 'IPv4' || i.family === 4) && !i.internal) out.push(i.address);
  }
  return out;
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  const host = process.env.HOST || '0.0.0.0';
  const app = createApp({
    maxRooms: Number(process.env.MAX_ROOMS) || DEFAULTS.maxRooms,
    allowedOrigins: (process.env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean),
  });
  app.listen(port, host).then((p) => {
    console.log('Sabios del Libro está en marcha.');
    console.log(`  En este equipo:  http://localhost:${p}`);
    for (const ip of lanAddresses()) console.log(`  En tu red local: http://${ip}:${p}`);
  }).catch((e) => {
    console.error(e.code === 'EADDRINUSE' ? `El puerto ${port} ya está en uso. Prueba con otro: PORT=3001 npm start` : e);
    process.exit(1);
  });
  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.on(sig, () => { app.close().then(() => process.exit(0)); setTimeout(() => process.exit(0), 3000).unref(); });
  }
}

module.exports = { createApp, DEFAULTS, PROTOCOL, CODE_ALPHABET };
