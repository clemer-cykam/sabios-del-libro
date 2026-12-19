'use strict';
/*
 * Pruebas del Progreso del Peregrino en el servidor: dado, casillas, preguntas, turnos y final.
 * Usan clientes WebSocket reales. El dado sale de una cola (app.dice) y abre el asiento 0 (el
 * anfitrión), así cada prueba sabe exactamente qué debe pasar. Ejecutar con: npm test
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const QUESTIONS = require('../public/questions.js');
const SH = require('../public/shared.js').createShared(QUESTIONS);
const { createCamino } = require('../camino.js');
const { sleep, withApp, connected, lobby, allUntil } = require('../testlib/helpers.js');

/* Relojes acelerados del camino. Una pregunta de «15 s» dura 600 ms. */
const CAMP = {
  questionMs: (secs) => secs * 40, graceMs: 80, settleMs: 30, tickMs: 10,
  rollMs: 700, levelMs: 250, moveMs: () => 40, eventMs: 250, campRevealMs: 300, specGraceMs: 150, offTurnMs: 200,
};

/* Un camino de 24 casillas con todos los lugares en sitios conocidos:
   idx  0 S   1 A   2 E   3 p   4 A   5 g   6 E   7 N   8 r   9 V  10 C  11 i
       12 A  13 h  14 d  15 E  16 m  17 C  18 E  19 A  20 N  21 b  22 V  23 F */
const TB = 'SAEpAgENrVCiAhdEmCEANbVF';
assert.equal(TB.length, 24);

/* Como withApp, pero con dado en cola (app.dice, y 1 si la cola está vacía), el primer turno a un
   asiento fijo (app.ctl.first) y los relojes del camino. */
function campTest(name, fn, extra = {}, opts) {
  const dice = [];
  const ctl = { first: 0 };
  withApp(name, (app) => { app.dice = dice; app.ctl = ctl; return fn(app); },
    { ...CAMP, rollDie: () => (dice.length ? dice.shift() : 1), firstPlayer: () => ctl.first, ...extra }, opts);
}

const live = (cs) => cs.filter((c) => c.open);
const uidOf = (c) => c.state.you;
const statesOf = (c) => c.log.filter((m) => m.t === 'room');

/* Crea la sala, activa el modo camino y empieza. Vuelve cuando todos ven la fase de tirar.
   `board` cambia el camino por uno conocido (null deja el generado); nadie ha tirado todavía. */
async function game(app, n, patch = {}, board = TB) {
  const { cs, code, room } = await lobby(app, n);
  cs[0].send({ t: 'settings', patch: { mode: 'camino', len: 24, lv: 0, secs: 15, ...patch } });
  await cs[0].until((s) => s.settings.mode === 'camino', 'el modo camino');
  cs[0].send({ t: 'start' });
  await allUntil(cs, (s) => s.phase === 'roll', 'la primera tirada');
  if (board) room.board = board;
  return { cs, code, room };
}

/* Espera a que todos los conectados vean la fase de tirar y devuelve el cliente al que le toca. */
async function toRoll(cs) {
  await allUntil(live(cs), (s) => s.phase === 'roll', 'la fase de tirar');
  const a = live(cs).find((c) => c.state.you === c.state.turn);
  assert.ok(a, 'hay alguien conectado a quien le toca tirar');
  return a;
}

/* Pone al jugador del turno en la casilla `at` (null = donde esté), mete el dado en la cola y tira.
   Vuelve en cuanto el dado ya rodó (movimiento, pregunta o lugar especial). */
async function rollFrom(app, cs, room, at, die) {
  const a = await toRoll(cs);
  if (at !== null) room.pos[uidOf(a)] = at;
  app.dice.push(die);
  const n = a.state.turnN;
  a.send({ t: 'roll', n });
  await a.until((s) => s.turnN === n && s.phase !== 'roll', 'que el dado ruede');
  return a;
}

/* Responde la pregunta en curso. `how` = { actor, others, [nombre]: ... } con true (bien), false (mal)
   o null/ausente (no responde). Devuelve el estado de la pregunta. */
async function answerQ(cs, room, how = {}) {
  const L = live(cs);
  const s = await L[0].until((st) => st.phase === 'question', 'la pregunta');
  const correct = room.Qs[s.q].correct;
  for (const c of L) {
    const isActor = c.state.you === s.turn;
    const want = c.name in how ? how[c.name] : (isActor ? how.actor : how.others);
    if (want === null || want === undefined) continue;
    c.send({ t: 'answer', q: s.q, c: want ? correct : (correct + 1) % 4 });
  }
  return s;
}

/* Un turno entero que acaba en una pregunta: tira, responden y, con `fast`, quien tiró salta la espera. */
async function questionTurn(app, cs, room, { at = null, die = 1, actor = false, others = true, fast = true } = {}) {
  await rollFrom(app, cs, room, at, die);
  await answerQ(cs, room, { actor, others });
  const [r] = await allUntil(live(cs), (s) => s.phase === 'reveal', 'el resultado');
  if (fast) live(cs).find((c) => c.state.you === r.turn).send({ t: 'next', q: r.q });
  return r;
}

/* ------------------------------------------------------------------------------------ */

campTest('ajustes del camino: solo el anfitrión, valores válidos y no se cambian en partida', async (app) => {
  const { cs } = await lobby(app, 2);
  const [A, B] = cs;
  assert.equal(A.state.settings.mode, 'quiz', 'por defecto es la trivia clásica');
  assert.equal(A.state.settings.len, 36);
  B.send({ t: 'settings', patch: { mode: 'camino' } });
  await sleep(50);
  assert.equal(A.state.settings.mode, 'quiz', 'un invitado no cambia el modo');
  A.send({ t: 'settings', patch: { mode: 'camino', len: 48, lv: 0 } });
  await allUntil(cs, (s) => s.settings.mode === 'camino' && s.settings.len === 48, 'modo y largo');
  A.send({ t: 'settings', patch: { mode: 'rayuela', len: 50 } });
  A.send({ t: 'settings', patch: { secs: 15 } });
  await allUntil(cs, (s) => s.settings.secs === 15, 'los segundos');
  assert.equal(A.state.settings.mode, 'camino', 'un modo inventado se ignora');
  assert.equal(A.state.settings.len, 48, 'un largo inventado se ignora');
  A.send({ t: 'start' });
  await allUntil(cs, (s) => s.phase === 'roll', 'la partida');
  assert.equal(A.state.board.length, 48);
  A.send({ t: 'settings', patch: { mode: 'quiz', len: 24 } });
  await sleep(50);
  assert.equal(A.state.settings.mode, 'camino', 'en partida los ajustes no cambian');
  assert.equal(A.state.settings.len, 48);
});

