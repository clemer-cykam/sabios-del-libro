'use strict';
/* La Memoria bíblica en el servidor: sala, ajustes, jugadas, turnos, versículo al emparejar y final. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { sleep, withApp, lobby, allUntil } = require('../testlib/helpers.js');

const MEM = { questionMs: (secs) => secs * 40, tickMs: 10, memMatchMs: 200, memMissMs: 120, offTurnMs: 200, firstPlayer: () => 0 };
function memTest(name, fn, extra = {}) { withApp(name, fn, { ...MEM, ...extra }); }

async function game(app, n, patch = {}) {
  const { cs, code, room } = await lobby(app, n);
  cs[0].send({ t: 'settings', patch: { mode: 'memoria', msz: 1, secs: 15, ...patch } });
  await cs[0].until((s) => s.settings.mode === 'memoria' && s.settings.msz === 1, 'el modo memoria');
  cs[0].send({ t: 'start' });
  await allUntil(cs, (s) => s.phase === 'pick', 'el primer turno');
  return { cs, code, room };
}
const turnClient = (cs) => cs.find((c) => c.state.you === c.state.turn);
const pairIdx = (room, k = 0) => {
  const pid = room.deck[k].slice(0, -1);
  return [room.deck.indexOf(pid + 'a'), room.deck.indexOf(pid + 'b')];
};

memTest('memoria: se crea la partida, todos ven doce cartas tapadas y quién juega', async (app) => {
  const { cs, room } = await game(app, 3);
  for (const c of cs) {
    assert.equal(c.state.mode, 'memoria');
    assert.equal(c.state.n, 12);
    assert.deepEqual(c.state.cards, {});
    assert.equal(c.state.roster.length, 3);
  }
  assert.equal(room.deck.length, 12);
  assert.equal(room.mode, 'memoria');
});

memTest('memoria: solo juega quien tiene el turno; una pareja se ve en todos con su nota', async (app) => {
  const { cs, room } = await game(app, 2);
  const a = turnClient(cs), b = cs.find((c) => c !== a);
  const [x, y] = pairIdx(room, 0);
  const n = a.state.turnN;
  b.send({ t: 'flip', n, i: x });
  await sleep(50);
  assert.deepEqual(a.state.up, [], 'quien no tiene el turno no juega');
  a.send({ t: 'flip', n: n + 1, i: x });
  a.send({ t: 'flip', n, i: -3 });
  a.send({ t: 'flip', n, i: 'x' });
  await sleep(50);
  assert.deepEqual(a.state.up, []);
  a.send({ t: 'flip', n, i: x });
  await allUntil(cs, (s) => s.up.length === 1, 'una carta destapada');
  assert.ok(b.state.cards[x], 'el otro jugador ve la carta');
  assert.equal(Object.keys(b.state.cards).length, 1, 'y solo esa');
  a.send({ t: 'flip', n, i: y });
  await allUntil(cs, (s) => s.phase === 'show', 'la pareja');
  assert.equal(b.state.last.ok, true);
  assert.ok(b.state.last.name && b.state.last.ref);
  assert.equal(b.state.pts[a.state.you], 1);
  await allUntil(cs, (s) => s.phase === 'pick', 'sigue el turno');
  assert.equal(a.state.turn, a.state.you, 'repite quien acertó');
  assert.deepEqual(a.state.done.sort(), [x, y].sort());
});

memTest('memoria: un fallo pasa el turno; continuar salta la espera', async (app) => {
  const { cs, room } = await game(app, 2);
  const a = turnClient(cs), b = cs.find((c) => c !== a);
  const n = a.state.turnN;
  const [x] = pairIdx(room, 0);
  const y = room.deck.findIndex((c, i) => i !== x && c.slice(0, -1) !== room.deck[x].slice(0, -1));
  a.send({ t: 'flip', n, i: x }); a.send({ t: 'flip', n, i: y });
  await allUntil(cs, (s) => s.phase === 'show', 'el fallo');
  assert.equal(a.state.last.ok, false);
  await allUntil(cs, (s) => s.phase === 'pick' && s.turn === b.state.you, 'turno del otro');
  assert.deepEqual(a.state.up, []);
});

memTest('memoria: el anfitrión puede terminar y se vuelve a jugar con revancha', async (app) => {
  const { cs } = await game(app, 2);
  cs[1].send({ t: 'end' });
  await sleep(50);
  assert.equal(cs[0].state.phase, 'pick');
  cs[0].send({ t: 'end' });
  await allUntil(cs, (s) => s.phase === 'final', 'el final');
  assert.equal(cs[0].state.order.length, 2);
  assert.equal(cs[0].state.ended, true);
  cs[0].send({ t: 'rematch' });
  await allUntil(cs, (s) => s.phase === 'lobby', 'la sala de espera');
  assert.equal(cs[0].state.settings.mode, 'memoria');
});

memTest('memoria: se acaba el tiempo y el servidor destapa por ti', async (app) => {
  const { cs } = await game(app, 2, { secs: 15 });
  await allUntil(cs, (s) => s.phase === 'show', 'el tiempo se acabó');
  assert.equal(cs[0].state.up.length, 2);
});
