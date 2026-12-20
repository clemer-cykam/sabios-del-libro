'use strict';
/* Reglas de la Memoria bíblica: baraja, turnos, parejas, rachas, tiempo y final. Sin red ni navegador. */
const test = require('node:test');
const assert = require('node:assert/strict');
const SH = require('../public/shared.js').createShared(require('../public/questions.js'));
const { createMemoria } = require('../memoria.js');

const OPT = { questionMs: (s) => s * 1000, offTurnMs: 5000, firstPlayer: () => 0, memMatchMs: 1000, memMissMs: 500 };
function mk(n = 2, over = {}, settings = {}) {
  const ids = ['a', 'b', 'c', 'd'].slice(0, n);
  const M = createMemoria(Object.assign({}, OPT, over), SH);
  const room = {
    settings: Object.assign(SH.defaultSettings(), { mode: 'memoria' }, settings),
    roster: ids, phase: 'lobby',
    players: new Map(ids.map((u) => [u, { uid: u, ws: true, left: false, offSince: 0, cur: null }])),
  };
  M.reset(room);
  return { M, room, ids, t: 1000 };
}
const P = (R, uid) => R.room.players.get(uid);
/* Posiciones de las dos cartas de una pareja y de cartas que no hacen pareja. */
const posOf = (room, pid) => [room.deck.indexOf(pid + 'a'), room.deck.indexOf(pid + 'b')];

test('baraja por dificultad: 12 solo imágenes, 16 imagen y texto, 24 los tres temas', () => {
  const kinds = (R) => new Set(R.room.deck.map((_, i) => R.M.state(Object.assign(R.room, { up: [], done: R.room.deck.map((__, j) => j) }), { phase: 'pick' }, 0).cards[i].k));
  for (const [msz, n, th, ks] of [[1, 12, 2, 'em'], [2, 16, 2, 'em,tx'], [3, 24, 3, 'em,rf,tx,vs']]) {
    const R = mk(2, {}, { msz });
    assert.equal(R.M.start(R.room, R.t), null);
    assert.equal(R.room.deck.length, n);
    assert.equal(new Set(R.room.deck).size, n);
    const pids = new Set(R.room.deck.map((c) => c.slice(0, -1)));
    assert.equal(pids.size, n / 2);
    const themes = new Set([...pids].map((p) => p[0]));
    assert.equal(themes.size, th, 'temas de la dificultad ' + msz);
    if (msz < 3) assert.ok(!themes.has('v'), 'sin versículos en Fácil ni Medio');
    assert.equal([...kinds(R)].sort().join(), ks, 'tipos de carta de la dificultad ' + msz);
    assert.equal(R.room.phase, 'pick');
    assert.equal(R.room.mode, 'memoria');
  }
});

test('en Fácil las dos cartas de una pareja muestran el mismo dibujo', () => {
  const R = mk(2, { keepOrder: true }, { msz: 1 }); R.M.start(R.room, R.t);
  const [a, b] = posOf(R.room, R.room.deck[0].slice(0, -1));
  R.M.flip(R.room, P(R, R.room.turn), R.room.turnN, a, R.t);
  R.M.flip(R.room, P(R, R.room.turn), R.room.turnN, b, R.t);
  const s = R.M.state(R.room, { phase: R.room.phase }, R.t);
  assert.equal(s.cards[a].x, s.cards[b].x);
  assert.equal(s.cards[a].k, 'em');
  assert.equal(R.room.phase, 'show');
  assert.ok(s.last.ok && s.last.name, 'al emparejar se dice el nombre');
});

test('la misma semilla da la misma baraja; otra semilla, otra', () => {
  const a = mk(2, { seed: 'x1' }); a.M.start(a.room, a.t);
  const b = mk(2, { seed: 'x1' }); b.M.start(b.room, b.t);
  const c = mk(2, { seed: 'x2' }); c.M.start(c.room, c.t);
  assert.deepEqual(a.room.deck, b.room.deck);
  assert.notDeepEqual(a.room.deck, c.room.deck);
});

test('las cartas tapadas no viajan en la foto', () => {
  const R = mk(2, { keepOrder: true }); R.M.start(R.room, R.t);
  let s = R.M.state(R.room, { phase: R.room.phase }, R.t);
  assert.deepEqual(s.cards, {});
  assert.equal(R.M.flip(R.room, P(R, R.room.turn), R.room.turnN, 0, R.t), true);
  s = R.M.state(R.room, { phase: R.room.phase }, R.t);
  assert.deepEqual(Object.keys(s.cards), ['0']);
  assert.ok(!JSON.stringify(s).includes(R.room.deck[5]) || R.room.deck[5].slice(0, -1) === R.room.deck[0].slice(0, -1));
});