campTest('empezar: foto inicial con el camino, las fichas en la salida y el turno del primero', async (app) => {
  const { cs, room } = await game(app, 3, { len: 36, cats: ['at', 'vs'] }, null);
  const [A, B, C] = cs;
  const s = A.state;
  assert.equal(s.mode, 'camino');
  assert.equal(s.phase, 'roll');
  assert.equal(s.board.length, 36);
  assert.equal(s.board[0], 'S');
  assert.equal(s.board[35], 'F');
  assert.match(s.board, /^[SFAEVNCpgixhlrdmub]+$/);
  assert.doesNotMatch(s.board, /[ENC]/, 'solo hay casillas de los temas elegidos');
  assert.deepEqual(s.roster, [uidOf(A), uidOf(B), uidOf(C)]);
  assert.deepEqual(s.pos, { [uidOf(A)]: 0, [uidOf(B)]: 0, [uidOf(C)]: 0 });
  assert.deepEqual(s.hits, { [uidOf(A)]: 0, [uidOf(B)]: 0, [uidOf(C)]: 0 });
  assert.equal(s.turn, uidOf(A), 'abre el asiento que toca (aquí, el primero)');
  assert.equal(s.turnN, 1);
  assert.ok(s.leftMs > 300 && s.leftMs <= 700, `tiempo para tirar: ${s.leftMs}`);
  assert.equal(s.totalMs, 700, 'el tiempo total para tirar viaja para pintar la barra');
  assert.deepEqual(s.skipped, []);
  for (const k of ['Q', 'camp', 'die', 'ev', 'mv', 'res', 'totals', 'total']) assert.equal(s[k], undefined, `no hay «${k}» antes de tirar`);
  assert.equal(room.board, s.board);
  for (const c of cs) assert.equal(c.state.board, s.board, 'todos ven el mismo camino');
});

campTest('el primer turno sale del asiento que toque y es el de quien está en la lista', async (app) => {
  app.ctl.first = 2;
  const { cs } = await game(app, 3);
  assert.equal(cs[0].state.turn, uidOf(cs[2]));
});

campTest('una partida de un solo jugador también funciona', async (app) => {
  const { cs, room } = await game(app, 1);
  const [A] = cs;
  assert.equal(A.state.turn, uidOf(A));
  await rollFrom(app, cs, room, null, 1);
  await answerQ(cs, room, { actor: true });
  await A.until((s) => s.phase === 'reveal', 'el resultado');
  assert.equal(A.state.mv.ok, true);
  await A.until((s) => s.phase === 'roll' && s.turnN === 2, 'su siguiente turno');
  assert.equal(A.state.turn, uidOf(A));
});

campTest('solo tira quien tiene el turno y el dado lo decide el servidor', async (app) => {
  const { cs, room } = await game(app, 3);
  const [A, B, C] = cs;
  app.dice.push(4);
  B.send({ t: 'roll', n: A.state.turnN });     // no es su turno
  C.send({ t: 'roll', n: 99 });
  A.send({ t: 'roll', n: A.state.turnN + 1 }); // número de turno equivocado
  A.send({ t: 'roll', n: 'uno' });
  A.send({ t: 'roll' });
  await sleep(100);
  assert.equal(A.state.phase, 'roll');
  assert.equal(app.dice.length, 1, 'el dado no se tiró');
  assert.equal(room.turnN, 1);
  A.send({ t: 'roll', n: A.state.turnN, v: 6, die: { v: 6, to: 20 }, to: 20 }); // intenta escoger el número
  const s = await A.until((st) => st.phase !== 'roll', 'que ruede el dado');
  assert.equal(s.phase, 'move');
  assert.deepEqual(s.die, { v: 4, from: 0, to: 4 }, 'el número lo pone el servidor');
  assert.ok(s.nextMs > 0 && s.nextMs <= 40);
  // con el dado ya tirado, otra tirada no hace nada
  app.dice.push(5);
  A.send({ t: 'roll', n: A.state.turnN });
  await sleep(100);
  assert.equal(app.dice.length, 1);
});

test('el dado de verdad: solo 1 a 6, salen los seis números y un valor raro se corrige', () => {
  const o = { rollMs: 1, moveMs: () => 1, eventMs: 1, campRevealMs: 1, specGraceMs: 1, offTurnMs: 1, graceMs: 1, settleMs: 1, questionMs: (s) => s };
  const room = { phase: 'roll', turn: 'a', turnN: 1, pos: { a: 0 }, board: TB, afk: {} };
  const me = { uid: 'a' };
  const real = createCamino(o, SH);
  const count = [0, 0, 0, 0, 0, 0, 0];
  for (let i = 0; i < 1200; i++) {
    room.phase = 'roll'; room.pos.a = 0;
    assert.equal(real.roll(room, me, 1, 0), true);
    const v = room.die.v;
    assert.ok(Number.isInteger(v) && v >= 1 && v <= 6, `salió ${v}`);
    assert.equal(room.die.to, v);
    count[v]++;
  }
  for (let v = 1; v <= 6; v++) assert.ok(count[v] > 120 && count[v] < 290, `el ${v} salió ${count[v]} de 1200 veces`);
  for (const [given, expect] of [[0, 1], [7, 6], [-3, 1], [2.9, 2], [NaN, 1], ['4', 4], [undefined, 1], [6, 6]]) {
    const fake = createCamino({ ...o, rollDie: () => given }, SH);
    room.phase = 'roll'; room.pos.a = 0;
    fake.roll(room, me, 1, 0);
    assert.equal(room.die.v, expect, `un ${String(given)} del dado se toma como ${expect}`);
  }
  // cerca de la puerta no pasa de la última casilla
  room.phase = 'roll'; room.pos.a = 22;
  createCamino({ ...o, rollDie: () => 6 }, SH).roll(room, me, 1, 0);
  assert.deepEqual(room.die, { v: 6, from: 22, to: 23 });
});

