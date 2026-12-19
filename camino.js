/*
 * Sabios del Libro · Progreso del Peregrino (reglas del tablero).
 *
 * Este módulo no sabe nada de redes ni de pantallas: solo cambia el estado de la sala. Lo llama quien
 * lleva la partida desde sus relojes y mensajes (server.js en la versión abierta; el navegador del
 * anfitrión en la versión de Claude) y después avisa a los jugadores.
 *
 *   Node:       const { createCamino } = require('./camino.js')
 *   Navegador:  window.createCamino(opciones, SH)
 *
 * Fases de la partida (room.phase):
 *   roll      quien tiene el turno tira el dado (si no lo hace a tiempo, el juego lo tira por él)
 *   move      el dado rueda y el peregrino camina; al terminar se resuelve la casilla
 *   event     lugar especial del camino (avanzar, retroceder, perder turno, tirar otra vez)
 *   question  pregunta de la casilla: todos pueden responder, pero solo cuenta la de quien tiró
 *   reveal    se muestra la respuesta correcta y qué pasó con el peregrino
 *   final     alguien entró en la Ciudad Celestial (o el anfitrión terminó la partida)
 *
 * Reglas:
 *   - Tiras un dado y avanzas esas casillas. Si la casilla es de pregunta: acertar = te quedas;
 *     fallar = vuelves a donde estabas. Si sacaste 6 y aciertas, tiras otra vez.
 *   - Los lugares de «El Progreso del Peregrino» tienen su efecto (ver SQUARES en shared.js).
 *   - Para entrar a la Ciudad Celestial hay que acertar la pregunta de la puerta; quien falla lo
 *     vuelve a intentar en su siguiente turno, sin tirar el dado.
 *   - El dado lo tira quien lleva la partida, no el jugador: así nadie puede escogerse el número.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = { createCamino: factory(require('node:crypto')) };
  else root.createCamino = factory(null);
})(typeof self !== 'undefined' ? self : this, function (nodeCrypto) {
  'use strict';

  /* En el navegador no existe node:crypto: se usa Web Crypto con el mismo par de funciones. */
  function webCrypto() {
    const c = (typeof self !== 'undefined' ? self : globalThis).crypto;
    const u32 = () => { const a = new Uint32Array(1); c.getRandomValues(a); return a[0]; };
    return {
      randomInt(a, b) { // [a, b) o, con un solo argumento, [0, a)
        const lo = b === undefined ? 0 : a;
        const span = (b === undefined ? a : b) - lo;
        const lim = Math.floor(4294967296 / span) * span; // sin sesgo de módulo
        let x;
        do { x = u32(); } while (x >= lim);
        return lo + (x % span);
      },
      randomBytes(n) {
        const buf = new Uint8Array(n);
        c.getRandomValues(buf);
        return { toString: () => Array.from(buf, (v) => v.toString(16).padStart(2, '0')).join('') };
      },
    };
  }
  const crypto = nodeCrypto || webCrypto();

  function createCamino(o, SH) {
    const roll6 = o.rollDie || (() => crypto.randomInt(1, 7));
    const firstSeat = (n) => (o.firstPlayer ? o.firstPlayer(n) : crypto.randomInt(n)) % n;
    const lastOf = (room) => room.board.length - 1;

    /* Estado propio del camino dentro de la sala. Se llama al crear la sala y al volver a la espera. */
    function reset(room) {
      room.mode = '';        // 'camino' mientras dura una partida de este modo
      room.board = '';
      room.pos = {};         // uid -> casilla
      room.hits = {};        // uid -> aciertos (de cualquier pregunta que se haya visto)
      room.skip = {};        // uid -> turnos por perder
      room.afk = {};         // uid -> tiradas seguidas que tuvo que hacer el servidor
      room.turn = null;      // uid de quien juega
      room.turnN = 0;        // contador de turnos (también cuenta cada «tira otra vez»)
      room.die = null;       // { v, from, to } de la última tirada
      room.ev = null;        // lugar especial que se acaba de resolver
      room.camp = null;      // { uid, from, to, cat, hard, gate } de la pregunta en curso
      room.mv = null;        // resultado de la pregunta: { uid, from, to, dest, ok, again, win }
      room.res = {};         // uid -> { c, ok, ms } de la última pregunta
      room.skipped = [];     // [{ uid, why }] a quienes se les pasó el turno al elegir al siguiente
      room.decks = {};       // mazos de preguntas por tema
      room.recent = [];      // últimas preguntas hechas (para no repetir pronto)
      room.refills = 0;
      room.actAt = 0;        // cuándo respondió quien tiró (los demás tienen un plazo extra)
      room.winner = null;
      room.ended = false;
    }

    /* ----- preguntas ----- */
    function drawQuestion(room, ctx) {
      const key = ctx.cat || '*'; // lugares difíciles y puerta final comparten mazo
      const deck = room.decks[key] || (room.decks[key] = []);
      if (!deck.length) {
        const ids = SH.poolBoard(room.settings, ctx.cat || null).map((q) => q.id);
        deck.push(...SH.shuffle(ids, SH.rng(`${room.seed}:mazo:${key}:${room.refills++}`)));
      }
      let i = deck.findIndex((id) => !room.recent.includes(id));
      if (i < 0) i = 0;
      const [id] = deck.splice(i, 1);
      room.recent.push(id);
      if (room.recent.length > 12) room.recent.shift();
      return id;
    }

    function askQuestion(room, t, ctx) {
      const uid = room.turn;
      const id = drawQuestion(room, ctx);
      room.q += 1;
      room.qs[room.q] = id;
      room.Qs[room.q] = SH.buildQ(room.seed, room.q, id);
      room.camp = {
        uid, from: room.die ? room.die.from : room.pos[uid], to: room.pos[uid],
        cat: ctx.cat || null, hard: !!ctx.hard, gate: !!ctx.gate,
      };
      room.phase = 'question';
      room.qStart = t;
      room.endsAt = t + room.totalMs;
      room.nextAt = 0;
      room.settleAt = 0;
      room.actAt = 0;
      for (const p of room.players.values()) p.cur = null;
    }

    /* ----- turnos ----- */
    /* Siguiente jugador que pueda jugar: presente, sin turno perdido y que no esté ausente.
       `fromIdx` es la posición en la lista de jugadores desde la que se cuenta; k empieza en `startK`. */
    function pickTurn(room, fromIdx, startK) {
      const ids = room.roster;
      const n = ids.length;
      for (let k = startK; k < startK + n * 2; k++) {
        const uid = ids[(((fromIdx + k) % n) + n) % n];
        const p = room.players.get(uid);
        if (!p || p.left) continue;
        if (room.skip[uid] > 0) { room.skip[uid]--; room.skipped.push({ uid, why: 'skip' }); continue; }
        if (!p.ws) { room.skipped.push({ uid, why: 'off' }); continue; }
        if ((room.afk[uid] || 0) >= 2) { room.skipped.push({ uid, why: 'afk' }); continue; }
        return uid;
      }
      return null;
    }

    /* Pasa el turno. opts.again: sigue el mismo jugador. opts.first: arranque, empieza por un jugador al azar.
       opts.note: aviso de por qué se pasó el turno del jugador anterior. */
    function nextTurn(room, t, opts = {}) {
      const ids = room.roster;
      room.skipped = opts.note ? [opts.note] : [];
      let from = ids.indexOf(room.turn);
      let startK = opts.again ? 0 : 1;
      if (opts.first) { from = firstSeat(ids.length) - 1; startK = 1; }
      let pick = pickTurn(room, from, startK);
      if (!pick) pick = ids.find((uid) => { const p = room.players.get(uid); return p && !p.left; }) || ids[0];
      room.turn = pick;
      room.turnN += 1;
      room.die = null; room.ev = null; room.camp = null; room.mv = null;
      if (room.pos[pick] >= lastOf(room)) { askQuestion(room, t, { gate: true }); return; } // ya está en la puerta
      room.phase = 'roll';
      room.endsAt = t + o.rollMs;
      room.nextAt = 0;
    }

    function start(room, t) {
      const st = room.settings;
      if (!SH.poolFor(st).length) return 'No hay preguntas con esos filtros.';
      reset(room);
      room.mode = 'camino';
      room.seed = o.seed || crypto.randomBytes(5).toString('hex'); // o.seed: solo para pruebas
      room.board = o.board && o.board.length === st.len ? o.board : SH.buildBoard(st.len, st.cats, room.seed); // o.board: solo para pruebas
      room.totalMs = o.questionMs(st.secs);
      room.q = -1; room.qs = []; room.Qs = []; room.rounds = {};
      for (const uid of room.roster) { room.pos[uid] = 0; room.hits[uid] = 0; room.skip[uid] = 0; room.afk[uid] = 0; }
      nextTurn(room, t, { first: true });
      return null;
    }

    /* ----- dado y casillas ----- */
    function doRoll(room, t) {
      const v = SH.clamp(Math.floor(Number(roll6())) || 1, 1, 6);
      const from = room.pos[room.turn];
      const to = Math.min(from + v, lastOf(room));
      room.die = { v, from, to };
      room.phase = 'move';
      room.endsAt = 0;
      room.nextAt = t + o.moveMs(to - from);
    }

    function land(room, t) {
      const uid = room.turn;
      const to = room.die.to;
      room.pos[uid] = to;
      const sq = SH.squareInfo(room.board, to);
      if (sq.kind === 'q') return askQuestion(room, t, { cat: sq.cat });
      if (sq.kind === 'hard') return askQuestion(room, t, { hard: true });
      if (sq.kind === 'gate') return askQuestion(room, t, { gate: true });
      // lugares sin pregunta: avanzar, retroceder, perder turno o tirar otra vez
      const last = lastOf(room);
      let dest = to, again = false, skip = 0;
      if (sq.kind === 'fwd') dest = Math.min(to + sq.n, last - 1);
      else if (sq.kind === 'back') dest = Math.max(to - sq.n, 0);
      else if (sq.kind === 'again') again = true;
      else if (sq.kind === 'skip') { skip = sq.n; room.skip[uid] = (room.skip[uid] || 0) + sq.n; }
      room.pos[uid] = dest;
      room.ev = { code: sq.code, from: to, dest, again, skip };
      room.phase = 'event';
      room.nextAt = t + o.eventMs;
      return undefined;
    }

    /* ----- preguntas: cuándo se cierran y qué pasa después ----- */
    function questionDone(room, t) {
      if (t >= room.endsAt + o.graceMs) return true;
      const act = room.players.get(room.turn);
      const actDone = !act || act.left || !act.ws || !!act.cur;
      if (!actDone) { room.settleAt = 0; return false; }
      const others = room.roster
        .map((uid) => room.players.get(uid))
        .filter((p) => p && !p.left && p.ws && p.uid !== room.turn);
      if (others.every((p) => p.cur)) {
        if (!room.settleAt) room.settleAt = t + o.settleMs;
        return t >= room.settleAt;
      }
      room.settleAt = 0;
      // quien tiró ya respondió: a los demás les queda un plazo corto para no frenar el juego
      return !!room.actAt && t >= room.actAt + o.specGraceMs;
    }

    function reveal(room, t) {
      const Qd = room.Qs[room.q];
      const res = {};
      for (const uid of room.roster) {
        const p = room.players.get(uid);
        const a = p && p.cur;
        if (a && Number.isInteger(a.c) && a.c >= 0 && a.c < 4) {
          const ok = a.c === Qd.correct;
          res[uid] = { c: a.c, ok, ms: SH.clamp(Math.round(Number(a.ms) || 0), 0, room.totalMs) };
          if (ok) room.hits[uid] = (room.hits[uid] || 0) + 1;
        } else res[uid] = { c: -1, ok: false, ms: 0 };
      }
      const c = room.camp;
      const ok = !!(res[c.uid] && res[c.uid].ok);
      const last = lastOf(room);
      let dest = c.from, again = false, win = false;
      if (c.gate) {
        dest = last;
        if (ok) { win = true; room.winner = c.uid; }
      } else if (ok) {
        dest = c.to;
        if (c.hard) dest = Math.min(c.to + SH.SQUARES[room.board[c.to]].n, last - 1);
        again = !!room.die && room.die.v === 6;
      }
      room.pos[c.uid] = dest;
      room.res = res;
      room.mv = { uid: c.uid, from: c.from, to: c.to, dest, ok, again, win, hard: c.hard, gate: c.gate };
      room.phase = 'reveal';
      room.nextAt = t + o.campRevealMs;
    }

    /* Orden final: primero quien llegó a la Ciudad, luego por casilla, aciertos y asiento. */
    function order(room) {
      const seat = (uid) => room.roster.indexOf(uid);
      return room.roster.slice().sort((a, b) =>
        (b === room.winner) - (a === room.winner)
        || room.pos[b] - room.pos[a]
        || (room.hits[b] || 0) - (room.hits[a] || 0)
        || seat(a) - seat(b));
    }

    function finish(room) {
      room.phase = 'final';
      room.endsAt = 0;
      room.nextAt = 0;
    }

    function endTurn(room, t) {
      if (room.winner || room.ended) { finish(room); return; }
      const again = (room.phase === 'event' && !!room.ev && room.ev.again) || (room.phase === 'reveal' && !!room.mv && room.mv.again);
      nextTurn(room, t, { again });
    }

    /* ----- relojes y mensajes (los llama server.js) ----- */

    /* Un paso del reloj de la sala. Devuelve true si algo cambió y hay que avisar a los jugadores. */
    function step(room, t) {
      const act = room.players.get(room.turn);
      switch (room.phase) {
        case 'roll':
          if (!act || act.left) { nextTurn(room, t); return true; }
          if (!act.ws && t - act.offSince > o.offTurnMs) { nextTurn(room, t, { note: { uid: room.turn, why: 'off' } }); return true; }
          if (t >= room.endsAt) {
            room.afk[room.turn] = (room.afk[room.turn] || 0) + 1; // el servidor tira por quien no lo hizo
            doRoll(room, t);
            return true;
          }
          return false;
        case 'move':
          if (t >= room.nextAt) { land(room, t); return true; }
          return false;
        case 'event':
        case 'reveal':
          if (t >= room.nextAt) { endTurn(room, t); return true; }
          return false;
        case 'question':
          if (questionDone(room, t)) { reveal(room, t); return true; }
          return false;
        default:
          return false;
      }
    }

    /* El jugador del turno toca «Tirar el dado». */
    function roll(room, p, n, t) {
      if (room.phase !== 'roll' || p.uid !== room.turn || n !== room.turnN) return false;
      room.afk[p.uid] = 0;
      doRoll(room, t);
      return true;
    }
    /* Quien tiró (o el anfitrión) salta la espera del resultado o del lugar especial. */
    function skipWait(room, p, isHost, m, t) {
      if (!isHost && p.uid !== room.turn) return false;
      if (room.phase === 'reveal' && m.q === room.q) { endTurn(room, t); return true; }
      if (room.phase === 'event' && m.n === room.turnN) { endTurn(room, t); return true; }
      return false;
    }
    /* El anfitrión da por terminada la partida: se ordena por casilla. */
    function end(room) {
      if (!['roll', 'move', 'event', 'question', 'reveal'].includes(room.phase)) return false;
      if (room.phase === 'question' && room.camp && !room.camp.gate) room.pos[room.camp.uid] = room.camp.from; // pregunta sin resolver
      room.ended = true;
      finish(room);
      return true;
    }
    /* Una respuesta nueva a la pregunta en curso. */
    function onAnswer(room, p, t) {
      room.afk[p.uid] = 0;
      if (p.uid === room.turn && !room.actAt) room.actAt = t;
    }

    /* Lo que se agrega a la foto de la sala que ven los jugadores. */
    function state(room, s, t) {
      s.mode = 'camino';
      s.roster = room.roster;
      s.board = room.board;
      s.pos = room.pos;
      s.hits = room.hits;
      s.turn = room.turn;
      s.turnN = room.turnN;
      s.q = room.q;
      switch (room.phase) {
        case 'roll':
          s.leftMs = Math.max(0, room.endsAt - t);
          s.totalMs = o.rollMs;
          s.skipped = room.skipped;
          break;
        case 'move':
          s.die = room.die;
          s.nextMs = Math.max(0, room.nextAt - t);
          break;
        case 'event':
          s.die = room.die;
          s.ev = room.ev;
          s.nextMs = Math.max(0, room.nextAt - t);
          break;
        case 'question': {
          const Qd = room.Qs[room.q];
          s.die = room.die;
          s.camp = room.camp;
          s.Q = { cat: Qd.cat, text: Qd.text, opts: Qd.opts }; // la respuesta correcta NO viaja hasta el resultado
          s.totalMs = room.totalMs;
          s.leftMs = Math.max(0, room.endsAt - t);
          s.answered = room.roster.filter((uid) => { const p = room.players.get(uid); return p && p.cur; });
          break;
        }
        case 'reveal': {
          const Qd = room.Qs[room.q];
          s.die = room.die;
          s.camp = room.camp;
          s.Q = { cat: Qd.cat, text: Qd.text, opts: Qd.opts, correct: Qd.correct, expl: Qd.expl, ref: Qd.ref };
          s.res = room.res;
          s.mv = room.mv;
          s.nextMs = Math.max(0, room.nextAt - t);
          break;
        }
        case 'final':
          s.order = order(room);
          s.winner = room.winner;
          s.ended = room.ended;
          s.verse = SH.hashStr(room.seed) % SH.VERSES_CAMINO.length;
          break;
        default:
      }
      return s;
    }

    /* El tiempo que la sala estuvo congelada (sin nadie conectado) no cuenta. */
    function shift(room, d) { if (room.actAt) room.actAt += d; }

    return { reset, start, step, roll, skipWait, end, onAnswer, state, shift };
  }

  return createCamino;
});