test('jugar: solo quien tiene el turno, con su número de turno, sin repetir carta', () => {
  const R = mk(2, { keepOrder: true }); R.M.start(R.room, R.t);
  const r = R.room, me = P(R, r.turn), other = P(R, r.roster.find((u) => u !== r.turn));
  assert.equal(R.M.flip(r, other, r.turnN, 0, R.t), false);
  assert.equal(R.M.flip(r, me, r.turnN + 1, 0, R.t), false);
  assert.equal(R.M.flip(r, me, r.turnN, 99, R.t), false);
  assert.equal(R.M.flip(r, me, r.turnN, -1, R.t), false);
  assert.equal(R.M.flip(r, me, r.turnN, 1.5, R.t), false);
  assert.equal(R.M.flip(r, me, r.turnN, 3, R.t), true);
  assert.equal(R.M.flip(r, me, r.turnN, 3, R.t), false, 'la misma carta no');
  assert.equal(r.phase, 'pick');
});

test('pareja: se queda con ella, gana estrellas por racha y sigue jugando', () => {
  const R = mk(2, { keepOrder: true }); R.M.start(R.room, R.t);
  const r = R.room, uid = r.turn, p = P(R, uid);
  const t0 = r.turnN;
  let [x, y] = posOf(r, r.deck[0].slice(0, -1));
  R.M.flip(r, p, r.turnN, x, R.t); R.M.flip(r, p, r.turnN, y, R.t);
  assert.equal(r.phase, 'show');
  assert.equal(r.last.ok, true);
  assert.equal(r.pts[uid], 1);
  assert.equal(r.pairs[uid], 1);
  const s = R.M.state(r, { phase: r.phase }, R.t);
  assert.equal(s.last.name.length > 0, true);
  assert.ok(s.last.ref);
  R.t += 1001;
  assert.equal(R.M.step(r, R.t), true);
  assert.equal(r.phase, 'pick');
  assert.equal(r.turn, uid, 'repite quien acertó');
  assert.equal(r.turnN, t0 + 1);
  // segunda pareja seguida vale 2
  [x, y] = posOf(r, r.deck[2].slice(0, -1));
  R.M.flip(r, p, r.turnN, x, R.t); R.M.flip(r, p, r.turnN, y, R.t);
  assert.equal(r.pts[uid], 3);
  assert.equal(r.streak[uid], 2);
});

test('fallo: se pierde la racha y pasa el turno al siguiente', () => {
  const R = mk(3, { keepOrder: true }); R.M.start(R.room, R.t);
  const r = R.room, uid = r.turn, p = P(R, uid);
  r.streak[uid] = 2;
  const x = 0;
  const y = r.deck.findIndex((c, i) => i !== 0 && c.slice(0, -1) !== r.deck[0].slice(0, -1));
  R.M.flip(r, p, r.turnN, x, R.t); R.M.flip(r, p, r.turnN, y, R.t);
  assert.equal(r.last.ok, false);
  assert.equal(r.streak[uid], 0);
  assert.equal(r.pts[uid], 0);
  const s = R.M.state(r, { phase: r.phase }, R.t);
  assert.deepEqual(s.up, [x, y]);
  R.t += 501;
  R.M.step(r, R.t);
  assert.equal(r.phase, 'pick');
  assert.notEqual(r.turn, uid);
  assert.deepEqual(r.up, []);
});

test('continuar: salta la espera, solo quien jugó o el anfitrión y con su turno', () => {
  const R = mk(2, { keepOrder: true }); R.M.start(R.room, R.t);
  const r = R.room, uid = r.turn, p = P(R, uid), other = P(R, r.roster.find((u) => u !== uid));
  R.M.flip(r, p, r.turnN, 0, R.t); R.M.flip(r, p, r.turnN, 2, R.t); // dos cartas de parejas distintas con keepOrder
  assert.equal(r.phase, 'show');
  const n = r.turnN;
  assert.equal(R.M.skipWait(r, other, false, { n }, R.t), false);
  assert.equal(R.M.skipWait(r, p, false, { n: n + 1 }, R.t), false);
  assert.equal(R.M.skipWait(r, p, false, { n }, R.t), true);
  assert.equal(r.phase, 'pick');
});