campTest('pregunta de casilla: la respuesta correcta no viaja, acertar te deja en la casilla y los demás suman aciertos', async (app) => {
  const { cs, room } = await game(app, 3);
  const [A, B, C] = cs;
  await rollFrom(app, cs, room, null, 2); // casilla 2 = pregunta de «Vida de Jesús»
  const s = await A.until((st) => st.phase === 'question', 'la pregunta');
  assert.deepEqual(s.camp, { uid: uidOf(A), from: 0, to: 2, cat: 'ev', hard: false, gate: false });
  assert.equal(s.Q.cat, 'ev');
  assert.equal(s.Q.opts.length, 4);
  assert.equal(s.Q.correct, undefined);
  assert.equal(s.Q.expl, undefined);
  assert.deepEqual(s.answered, []);
  assert.equal(s.totalMs, 600);
  assert.equal(s.pos[uidOf(A)], 2, 'la ficha ya está en la casilla de la pregunta');
  const correct = room.Qs[s.q].correct;

  B.send({ t: 'answer', q: s.q, c: (correct + 2) % 4 }); // B falla
  C.send({ t: 'answer', q: s.q, c: correct });           // C acierta (no es su turno)
  await allUntil(cs, (st) => st.phase === 'question' && st.answered.length === 2, 'dos respuestas');
  for (const c of cs) {
    for (const m of statesOf(c)) {
      if (m.phase !== 'question') continue;
      const txt = JSON.stringify(m);
      assert.equal(txt.includes('"correct"'), false, 'la respuesta correcta nunca sale antes del resultado');
      assert.equal(txt.includes('"expl"'), false);
    }
  }
  assert.equal(B.state.mine, (correct + 2) % 4, 'cada quien ve la opción que marcó');
  assert.equal(A.state.mine, null);
  const t0 = Date.now();
  A.send({ t: 'answer', q: s.q, c: correct });
  const r = await A.until((st) => st.phase === 'reveal', 'el resultado');
  assert.ok(Date.now() - t0 < 450, 'si ya respondieron todos no se espera a que acabe el tiempo');
  assert.equal(r.Q.correct, correct);
  assert.ok(r.Q.expl.length > 5);
  assert.deepEqual(r.mv, { uid: uidOf(A), from: 0, to: 2, dest: 2, ok: true, again: false, win: false, hard: false, gate: false });
  assert.equal(r.pos[uidOf(A)], 2);
  assert.equal(r.pos[uidOf(B)], 0);
  assert.equal(r.pos[uidOf(C)], 0, 'solo se mueve quien tiró');
  assert.deepEqual(r.hits, { [uidOf(A)]: 1, [uidOf(B)]: 0, [uidOf(C)]: 1 }, 'los demás también suman sus aciertos');
  assert.equal(r.res[uidOf(A)].ok, true);
  assert.equal(r.res[uidOf(B)].ok, false);
  assert.equal(r.res[uidOf(B)].c, (correct + 2) % 4);
  assert.equal(r.res[uidOf(C)].ok, true);
  assert.equal(r.camp.uid, uidOf(A));
  // pasa el turno al siguiente asiento
  const n = await B.until((st) => st.phase === 'roll', 'el turno de B');
  assert.equal(n.turn, uidOf(B));
  assert.equal(n.turnN, 2);
  assert.equal(n.Q, undefined);
  assert.equal(n.mv, undefined);
  assert.equal(n.pos[uidOf(A)], 2, 'la ficha se queda donde acertó');
});

campTest('si quien tiró ya respondió, a los demás les queda un plazo corto y no toda la pregunta', async (app) => {
  const { cs, room } = await game(app, 3, { secs: 30 }); // 1,2 s de pregunta
  const [A] = cs;
  await rollFrom(app, cs, room, null, 1);
  const t0 = Date.now();
  await answerQ(cs, room, { actor: true });
  await A.until((st) => st.phase === 'reveal', 'el resultado');
  const dt = Date.now() - t0;
  assert.ok(dt >= 120 && dt < 600, `tardó ${dt} ms`);
  // y si quien tiró no responde, se espera a que acabe el tiempo aunque los demás ya hayan contestado
  const t1 = Date.now();
  await A.until((st) => st.phase === 'roll', 'el siguiente turno');
  await rollFrom(app, cs, room, null, 1);
  const t2 = Date.now();
  await answerQ(cs, room, { actor: null, others: true });
  await cs[1].until((st) => st.phase === 'reveal', 'el resultado');
  assert.ok(Date.now() - t2 >= 1000, `sin la respuesta de quien tiró no se cierra antes (${Date.now() - t2} ms)`);
  void t1;
});

campTest('fallar o no responder devuelve la ficha a donde estaba; los demás no pueden moverla', async (app) => {
  const { cs, room } = await game(app, 3);
  const [A, B, C] = cs;
  let r = await questionTurn(app, cs, room, { die: 1, actor: false, others: true });
  assert.deepEqual(r.mv, { uid: uidOf(A), from: 0, to: 1, dest: 0, ok: false, again: false, win: false, hard: false, gate: false });
  assert.equal(r.pos[uidOf(A)], 0, 'vuelve a la casilla de donde tiró');
  assert.deepEqual(r.hits, { [uidOf(A)]: 0, [uidOf(B)]: 1, [uidOf(C)]: 1 });
  // B no responde (ni nadie): se acaba el tiempo y cuenta como fallo
  await B.until((s) => s.phase === 'roll' && s.turn === uidOf(B), 'el turno de B');
  const t0 = Date.now();
  await rollFrom(app, cs, room, null, 1);
  r = await B.until((s) => s.phase === 'reveal', 'el resultado');
  assert.ok(Date.now() - t0 >= 600, 'sin respuestas se espera todo el tiempo de la pregunta');
  assert.equal(r.res[uidOf(B)].c, -1);
  assert.equal(r.mv.ok, false);
  assert.equal(r.pos[uidOf(B)], 0);
  await C.until((s) => s.phase === 'roll' && s.turn === uidOf(C), 'el turno de C');
});

campTest('un 6 con respuesta correcta da otra tirada; un 6 con fallo, no', async (app) => {
  const { cs, room } = await game(app, 2);
  const [A, B] = cs;
  let r = await questionTurn(app, cs, room, { die: 6, actor: true, others: null, fast: false }); // casilla 6
  assert.equal(r.mv.ok, true);
  assert.equal(r.mv.again, true);
  let n = await A.until((s) => s.phase === 'roll' && s.turnN === 2, 'otra tirada');
  assert.equal(n.turn, uidOf(A), 'sigue el mismo jugador');
  assert.equal(n.pos[uidOf(A)], 6);
  // otro 6, pero falla: se queda donde estaba y se acaba el turno
  r = await questionTurn(app, cs, room, { die: 6, actor: false, others: null, fast: false });
  assert.equal(r.mv.ok, false);
  assert.equal(r.mv.again, false);
  assert.equal(r.pos[uidOf(A)], 6);
  n = await B.until((s) => s.phase === 'roll' && s.turnN === 3, 'el turno de B');
  assert.equal(n.turn, uidOf(B));
});

campTest('los lugares del camino: avanzar, retroceder, tirar otra vez, perder turno y el tope antes de la puerta', async (app) => {
  const { cs, room } = await game(app, 1);
  const [A] = cs;
  const me = uidOf(A);
  const cases = [
    // [casilla de salida, dado, lugar, casilla del lugar, destino, otra tirada, turnos perdidos]
    [1, 2, 'p', 3, 3, false, 1],
    [2, 3, 'g', 5, 8, false, 0],    // 8 es la Feria, pero los efectos no se encadenan
    [6, 2, 'r', 8, 5, false, 0],    // 5 es la Puerta Estrecha: tampoco se encadena
    [8, 3, 'i', 11, 11, true, 0],
    [12, 2, 'd', 14, 14, false, 1],
    [14, 2, 'm', 16, 16, true, 0],
    [19, 2, 'b', 21, 22, false, 0], // 21 + 2 = 23 sería la puerta: se detiene un paso antes
  ];
  for (const [from, die, code, land, dest, again, skip] of cases) {
    await A.until((s) => s.phase === 'roll', 'turno de tirar');
    const n = A.state.turnN;
    await rollFrom(app, cs, room, from, die);
    const e = await A.until((s) => s.turnN === n && s.phase === 'event', `el lugar «${code}»`);
    assert.deepEqual(e.ev, { code, from: land, dest, again, skip }, `lugar ${code}`);
    assert.deepEqual(e.die, { v: die, from, to: land });
    assert.equal(e.pos[me], dest, 'la ficha ya muestra el destino');
    assert.ok(e.nextMs > 0 && e.nextMs <= 250);
    assert.equal(e.Q, undefined, 'los lugares especiales no hacen pregunta');
    const next = await A.until((s) => s.phase === 'roll' && s.turnN === n + 1, 'el siguiente turno');
    assert.equal(next.pos[me], dest, 'la ficha se queda en el destino');
    assert.equal(next.ev, undefined);
    assert.equal(next.turn, me);
    if (skip) assert.deepEqual(next.skipped, [{ uid: me, why: 'skip' }], 'se avisa del turno perdido');
    else assert.deepEqual(next.skipped, []);
  }
  assert.equal(A.state.hits[me], 0, 'ninguno de estos lugares cuenta aciertos');
});

campTest('perder un turno: los demás juegan dos veces seguidas y se avisa a quien lo pierde', async (app) => {
  const { cs, room } = await game(app, 3);
  const [A, B, C] = cs;
  await rollFrom(app, cs, room, 1, 2); // A cae en el Pantano (casilla 3)
  const e = await A.until((s) => s.phase === 'event', 'el pantano');
  assert.equal(e.ev.skip, 1);
  let n = await B.until((s) => s.phase === 'roll' && s.turnN === 2, 'el turno de B');
  assert.equal(n.turn, uidOf(B));
  await questionTurn(app, cs, room, { die: 1 });
  await C.until((s) => s.phase === 'roll' && s.turn === uidOf(C), 'el turno de C');
  await questionTurn(app, cs, room, { die: 1 });
  // ahora tocaba A, pero pierde el turno: sigue B, con aviso
  n = await B.until((s) => s.phase === 'roll' && s.turnN === 4, 'el turno de B otra vez');
  assert.equal(n.turn, uidOf(B));
  assert.deepEqual(n.skipped, [{ uid: uidOf(A), why: 'skip' }]);
  await questionTurn(app, cs, room, { die: 1 });
  await C.until((s) => s.phase === 'roll' && s.turnN === 5, 'el turno de C');
  assert.equal(C.state.turn, uidOf(C));
  await questionTurn(app, cs, room, { die: 1 });
  n = await A.until((s) => s.phase === 'roll' && s.turnN === 6, 'por fin A');
  assert.equal(n.turn, uidOf(A), 'solo pierde un turno');
  assert.deepEqual(n.skipped, []);
});

campTest('lugares con «tira otra vez»: sigue el mismo jugador', async (app) => {
  const { cs, room } = await game(app, 2);
  const [A, B] = cs;
  await rollFrom(app, cs, room, 8, 3); // casilla 11: Casa del Intérprete
  const e = await A.until((s) => s.phase === 'event', 'la Casa del Intérprete');
  assert.equal(e.ev.again, true);
  const n = await A.until((s) => s.phase === 'roll' && s.turnN === 2, 'otra tirada');
  assert.equal(n.turn, uidOf(A));
  await B.until((s) => s.phase === 'roll' && s.turnN === 2, 'B también lo ve');
  assert.equal(B.state.turn, uidOf(A));
});

campTest('lugares difíciles: pregunta de las más difíciles y, si aciertas, avanzas 2 más', async (app) => {
  const { cs, room } = await game(app, 2);
  const [A, B] = cs;
  await rollFrom(app, cs, room, 10, 3); // casilla 13: Colina de la Dificultad
  const s = await A.until((st) => st.phase === 'question', 'la pregunta difícil');
  assert.deepEqual(s.camp, { uid: uidOf(A), from: 10, to: 13, cat: null, hard: true, gate: false });
  const hardIds = SH.poolBoard(room.settings, null).map((q) => q.id);
  assert.ok(hardIds.length >= 6);
  assert.ok(hardIds.includes(room.qs[s.q]), 'viene del grupo de preguntas difíciles');
  assert.ok(hardIds.every((id) => QUESTIONS.find((q) => q.id === id).d === 3));
  await answerQ(cs, room, { actor: true, others: true });
  let r = await A.until((st) => st.phase === 'reveal', 'el resultado');
  assert.equal(r.mv.ok, true);
  assert.equal(r.mv.dest, 15, 'acierto: 13 + 2');
  assert.equal(r.pos[uidOf(A)], 15);
  // y si falla, vuelve
  await B.until((st) => st.phase === 'roll' && st.turn === uidOf(B), 'el turno de B');
  await rollFrom(app, cs, room, 10, 3);
  await answerQ(cs, room, { actor: false, others: true });
  r = await B.until((st) => st.phase === 'reveal', 'el resultado');
  assert.equal(r.mv.ok, false);
  assert.equal(r.mv.dest, 10);
  assert.equal(r.pos[uidOf(B)], 10);
});