test('se acaba el tiempo: el juego destapa por ti, y tras dos veces seguidas se te salta', () => {
  const R = mk(3, {}); R.M.start(R.room, R.t);
  const r = R.room, uid = r.turn;
  R.t += r.totalMs + 1;
  assert.equal(R.M.step(r, R.t), true);
  assert.equal(r.phase, 'show');
  assert.equal(r.last.uid, uid);
  assert.equal(r.afk[uid], 1);
  R.t += 5001; R.M.step(r, R.t);
  // si destapó una carta y el tiempo se acaba, completa la segunda
  const u2 = r.turn;
  R.M.flip(r, P(R, u2), r.turnN, r.deck.findIndex((_, i) => !r.done.includes(i)), R.t);
  assert.equal(r.up.length, 1);
  R.t += r.totalMs + 1; R.M.step(r, R.t);
  assert.equal(r.phase, 'show');
  assert.equal(r.last.a !== r.last.b, true);
});

test('quien se desconecta en su turno lo pierde; quien se fue no juega', () => {
  const R = mk(3, {}); R.M.start(R.room, R.t);
  const r = R.room, uid = r.turn;
  P(R, uid).ws = false; P(R, uid).offSince = R.t;
  R.t += 4000; assert.equal(R.M.step(r, R.t), false);
  R.t += 2000; assert.equal(R.M.step(r, R.t), true);
  assert.notEqual(r.turn, uid);
  assert.equal(r.skipped[0].why, 'off');
  P(R, r.turn).left = true;
  assert.equal(R.M.step(r, R.t), true);
  assert.ok(!P(R, r.turn).left);
});

test('partida completa: todas las parejas, final con orden por estrellas y parejas', () => {
  const R = mk(2, { keepOrder: true, memMatchMs: 10, memMissMs: 10 }, { msz: 1 }); R.M.start(R.room, R.t);
  const r = R.room;
  for (let k = 0; k < 6; k++) {
    const uid = r.turn, p = P(R, uid);
    const [x, y] = posOf(r, r.deck[0 + (r.done.length ? [...Array(r.deck.length).keys()].find((i) => !r.done.includes(i)) : 0)].slice(0, -1));
    R.M.flip(r, p, r.turnN, x, R.t); R.M.flip(r, p, r.turnN, y, R.t);
    R.t += 11; R.M.step(r, R.t);
  }
  assert.equal(r.phase, 'final');
  const s = R.M.state(r, { phase: r.phase }, R.t);
  assert.equal(s.order.length, 2);
  assert.equal(s.winner, s.order[0]);
  assert.equal(s.pts[s.order[0]], 21, 'seis parejas seguidas: 1+2+3+4+5+6');
  assert.equal(s.left, 0);
  assert.equal(Object.keys(s.cards).length, 12);
});

test('terminar: solo mientras se juega', () => {
  const R = mk(2, {}); R.M.start(R.room, R.t);
  assert.equal(R.M.end(R.room), true);
  assert.equal(R.room.phase, 'final');
  assert.equal(R.room.ended, true);
  assert.equal(R.M.end(R.room), false);
});

test('empate en estrellas: gana quien tenga más parejas, luego el primer asiento', () => {
  const R = mk(3, {}); R.M.start(R.room, R.t);
  const r = R.room;
  r.pts = { a: 3, b: 3, c: 3 }; r.pairs = { a: 2, b: 3, c: 3 };
  assert.deepEqual(R.M.order(r), ['b', 'c', 'a']);
});

test('datos: parejas con id único, caras distintas y texto', () => {
  const ids = new Set();
  for (const p of createMemoria.PAIRS) {
    assert.ok(!ids.has(p.id)); ids.add(p.id);
    assert.ok(p.a.x && p.b.x && p.a.x !== p.b.x);
    assert.ok(['e', 'p', 'v'].includes(p.th));
    assert.ok(p.r);
  }
  for (const th of ['e', 'p', 'v']) assert.ok(createMemoria.PAIRS.filter((p) => p.th === th).length >= 12, 'hay al menos 12 por tema');
  const emojis = createMemoria.PAIRS.filter((p) => p.a.k === 'em').map((p) => p.a.x);
  assert.equal(new Set(emojis).size, emojis.length, 'ningún dibujo se repite entre parejas');
});