campTest('la puerta final: se entra solo acertando; quien falla lo vuelve a intentar sin tirar', async (app) => {
  const { cs, room } = await game(app, 2);
  const [A, B] = cs;
  // A llega a la puerta con un dado de sobra (20 + 6 se queda en la casilla 23)
  await rollFrom(app, cs, room, 20, 6);
  let s = await A.until((st) => st.phase === 'question', 'la pregunta de la puerta');
  assert.deepEqual(s.camp, { uid: uidOf(A), from: 20, to: 23, cat: null, hard: false, gate: true });
  assert.ok(SH.poolBoard(room.settings, null).map((q) => q.id).includes(room.qs[s.q]));
  await answerQ(cs, room, { actor: false, others: true }); // A falla; B acierta (no vale)
  let r = await A.until((st) => st.phase === 'reveal', 'el resultado');
  assert.equal(r.mv.win, false);
  assert.equal(r.mv.dest, 23, 'ante la puerta se queda');
  assert.equal(r.winner, undefined);
  assert.equal(r.pos[uidOf(A)], 23);
  assert.equal(r.hits[uidOf(B)], 1, 'B suma el acierto, pero B no ha llegado');
  // juega B un turno normal
  await B.until((st) => st.phase === 'roll' && st.turn === uidOf(B), 'el turno de B');
  await questionTurn(app, cs, room, { die: 1 });
  // vuelve A: directamente la pregunta de la puerta, sin dado
  s = await A.until((st) => st.phase === 'question' && st.camp.gate && st.turn === uidOf(A), 'la puerta otra vez');
  assert.equal(s.turnN, 3);
  assert.equal(s.camp.from, 23);
  assert.ok(!s.die, 'no se tira el dado');
  assert.equal(app.dice.length, 0);
  // acierta: gana
  await answerQ(cs, room, { actor: true, others: false });
  r = await A.until((st) => st.phase === 'reveal', 'el resultado final');
  assert.equal(r.mv.win, true);
  assert.equal(r.mv.ok, true);
  const f = await A.until((st) => st.phase === 'final', 'el final');
  assert.equal(f.winner, uidOf(A));
  assert.equal(f.ended, false);
  assert.deepEqual(f.order, [uidOf(A), uidOf(B)]);
  assert.ok(f.verse >= 0 && f.verse < SH.VERSES_CAMINO.length);
  assert.equal(f.pos[uidOf(A)], 23);
  assert.equal(f.Q, undefined);
  assert.equal(f.leftMs, undefined);
});

campTest('quien acierta la pregunta de la puerta sin ser su turno no gana', async (app) => {
  const { cs, room } = await game(app, 3);
  const [A, B, C] = cs;
  await rollFrom(app, cs, room, 22, 1);
  await answerQ(cs, room, { actor: false, others: true });
  const r = await A.until((st) => st.phase === 'reveal', 'el resultado');
  assert.equal(r.mv.ok, false);
  assert.equal(r.winner, undefined);
  assert.equal(r.hits[uidOf(B)] + r.hits[uidOf(C)], 2);
  const n = await B.until((st) => st.phase === 'roll', 'sigue el juego');
  assert.equal(n.turn, uidOf(B));
});

campTest('si nadie tira, el servidor tira por quien no lo hace; tras dos seguidas se le salta el turno hasta que vuelva a jugar', async (app) => {
  const { cs, room } = await game(app, 2, {}, TB);
  const [A, B] = cs;
  const [ua, ub] = [uidOf(A), uidOf(B)];
  const t0 = Date.now();
  app.dice.push(1);
  await A.until((s) => s.phase === 'question' && s.turnN === 1, 'tirada automática');
  assert.ok(Date.now() - t0 >= 650, 'espera el tiempo de tirar');
  assert.equal(A.state.die.v, 1);
  assert.equal(room.afk[ua], 1);
  // B responde para que la pregunta no sea eterna; A no responde
  await answerQ(cs, room, { Beto: true });
  await A.until((s) => s.phase === 'roll' && s.turn === ub, 'el turno de B');
  await rollFrom(app, cs, room, 0, 1);
  await answerQ(cs, room, { actor: true });
  // A: segunda tirada automática
  await B.until((s) => s.phase === 'roll' && s.turn === ua, 'el turno de A');
  app.dice.push(1);
  await A.until((s) => s.phase === 'question' && s.turnN === 3, 'segunda tirada automática');
  assert.equal(room.afk[ua], 2);
  await answerQ(cs, room, { Beto: true });
  // ahora le toca a B y, después, A se salta por ausente
  await B.until((s) => s.phase === 'roll' && s.turn === ub, 'el turno de B');
  await rollFrom(app, cs, room, 0, 1);
  await answerQ(cs, room, { actor: true });
  const n = await B.until((s) => s.phase === 'roll' && s.turnN === 5, 'B otra vez');
  assert.equal(n.turn, ub, 'A se salta');
  assert.deepEqual(n.skipped, [{ uid: ua, why: 'afk' }]);
  // A responde una pregunta (de B) y vuelve a estar en juego
  await rollFrom(app, cs, room, 0, 1);
  await answerQ(cs, room, { actor: true, Ana: true });
  await A.until((s) => s.phase === 'roll' && s.turnN === 6, 'A vuelve');
  assert.equal(A.state.turn, ua);
  assert.equal(room.afk[ua], 0);
});

campTest('quien pierde la conexión en su turno lo pierde enseguida; al volver sigue jugando', async (app) => {
  const { cs, room } = await game(app, 3);
  const [A, B, C] = cs;
  const [ua, ub, uc] = [uidOf(A), uidOf(B), uidOf(C)];
  const pid = A.pid;
  A.close();
  await B.until((s) => s.phase === 'roll' && s.turn === ub, 'el turno pasa a B');
  assert.deepEqual(B.state.skipped, [{ uid: ua, why: 'off' }]);
  assert.equal(B.state.players[ua].off, true);
  assert.equal(B.state.turnN, 2);
  await questionTurn(app, cs, room, { die: 1 });
  await C.until((s) => s.phase === 'roll' && s.turn === uc, 'el turno de C');
  await questionTurn(app, cs, room, { die: 1 });
  // sigue sin conexión: se le salta
  const n = await B.until((s) => s.phase === 'roll' && s.turnN === 4, 'B otra vez');
  assert.equal(n.turn, ub);
  assert.deepEqual(n.skipped, [{ uid: ua, why: 'off' }]);
  // vuelve A: se reincorpora en la siguiente vuelta
  const A2 = await connected(app, 'Ana', pid);
  assert.equal(A2.state.phase, 'roll');
  assert.equal(A2.state.you, ua);
  assert.equal(A2.state.board, room.board);
  const all = [A2, B, C];
  await questionTurn(app, all, room, { die: 1 });
  const back = await C.until((s) => s.phase === 'roll' && s.turn === uc, 'C');
  assert.equal(back.turnN, 5);
  await questionTurn(app, all, room, { die: 1 });
  const again = await A2.until((s) => s.phase === 'roll' && s.turn === ua, 'A vuelve a jugar');
  assert.deepEqual(again.skipped, []);
});

campTest('si quien tiró se desconecta con la pregunta abierta, no se espera a que acabe el tiempo y su ficha no avanza', async (app) => {
  const { cs, room } = await game(app, 2, { secs: 30 });
  const [A, B] = cs;
  const [ua] = [uidOf(A)];
  await rollFrom(app, cs, room, null, 1);
  await A.until((s) => s.phase === 'question', 'la pregunta');
  A.close();
  await B.until((s) => s.players[ua].off, 'A sin conexión');
  const t0 = Date.now();
  await answerQ([B], room, { others: true });
  const r = await B.until((s) => s.phase === 'reveal', 'el resultado');
  assert.ok(Date.now() - t0 < 500, 'con quien tiró desconectado y los demás listos se cierra pronto');
  assert.equal(r.mv.ok, false);
  assert.equal(r.pos[ua], 0);
  assert.equal(r.res[ua].c, -1);
});

campTest('reconectar en plena pregunta devuelve la pregunta y la opción marcada', async (app) => {
  const { cs, room } = await game(app, 2);
  const [A, B] = cs;
  const ub = uidOf(B);
  await rollFrom(app, cs, room, null, 1);
  const s = await answerQ(cs, room, { Beto: false });
  await A.until((st) => st.phase === 'question' && st.answered.length === 1, 'la respuesta de B');
  await B.until((st) => st.mine !== null && st.mine !== undefined, 'que B vea su propia respuesta');
  const mine = B.state.mine;
  assert.ok(Number.isInteger(mine) && mine >= 0 && mine < 4);
  const pid = B.pid;
  B.close();
  await A.until((st) => st.players[ub].off, 'B sin conexión');
  const B2 = await connected(app, 'Beto', pid);
  assert.equal(B2.state.phase, 'question');
  assert.equal(B2.state.q, s.q);
  assert.equal(B2.state.mine, mine);
  assert.equal(B2.state.Q.text, s.Q.text);
  assert.equal(B2.state.Q.correct, undefined);
  assert.deepEqual(B2.state.camp, s.camp);
});

campTest('el anfitrión puede dar por terminada la partida; el orden va por casilla, aciertos y asiento', async (app) => {
  const { cs, room } = await game(app, 3);
  const [A, B, C] = cs;
  const [ua, ub, uc] = [uidOf(A), uidOf(B), uidOf(C)];
  room.pos[ua] = 5; room.pos[ub] = 9; room.pos[uc] = 5;
  room.hits[uc] = 2;
  B.send({ t: 'end' });
  C.send({ t: 'end' });
  await sleep(60);
  assert.equal(A.state.phase, 'roll', 'solo el anfitrión termina la partida');
  A.send({ t: 'end' });
  const [s] = await allUntil(cs, (st) => st.phase === 'final', 'el final');
  assert.equal(s.ended, true);
  assert.equal(s.winner, null);
  assert.deepEqual(s.order, [ub, uc, ua]);
  assert.ok(s.verse >= 0 && s.verse < SH.VERSES_CAMINO.length);
  assert.equal(s.Q, undefined);
  // ya no se puede tirar ni terminar otra vez
  A.send({ t: 'end' });
  A.send({ t: 'roll', n: s.turnN });
  await sleep(60);
  assert.equal(A.state.phase, 'final');
});

campTest('terminar con una pregunta abierta: la ficha de quien tiró no avanza', async (app) => {
  const { cs, room } = await game(app, 2);
  const [A] = cs;
  await rollFrom(app, cs, room, 4, 2);
  await A.until((s) => s.phase === 'question', 'la pregunta');
  assert.equal(room.pos[uidOf(A)], 6);
  A.send({ t: 'end' });
  const s = await A.until((st) => st.phase === 'final', 'el final');
  assert.equal(s.pos[uidOf(A)], 4);
  assert.equal(s.ended, true);
});

campTest('saltar la espera: solo quien tiró o el anfitrión, y con el número de turno o de pregunta correcto', async (app) => {
  const { cs, room } = await game(app, 3, {}, TB);
  const [A, B, C] = cs;
  await rollFrom(app, cs, room, null, 1); // juega A (el anfitrión)
  await answerQ(cs, room, { actor: true, others: true });
  const r = await A.until((s) => s.phase === 'reveal', 'el resultado');
  const q = r.q;
  C.send({ t: 'next', q });
  B.send({ t: 'next', q: q + 5 });
  await sleep(60);
  assert.equal(A.state.phase, 'reveal', 'quien no tiró ni es el anfitrión no salta, y un número equivocado tampoco');
  A.send({ t: 'next', q });
  await B.until((s) => s.phase === 'roll' && s.turn === uidOf(B), 'sigue B');
  // lugar especial: lo salta el anfitrión aunque no sea su turno
  await rollFrom(app, cs, room, 1, 2); // B cae en el Pantano
  await B.until((s) => s.phase === 'event', 'el pantano');
  const n = B.state.turnN;
  C.send({ t: 'next', n });
  A.send({ t: 'next', n: n + 1 });
  await sleep(40);
  assert.equal(C.state.phase, 'event');
  const t0 = Date.now();
  A.send({ t: 'next', n });
  await C.until((s) => s.phase === 'roll', 'el siguiente turno');
  assert.ok(Date.now() - t0 < 200);
}, { campRevealMs: 1500, eventMs: 1500 });

campTest('saltar la espera de la tirada: la ficha llega ya, solo si lo pide quien tiró o el anfitrión', async (app) => {
  const { cs, room } = await game(app, 3, {}, TB);
  const [A, B, C] = cs;
  const a = await toRoll(cs);
  room.pos[uidOf(a)] = 0;
  app.dice.push(3);
  const n = a.state.turnN;
  a.send({ t: 'roll', n });
  await a.until((s) => s.turnN === n && s.phase === 'move', 'la tirada');
  const other = cs.find((c) => c !== a && c !== A);
  other.send({ t: 'next', n });
  a.send({ t: 'next', n: n + 1 });
  await sleep(40);
  assert.equal(a.state.phase, 'move', 'ni otro jugador ni un turno equivocado saltan la tirada');
  a.send({ t: 'next', n });
  await a.until((s) => s.phase !== 'move', 'que la ficha llegue');
  assert.equal(room.pos[uidOf(a)], 3);
}, { moveMs: () => 3000 });

campTest('quien sale en plena partida deja de jugar y conserva su casilla; si salía quien tenía el turno, pasa', async (app) => {
  const { cs, room } = await game(app, 3);
  const [A, B, C] = cs;
  const [ua, ub, uc] = [uidOf(A), uidOf(B), uidOf(C)];
  room.pos[ua] = 7;
  A.send({ t: 'leave' });
  await B.until((s) => s.phase === 'roll' && s.turn === ub, 'el turno pasa a B');
  assert.equal(B.state.players[ua].left, true);
  assert.equal(B.state.pos[ua], 7);
  assert.equal(B.state.host, ub, 'el anfitrión pasa a otro');
  assert.deepEqual(B.state.roster, [ua, ub, uc]);
  assert.deepEqual(B.state.skipped, []);
  // A nunca vuelve a tener turno y no se le «salta»: ya no está
  for (const who of [B, C, B, C]) {
    await who.until((s) => s.phase === 'roll' && s.turn === uidOf(who), `turno de ${who.name}`);
    assert.deepEqual(who.state.skipped, []);
    await questionTurn(app, [B, C], room, { die: 1 });
  }
  // B llega a la puerta y gana: el orden final cuenta también a quien salió
  await B.until((s) => s.phase === 'roll' && s.turn === ub, 'turno de B');
  await rollFrom(app, [B, C], room, 22, 1);
  await answerQ([B, C], room, { actor: true });
  const f = await B.until((s) => s.phase === 'final', 'el final');
  assert.equal(f.winner, ub);
  assert.deepEqual(f.order, [ub, ua, uc]);
});

campTest('revancha: todos vuelven a la sala con los mismos ajustes y la nueva partida empieza de cero', async (app) => {
  const { cs, code, room } = await game(app, 3, { len: 24, level: 'easy' });
  const [A, B] = cs;
  await rollFrom(app, cs, room, 22, 1); // A llega a la puerta y acierta
  await answerQ(cs, room, { actor: true, others: true });
  await A.until((s) => s.phase === 'final', 'el final');
  B.send({ t: 'rematch' });
  await sleep(60);
  assert.equal(A.state.phase, 'final', 'solo el anfitrión pide la revancha');
  A.send({ t: 'rematch' });
  const [s] = await allUntil(cs, (st) => st.phase === 'lobby', 'la sala de espera');
  assert.equal(s.code, code);
  assert.equal(s.settings.mode, 'camino');
  assert.equal(s.settings.len, 24);
  assert.equal(s.settings.level, 'easy');
  assert.equal(s.order.length, 3);
  for (const k of ['board', 'pos', 'hits', 'turn', 'winner', 'Q', 'mv']) assert.equal(s[k], undefined, `«${k}» se borra`);
  assert.equal(room.mode, '');
  A.send({ t: 'start' });
  await allUntil(cs, (st) => st.phase === 'roll', 'la segunda partida');
  assert.equal(A.state.turnN, 1);
  assert.ok(Object.values(A.state.pos).every((p) => p === 0));
  assert.ok(Object.values(A.state.hits).every((p) => p === 0));
  assert.equal(A.state.winner, undefined);
  // y se puede volver a la trivia clásica
  A.send({ t: 'end' });
  await A.until((st) => st.phase === 'final', 'el final');
  A.send({ t: 'rematch' });
  await allUntil(cs, (st) => st.phase === 'lobby', 'otra vez la sala');
  A.send({ t: 'settings', patch: { mode: 'quiz', rounds: 10 } });
  await A.until((st) => st.settings.mode === 'quiz', 'modo clásico');
  A.send({ t: 'start' });
  await allUntil(cs, (st) => st.phase === 'question', 'trivia clásica');
  assert.equal(A.state.q, 0);
  assert.equal(A.state.total, 10);
  assert.ok(A.state.totals);
  for (const k of ['board', 'pos', 'turn', 'camp']) assert.equal(A.state[k], undefined, `en la trivia clásica no hay «${k}»`);
  assert.equal(room.mode, '');
});

campTest('en la trivia clásica, «tirar» y «terminar» no hacen nada', async (app) => {
  const { cs, room } = await lobby(app, 2);
  const [A, B] = cs;
  A.send({ t: 'roll', n: 0 });
  A.send({ t: 'end' });
  A.send({ t: 'start' });
  await allUntil(cs, (s) => s.phase === 'question', 'la trivia clásica');
  A.send({ t: 'roll', n: 0 });
  A.send({ t: 'end' });
  await sleep(80);
  assert.equal(A.state.phase, 'question');
  assert.equal(room.mode, '');
  assert.equal(B.state.board, undefined);
});

campTest('la sala se congela sin nadie conectado: el tiempo para tirar no corre', async (app) => {
  const { cs, room } = await game(app, 2, {}, TB);
  const [A, B] = cs;
  const pid = A.pid;
  A.close(); B.close();
  await sleep(1000); // más que el tiempo para tirar (700 ms)
  assert.ok(app.rooms.has(room.code), 'la sala sigue ahí');
  const A2 = await connected(app, 'Ana', pid);
  assert.equal(A2.state.phase, 'roll');
  assert.equal(A2.state.turn, A2.state.you);
  assert.ok(A2.state.leftMs > 400, `queda tiempo: ${A2.state.leftMs}`);
  await sleep(100);
  assert.equal(A2.state.phase, 'roll', 'no se tiró por ella mientras la sala estaba congelada');
  assert.equal(app.dice.length, 0);
});

/* ----- partida entera con jugadores que aciertan y fallan al azar, comprobando cada foto ----- */
campTest('simulación de una partida de 4: cada foto cumple las reglas y alguien llega a la Ciudad Celestial', async (app) => {
  const { cs, room } = await game(app, 4, { len: 24, secs: 15 }, null);
  const [A] = cs;
  const last = room.board.length - 1;
  const rnd = SH.rng('simulacion');
  const seen = [];
  A.subs.add((m) => { if (m && m.t === 'room') seen.push(m); });
  // todos juegan solos: quien tiene el turno tira y todos responden al azar (60 % de aciertos)
  const act = (c) => (m) => {
    if (!m || m.t !== 'room') return;
    if (m.phase === 'roll' && m.turn === m.you) c.send({ t: 'roll', n: m.turnN });
    if (m.phase === 'question' && m.mine === null) {
      const correct = room.Qs[m.q].correct;
      c.send({ t: 'answer', q: m.q, c: rnd() < 0.6 ? correct : (correct + 1 + Math.floor(rnd() * 3)) % 4 });
    }
  };
  for (const c of cs) { c.subs.add(act(c)); act(c)(c.state); }
  const f = await A.until((s) => s.phase === 'final', 'el final de la partida', 60000);

  const next = { roll: ['move', 'roll', 'question'], move: ['event', 'question'], event: ['roll', 'question'],
    question: ['reveal'], reveal: ['roll', 'question', 'final'] };
  const hitsSeen = {};
  let prev = null;
  for (const m of seen) {
    for (const uid of m.roster) {
      assert.ok(m.pos[uid] >= 0 && m.pos[uid] <= last, 'la ficha siempre está en el camino');
      assert.ok(m.hits[uid] >= (hitsSeen[uid] || 0), 'los aciertos nunca bajan');
      hitsSeen[uid] = m.hits[uid];
    }
    assert.ok(m.roster.includes(m.turn));
    if (m.phase === 'question') assert.equal(JSON.stringify(m).includes('"correct"'), false);
    if (m.die) assert.ok(m.die.v >= 1 && m.die.v <= 6 && m.die.to - m.die.from <= m.die.v && m.die.to <= last);
    if (m.leftMs !== undefined) assert.ok(m.leftMs >= 0);
    if (m.nextMs !== undefined) assert.ok(m.nextMs >= 0);
    const key = `${m.turnN}:${m.phase}`;
    if (prev && prev.key !== key) assert.ok(next[prev.phase].includes(m.phase), `transición no permitida: ${prev.phase} → ${m.phase}`);
    prev = { key, phase: m.phase };
  }
  assert.equal(prev.phase, 'final');
  assert.equal(f.ended, false);
  assert.ok(f.winner && f.roster.includes(f.winner));
  assert.equal(f.pos[f.winner], last);
  assert.equal(f.order[0], f.winner);
  assert.equal(f.order.length, 4);
  assert.ok(f.hits[f.winner] >= 1, 'quien gana acertó la pregunta de la puerta');
  assert.ok(seen.length > 30, `la partida duró ${seen.length} fotos`);
}, { rollDie: null, moveMs: () => 5, eventMs: 40, campRevealMs: 40, settleMs: 15, specGraceMs: 60, rollMs: 2000 }, { timeout: 90000 });

/* ---------- por niveles ---------- */

campTest('ajustes: la partida por niveles (3 o 5) se elige antes de empezar y un valor inventado se ignora', async (app) => {
  const { cs } = await lobby(app, 2);
  const [A] = cs;
  assert.equal(A.state.settings.lv, 5, 'por defecto, 5 niveles');
  A.send({ t: 'settings', patch: { mode: 'camino', lv: 3 } });
  await allUntil(cs, (s) => s.settings.lv === 3, 'jornada corta');
  A.send({ t: 'settings', patch: { lv: 4 } });
  A.send({ t: 'settings', patch: { secs: 15 } });
  await allUntil(cs, (s) => s.settings.secs === 15, 'los segundos');
  assert.equal(A.state.settings.lv, 3, 'un número de niveles inventado se ignora');
});

campTest('por niveles: cruzar la puerta del nivel da 3 estrellas, hay pausa y empieza el nivel siguiente', async (app) => {
  const { cs, room } = await game(app, 2, { lv: 3 }, null);
  const [A, B] = cs;
  let s = A.state;
  assert.equal(s.lv.n, 1);
  assert.equal(s.lv.total, 3);
  assert.equal(s.board.length, 35);
  assert.equal(s.board[0], 'S');
  assert.equal(s.board[34], 'G', 'la puerta del nivel 1 es la cruz');
  await rollFrom(app, cs, room, 33, 1); // llega a la puerta (casilla 34)
  s = await A.until((st) => st.phase === 'question', 'la pregunta de la puerta');
  assert.equal(s.camp.gate, true);
  await answerQ(cs, room, { actor: true, others: false });
  const r = await A.until((st) => st.phase === 'reveal', 'el resultado');
  assert.equal(r.mv.lvUp, true);
  assert.equal(r.mv.win, false, 'todavía no es la Ciudad Celestial');
  assert.equal(r.stars[uidOf(A)], 4, '3 de la puerta + 1 del acierto');
  const up = await A.until((st) => st.phase === 'level', 'la pausa entre niveles');
  assert.deepEqual(up.up, { from: 1, to: 2, uid: uidOf(A) });
  assert.ok(up.nextMs > 0);
  const n2 = await A.until((st) => st.phase === 'roll' && st.lv.n === 2, 'el nivel 2');
  assert.equal(n2.board[0], 'U', 'el nivel 2 de la jornada corta es el tercer tema (el valle)');
  assert.deepEqual(n2.pos, { [uidOf(A)]: 0, [uidOf(B)]: 0 });
  assert.equal(n2.wins[uidOf(A)], 1);
});
