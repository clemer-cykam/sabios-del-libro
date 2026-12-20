'use strict';
/*
 * Pruebas del servidor con clientes WebSocket reales (sin navegador).
 * Los relojes van acelerados: una pregunta de «15 s» dura 1,5 s, el resultado se muestra 0,4 s, etc.
 * Ejecutar con: npm test
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const zlib = require('node:zlib');
const WebSocket = require('ws');
const { PROTOCOL } = require('../server.js');
const QUESTIONS = require('../public/questions.js');
const SH = require('../public/shared.js').createShared(QUESTIONS);

const { FAST, sleep, boot, withApp, Client, connected, lobby, allUntil } = require('../testlib/helpers.js');

/* ------------------------------------------------------------------------------------ */

withApp('sirve la página con cabeceras de seguridad, compresión y sin salirse de public/', async (app) => {
  const get = (path, headers = {}) => new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: app.port, path, headers }, (res) => {
      const chunks = [];
      res.on('data', (d) => chunks.push(d));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    }).on('error', reject);
  });

  const index = await get('/');
  assert.equal(index.status, 200);
  assert.match(index.headers['content-type'], /^text\/html/);
  assert.match(index.headers['content-security-policy'], /script-src 'self'/);
  assert.equal(index.headers['x-content-type-options'], 'nosniff');
  assert.equal(index.headers['x-frame-options'], 'DENY');
  assert.match(index.body.toString(), /Sabios del Libro/);

  const gz = await get('/shared.js', { 'accept-encoding': 'gzip' });
  assert.equal(gz.headers['content-encoding'], 'gzip');
  const plain = await get('/shared.js');
  assert.equal(plain.headers['content-encoding'], undefined);
  assert.equal(zlib.gunzipSync(gz.body).toString(), plain.body.toString());

  const cached = await get('/shared.js', { 'if-none-match': plain.headers.etag });
  assert.equal(cached.status, 304);

  const font = await get('/fonts/uncial-antiqua-400.woff2');
  assert.equal(font.status, 200);
  assert.equal(font.headers['content-type'], 'font/woff2');
  assert.match(font.headers['cache-control'], /immutable/);

  assert.equal((await get('/healthz')).body.toString(), '{"ok":true}');
  assert.equal((await get('/no-existe')).status, 404);
  for (const bad of ['/../server.js', '/..%2fserver.js', '/%2e%2e/server.js', '/fonts/../../package.json', '/%00', '/fonts/', '/%E0%A4%A']) {
    const r = await get(bad);
    assert.ok(r.status === 404 || r.status === 400, `${bad} devolvió ${r.status}`);
    assert.doesNotMatch(r.body.toString(), /createApp|"name": "sabios/);
  }
  const post = await new Promise((resolve) => {
    const req = http.request({ host: '127.0.0.1', port: app.port, path: '/', method: 'POST' }, (res) => { res.resume(); resolve(res.statusCode); });
    req.end();
  });
  assert.equal(post, 405);
});

withApp('crear sala, unirse (código flexible), sala llena y errores claros', async (app) => {
  const [A, B, C, D, E] = await Promise.all(['Ana', 'Beto', 'Caro', 'Dani', 'Eva'].map((n) => connected(app, n)));
  const made = await A.request({ t: 'create', name: '  Ana   María  ', av: 'david' });
  assert.equal(made.t, 'room');
  assert.match(made.code, /^[A-HJKMNP-Z2-9]{5}$/);
  assert.equal(made.phase, 'lobby');
  assert.equal(made.host, made.you);
  assert.equal(made.players[made.you].name, 'Ana María', 'el nombre se limpia');
  assert.equal(made.rid, 1);

  assert.equal((await B.request({ t: 'join', code: 'ZZZZZ' })).msg, 'Esa sala no existe. Revisa el código.');
  assert.match((await B.request({ t: 'join', code: 'AB' })).msg, /5 letras o números/);
  assert.match((await B.request({ t: 'join', code: 12345 })).msg, /5 letras/);

  const messy = ' ' + made.code.slice(0, 2).toLowerCase() + '-' + made.code.slice(2).toLowerCase() + ' ';
  const b = await B.request({ t: 'join', code: messy, name: 'Beto', av: 'david' });
  assert.equal(b.t, 'room', 'el código acepta minúsculas, guiones y espacios');
  await C.request({ t: 'join', code: made.code, name: 'Caro', av: 'david' });
  await D.request({ t: 'join', code: made.code, name: 'Dani', av: 'david' });

  const full = await E.request({ t: 'join', code: made.code, name: 'Eva', av: 'david' });
  assert.equal(full.t, 'error');
  assert.match(full.msg, /llena/);

  const s = await A.until((st) => st.order.length === 4, 'cuatro jugadores');
  const avs = s.order.map((uid) => s.players[uid].av);
  assert.equal(new Set(avs).size, 4, 'si todos piden el mismo personaje, el servidor reparte distintos');
  assert.equal(s.order[0], s.host);
  for (const uid of s.order) assert.ok(!('pid' in s.players[uid]), 'el pid secreto nunca sale del servidor');
  assert.ok(!JSON.stringify(s).includes(A.pid), 'el identificador secreto no aparece en el estado');
  assert.equal(s.pool, QUESTIONS.length);

  // si alguien sale, E puede entrar
  B.send({ t: 'leave' });
  await A.until((st) => st.order.length === 3, 'un lugar libre');
  assert.equal((await E.request({ t: 'join', code: made.code, name: 'Eva', av: 'ester' })).t, 'room');
});

withApp('nombres y personajes inválidos se corrigen', async (app) => {
  const A = await connected(app, 'x');
  const long = '😀'.repeat(30);
  const r = await A.request({ t: 'create', name: '\u202Eevil\u0007\u200B' + long, av: '__proto__' });
  const me = r.players[r.you];
  assert.equal(Array.from(me.name).length <= 16, true);
  assert.ok(!/[\u202E\u0007]/.test(me.name));
  assert.equal(me.av, 'david');
  const B = await connected(app, 'y');
  const r2 = await B.request({ t: 'join', code: r.code, name: '   ', av: 'noe' });
  assert.equal(r2.players[r2.you].name, 'Noé', 'sin nombre se usa el del personaje');
  const C = await connected(app, 'z');
  const r3 = await C.request({ t: 'join', code: r.code, name: 12345, av: ['x'] });
  assert.equal(r3.t, 'room');
  assert.equal(typeof r3.players[r3.you].name, 'string');
});

withApp('solo el anfitrión cambia los ajustes y los valores inválidos se ignoran', async (app) => {
  const { cs } = await lobby(app, 2);
  const [A, B] = cs;
  B.send({ t: 'settings', patch: { rounds: 20 } });
  await sleep(80);
  assert.equal(A.state.settings.rounds, 10);
  A.send({ t: 'settings', patch: { rounds: 15, secs: 30, level: 'hard', cats: ['at', 'zz', 'nt'] } });
  await B.until((s) => s.settings.rounds === 15, 'ajustes nuevos');
  assert.deepEqual(B.state.settings, { mode: 'quiz', len: 36, lv: 5, msz: 2, rounds: 15, secs: 30, level: 'hard', cats: ['at', 'nt'] });
  A.send({ t: 'settings', patch: { rounds: 7, secs: 'x', level: 3, cats: [] } });
  A.send({ t: 'settings', patch: null });
  A.send({ t: 'settings' });
  await sleep(80);
  assert.deepEqual(A.state.settings, { mode: 'quiz', len: 36, lv: 5, msz: 2, rounds: 15, secs: 30, level: 'hard', cats: ['at', 'nt'] });
  assert.equal(A.state.pool, SH.poolFor(A.state.settings).length);
  // sin preguntas que cumplan el filtro no se puede empezar, y las rondas se recortan si hay pocas
  A.send({ t: 'settings', patch: { cats: ['vs'], level: 'hard', rounds: 20 } });
  await A.until((s) => s.settings.cats.length === 1, 'filtro estrecho');
  A.send({ t: 'start' });
  await A.until((s) => s.phase === 'question', 'inicio');
  assert.equal(A.state.total, Math.min(20, SH.poolFor(A.state.settings).length));
});

withApp('partida completa de 4 jugadores: privacidad, rachas, puntos y revancha', async (app) => {
  const { cs, code, room } = await lobby(app, 4);
  const [A, B, C, D] = cs;
  const uid = (c) => c.state.you;
  A.send({ t: 'settings', patch: { secs: 15 } });
  await D.until((s) => s.settings.secs === 15, 'ajuste de segundos');

  B.send({ t: 'start' });
  await sleep(80);
  assert.equal(A.state.phase, 'lobby', 'un invitado no puede comenzar');

  A.send({ t: 'start' });
  await allUntil(cs, (s) => s.phase === 'question' && s.q === 0, 'primera pregunta');
  const total = A.state.total;
  assert.equal(total, 10);
  assert.deepEqual(A.state.roster, A.state.order || A.state.roster);
  assert.equal(A.state.totalMs, 1500);
  assert.ok(A.state.leftMs > 900 && A.state.leftMs <= 1500, 'quedan ~1,5 s: ' + A.state.leftMs);

  const expected = Object.fromEntries(cs.map((c) => [uid(c), { pts: 0, hits: 0, st: 0, best: 0 }]));
  const t0 = Date.now();
  let timedOutRound = null;

  for (let q = 0; q < total; q++) {
    await allUntil(cs, (s) => s.phase === 'question' && s.q === q, `pregunta ${q}`);
    const correct = room.Qs[q].correct;
    for (const c of cs) {
      assert.equal(c.state.Q.correct, undefined, 'la respuesta correcta no viaja durante la pregunta');
      assert.equal(c.state.Q.expl, undefined);
      assert.equal(c.state.res, undefined);
      assert.equal(c.state.Q.opts.length, 4);
      assert.equal(c.state.mine, null);
      assert.deepEqual(c.state.answered, []);
    }
    // plan: A siempre acierta; B acierta en las pares; C siempre falla; D no responde en la ronda 3
    const plan = [
      [A, correct],
      [B, q % 2 === 0 ? correct : (correct + 1) % 4],
      [C, (correct + 2) % 4],
      [D, q === 3 ? null : correct],
    ];
    if (q === 3) timedOutRound = Date.now();
    for (const [c, pick] of plan) if (pick !== null) c.send({ t: 'answer', q, c: pick, ms: 1 });
    await allUntil(cs, (s) => s.phase === 'reveal' && s.q === q, `resultado ${q}`);
    // privacidad: durante la pregunta cada jugador solo supo su propia elección y quién había respondido
    for (const [c, pick] of plan) {
      const during = c.log.filter((m) => m.t === 'room' && m.phase === 'question' && m.q === q);
      assert.ok(during.length > 0);
      for (const m of during) {
        assert.ok(m.mine === null || m.mine === pick, `${c.name} vio una elección ajena: ${m.mine}`);
        assert.equal(m.res, undefined);
        assert.equal(m.Q.correct, undefined);
        assert.ok(m.answered.every((u) => typeof u === 'string'));
      }
      if (pick !== null) assert.ok(during.some((m) => m.mine === pick), `${c.name} recibió la confirmación de su respuesta`);
    }
    const lastDuring = A.log.filter((m) => m.t === 'room' && m.phase === 'question' && m.q === q).pop();
    assert.equal(lastDuring.answered.length, q === 3 ? 3 : 4, 'la lista de «ya respondió» se completa');
    if (q === 3) assert.ok(Date.now() - timedOutRound >= 1350, 'sin la respuesta de D, la ronda dura hasta el final del tiempo');
    else assert.ok(Date.now() - t0 < 60000);
    const s = A.state;
    assert.equal(s.Q.correct, correct);
    assert.ok(s.Q.expl && s.Q.expl.length > 5);
    assert.deepEqual(Object.keys(s.res).sort(), [...s.roster].sort());

    for (const [c, pick] of plan) {
      const r = s.res[uid(c)];
      const e = expected[uid(c)];
      if (pick === null) { assert.deepEqual(r, { c: -1, ms: 0, ok: false, st: 0, pts: 0 }); e.st = 0; continue; }
      assert.equal(r.c, pick);
      assert.equal(r.ok, pick === correct);
      assert.ok(r.ms >= 0 && r.ms <= 1500);
      if (r.ok) {
        e.st += 1;
        const pts = 100 + Math.round(50 * (1 - r.ms / 1500)) + Math.min(e.st - 1, 3) * 10;
        assert.equal(r.st, e.st);
        assert.equal(r.pts, pts, `puntos de ${c.name} en la ronda ${q}`);
        e.pts += pts; e.hits += 1; e.best = Math.max(e.best, e.st);
      } else { assert.equal(r.pts, 0); e.st = 0; }
    }
    for (const c of cs) {
      assert.deepEqual(c.state.totals[uid(c)], { pts: expected[uid(c)].pts, hits: expected[uid(c)].hits, best: expected[uid(c)].best });
    }
    // rondas pares: el anfitrión salta la espera; impares: avanza solo
    if (q < total - 1) {
      if (q % 2 === 0) { B.send({ t: 'next', q }); await sleep(30); assert.equal(A.state.phase, 'reveal', 'un invitado no puede saltar el resultado'); A.send({ t: 'next', q }); }
    }
  }

  await allUntil(cs, (s) => s.phase === 'final', 'el final');
  assert.equal(A.state.verse >= 0 && A.state.verse < SH.VERSES.length, true);
  assert.equal(A.state.Q, undefined);
  // A acertó todo: 10 aciertos, mejor racha 10
  assert.equal(A.state.totals[uid(A)].hits, 10);
  assert.equal(A.state.totals[uid(A)].best, 10);
  assert.equal(A.state.totals[uid(C)].pts, 0);
  assert.ok(A.state.totals[uid(A)].pts > A.state.totals[uid(B)].pts);
  assert.ok(A.state.totals[uid(B)].pts > 0);
  assert.equal(A.state.totals[uid(D)].hits, 9);

  // revancha: solo el anfitrión; todos vuelven a la misma sala de espera
  B.send({ t: 'rematch' });
  await sleep(60);
  assert.equal(A.state.phase, 'final');
  A.send({ t: 'rematch' });
  await allUntil(cs, (s) => s.phase === 'lobby', 'la sala de espera tras la revancha');
  assert.equal(A.state.code, code);
  assert.equal(A.state.order.length, 4);
  assert.equal(A.state.totals, undefined);
  assert.equal(A.state.Q, undefined);
  A.send({ t: 'start' });
  await allUntil(cs, (s) => s.phase === 'question' && s.q === 0, 'segunda partida');
  assert.equal(A.state.totals[uid(A)].pts, 0, 'los puntos empiezan de cero');
});

withApp('el tiempo de respuesta lo mide el servidor, no el cliente', async (app) => {
  const { cs } = await lobby(app, 1);
  const [A] = cs;
  A.send({ t: 'settings', patch: { secs: 30 } }); // 3 s
  await A.until((s) => s.settings.secs === 30, 'ajuste');
  A.send({ t: 'start' });
  await A.until((s) => s.phase === 'question', 'pregunta');
  await sleep(500);
  A.send({ t: 'answer', q: 0, c: 1, ms: 0 }); // el cliente miente: dice 0 ms
  const s = await A.until((st) => st.phase === 'reveal', 'resultado');
  const r = s.res[s.you];
  assert.ok(r.ms >= 450 && r.ms < 1200, 'ms medido por el servidor: ' + r.ms);
});

withApp('solo cuenta la primera respuesta; respuestas inválidas o de otra ronda se ignoran', async (app) => {
  const { cs, room } = await lobby(app, 2);
  const [A, B] = cs;
  A.send({ t: 'start' });
  await allUntil(cs, (s) => s.phase === 'question' && s.q === 0, 'pregunta');
  const correct = room.Qs[0].correct;
  const wrong = (correct + 1) % 4;
  for (const bad of [{ q: 0, c: 4 }, { q: 0, c: -1 }, { q: 0, c: 1.5 }, { q: 0, c: '1' }, { q: 7, c: 1 }, { q: '0', c: 1 }, { c: 1 }, { q: 0 }]) {
    B.send({ t: 'answer', ...bad });
  }
  await sleep(80);
  assert.equal(B.state.mine, null, 'ninguna respuesta inválida se acepta');
  B.send({ t: 'answer', q: 0, c: wrong });
  B.send({ t: 'answer', q: 0, c: correct }); // segundo intento: se ignora
  await B.until((s) => s.mine === wrong, 'primera respuesta');
  await sleep(60);
  assert.equal(B.state.mine, wrong);
  A.send({ t: 'answer', q: 0, c: correct });
  await allUntil(cs, (s) => s.phase === 'reveal', 'resultado');
  assert.equal(A.state.res[B.state.you].ok, false);
  assert.equal(A.state.res[A.state.you].ok, true);
  // fuera de tiempo: una respuesta con la ronda ya cerrada no cambia nada
  const before = JSON.stringify(A.state.res);
  B.send({ t: 'answer', q: 0, c: correct });
  await sleep(80);
  assert.equal(JSON.stringify(A.state.res), before);
});

withApp('si nadie responde, la ronda se cierra al acabar el tiempo y se avanza sola', async (app) => {
  const { cs } = await lobby(app, 2);
  const [A, B] = cs;
  A.send({ t: 'start' });
  const t0 = Date.now();
  await allUntil(cs, (s) => s.phase === 'reveal' && s.q === 0, 'cierre por tiempo');
  const dt = Date.now() - t0;
  assert.ok(dt >= 1400 && dt < 2600, 'cerró a los ' + dt + ' ms');
  for (const uid of A.state.roster) assert.deepEqual(A.state.res[uid], { c: -1, ms: 0, ok: false, st: 0, pts: 0 });
  await allUntil(cs, (s) => s.phase === 'question' && s.q === 1, 'avance automático');
  assert.equal(B.state.mine, null);
});

withApp('el anfitrión se transfiere al salir o al perder la conexión', async (app) => {
  const { cs } = await lobby(app, 3);
  const [A, B, C] = cs;
  const bUid = B.state.you;
  // salida voluntaria del anfitrión
  A.send({ t: 'leave' });
  await B.until((s) => s.host === bUid && s.order.length === 2, 'nuevo anfitrión por salida');
  await A.until((s) => s === null, 'A recibe «ninguna sala»');
  // caída del anfitrión: tras hostGoneMs pasa a otro y, en la sala de espera, pierde su lugar
  B.close();
  await C.until((s) => s.players[bUid].off, 'B aparece sin conexión');
  assert.equal(C.state.host, bUid, 'al principio sigue siendo el anfitrión');
  await C.until((s) => s.host === C.state.you, 'traspaso por caída', 1500);
  await C.until((s) => s.order.length === 1, 'B pierde su lugar en la sala de espera', 2500);
});

withApp('reconexión en plena partida: mismo lugar, sin esperar a quien cayó y sin repetir expulsiones', async (app) => {
  const { cs } = await lobby(app, 2);
  const [A, B] = cs;
  const bUid = B.state.you;
  const bPid = B.pid;
  A.send({ t: 'start' });
  await allUntil(cs, (s) => s.phase === 'question', 'pregunta');
  B.close();
  await A.until((s) => s.players[bUid].off, 'B sin conexión');
  const t0 = Date.now();
  A.send({ t: 'answer', q: 0, c: 0 });
  await A.until((s) => s.phase === 'reveal', 'cierre sin esperar a B');
  assert.ok(Date.now() - t0 < 1000, 'no espera al jugador desconectado');
  assert.equal(A.state.res[bUid].c, -1);
  // B vuelve con el mismo pid: recupera su lugar y ve el estado actual
  const B2 = await connected(app, 'Beto', bPid);
  assert.equal(B2.state.you, bUid);
  assert.ok(['reveal', 'question'].includes(B2.state.phase));
  assert.equal(B2.state.players[bUid].off, false);
  await A.until((s) => s.players[bUid].off === false, 'B de vuelta');
  // en la siguiente pregunta B ya puede contestar
  await B2.until((s) => s.phase === 'question' && s.q === 1, 'siguiente pregunta');
  B2.send({ t: 'answer', q: 1, c: 2 });
  await B2.until((s) => s.mine === 2, 'respuesta de B tras reconectar');
  // un navegador nuevo (otro pid) no puede colarse en la partida empezada
  const X = await connected(app, 'Intruso');
  const r = await X.request({ t: 'join', code: A.state.code, name: 'Intruso', av: 'noe' });
  assert.equal(r.t, 'error');
  assert.match(r.msg, /ya empezó/);
});

withApp('si el mismo jugador abre otra conexión, la anterior se cierra (replaced)', async (app) => {
  const { cs } = await lobby(app, 2);
  const [A, B] = cs;
  const second = await connected(app, 'Ana otra pestaña', A.pid);
  assert.equal(second.state.you, A.state.you, 'la nueva conexión recupera el mismo lugar');
  await A.waitClose();
  assert.ok(A.log.some((m) => m.t === 'replaced'));
  assert.equal(A.closeCode, 4001);
  const s = await B.until((st) => st.players[A.state.you] && st.players[A.state.you].off === false, 'A sigue conectada (en la nueva conexión)');
  assert.equal(s.order.length, 2, 'no se duplica al jugador');
});

withApp('expulsar: solo el anfitrión, en la sala de espera, y no se puede volver', async (app) => {
  const { cs, code } = await lobby(app, 3);
  const [A, B, C] = cs;
  const bUid = B.state.you;
  C.send({ t: 'kick', uid: bUid });
  await sleep(60);
  assert.equal(A.state.order.length, 3, 'un invitado no expulsa');
  A.send({ t: 'kick', uid: A.state.you });
  await sleep(60);
  assert.equal(A.state.order.length, 3, 'el anfitrión no se expulsa a sí mismo');
  A.send({ t: 'kick', uid: bUid });
  await B.until(() => B.log.some((m) => m.t === 'kicked'), 'aviso de expulsión');
  await A.until((s) => s.order.length === 2 && !s.players[bUid], 'B fuera de la sala');
  assert.equal(B.state, null);
  const again = await B.request({ t: 'join', code, name: 'Beto', av: 'noe' });
  assert.equal(again.t, 'error');
  assert.match(again.msg, /no te permite/);
});

withApp('quien sale en plena partida conserva su marcador y puede volver', async (app) => {
  const { cs, code, room } = await lobby(app, 2);
  const [A, B] = cs;
  const bUid = B.state.you;
  A.send({ t: 'start' });
  await allUntil(cs, (s) => s.phase === 'question' && s.q === 0, 'pregunta');
  A.send({ t: 'answer', q: 0, c: room.Qs[0].correct });
  B.send({ t: 'leave' });
  await A.until((s) => s.phase === 'reveal', 'cierre sin B');
  assert.equal(A.state.players[bUid].left, true);
  assert.ok(A.state.roster.includes(bUid), 'B sigue en el marcador');
  assert.equal(B.state, null);
  // si el anfitrión se va, el mando pasa al que queda
  const r = await B.request({ t: 'join', code, name: 'Beto', av: 'noe' });
  assert.equal(r.t, 'room');
  assert.equal(r.players[bUid].left, false);
  A.send({ t: 'leave' });
  await B.until((s) => s.host === bUid, 'B es el nuevo anfitrión');
  // cuando ya nadie queda, la sala desaparece
  B.send({ t: 'leave' });
  await sleep(80);
  assert.equal(app.rooms.size, 0);
  assert.equal(app.members.size, 0);
});

withApp('al reconectar tras «salir», el servidor no devuelve al jugador a la sala', async (app) => {
  const { cs } = await lobby(app, 2);
  const [A, B] = cs;
  const pid = B.pid;
  B.send({ t: 'leave' });
  await A.until((s) => s.order.length === 1, 'B fuera');
  B.close();
  const B2 = await connected(app, 'Beto', pid);
  assert.equal(B2.state, null);
});

withApp('la sala se congela mientras no hay nadie conectado', async (app) => {
  const { cs } = await lobby(app, 1);
  const [A] = cs;
  A.send({ t: 'settings', patch: { secs: 30 } }); // 3 s
  await A.until((s) => s.settings.secs === 30, 'ajuste');
  A.send({ t: 'start' });
  await A.until((s) => s.phase === 'question', 'pregunta');
  const pid = A.pid;
  const leftBefore = A.state.leftMs;
  A.close();
  await sleep(1200); // más de un tercio del tiempo de la pregunta, con la sala vacía
  const A2 = await connected(app, 'Ana', pid);
  assert.equal(A2.state.phase, 'question', 'la pregunta sigue abierta');
  assert.ok(A2.state.leftMs > leftBefore - 400, `el reloj no avanzó mientras estaba vacía: ${A2.state.leftMs} vs ${leftBefore}`);
});

withApp('si el último conectado sale y quienes quedan están sin conexión, la sala igualmente se borra', async (app) => {
  const { cs, code } = await lobby(app, 2);
  const [A, B] = cs;
  const bUid = B.state.you;
  A.send({ t: 'start' });
  await allUntil(cs, (s) => s.phase === 'question', 'pregunta');
  B.close();
  await A.until((s) => s.players[bUid].off, 'B sin conexión');
  A.send({ t: 'leave' });
  await A.until((s) => s === null, 'A fuera');
  assert.ok(app.rooms.get(code).idleSince > 0, 'la sala quedó marcada como vacía');
  await sleep(1800); // emptyMs = 1500
  assert.equal(app.rooms.size, 0);
  assert.equal(app.members.size, 0);
});

withApp('las salas abandonadas se borran solas', async (app) => {
  const { cs, code } = await lobby(app, 2);
  cs.forEach((c) => c.close());
  assert.ok(app.rooms.has(code));
  await sleep(1800);
  assert.equal(app.rooms.size, 0);
  assert.equal(app.members.size, 0);
  const X = await connected(app, 'X');
  assert.match((await X.request({ t: 'join', code })).msg, /no existe/);
});

withApp('límite de salas', async (app) => {
  const [A, B, C] = await Promise.all(['A', 'B', 'C'].map((n) => connected(app, n)));
  assert.equal((await A.request({ t: 'create', name: 'A' })).t, 'room');
  assert.equal((await B.request({ t: 'create', name: 'B' })).t, 'room');
  const r = await C.request({ t: 'create', name: 'C' });
  assert.equal(r.t, 'error');
  assert.match(r.msg, /lleno/);
}, { maxRooms: 2 });

withApp('crear otra sala saca al jugador de la anterior', async (app) => {
  const { cs } = await lobby(app, 2);
  const [A, B] = cs;
  const r = await B.request({ t: 'create', name: 'Beto' });
  assert.equal(r.t, 'room');
  assert.equal(r.host, r.you);
  await A.until((s) => s.order.length === 1, 'A se queda sola en su sala');
  assert.equal(app.rooms.size, 2);
});

withApp('mensajes basura no tumban el servidor y los desconocidos se ignoran', async (app) => {
  const raw = (pid) => new Promise((resolve, reject) => {
    const ws = new WebSocket(app.wsUrl);
    ws.on('open', () => resolve(ws));
    ws.on('error', reject);
  });
  const ws = await raw();
  const closed = new Promise((r) => ws.on('close', (code) => r(code)));
  // antes de hola solo se aceptan ping y hello
  ws.send('{"t":"create","name":"x"}');
  ws.send('esto no es json');
  ws.send('[]'); ws.send('42'); ws.send('null'); ws.send('{"t":5}'); ws.send('{}');
  ws.send(Buffer.from([1, 2, 3]));
  const pong = new Promise((r) => ws.on('message', (d) => { const m = JSON.parse(d); if (m.t === 'pong') r(m); }));
  ws.send('{"t":"ping","ts":123}');
  assert.equal((await pong).ts, 123);
  assert.equal(app.rooms.size, 0, 'crear sin identificarse no hace nada');
  // un mensaje demasiado grande cierra la conexión
  ws.send(JSON.stringify({ t: 'hello', pid: 'x'.repeat(5000) }));
  assert.equal(await closed, 1009);
  // identificador inválido
  const ws2 = await raw();
  const code2 = new Promise((r) => ws2.on('close', (code) => r(code)));
  ws2.send(JSON.stringify({ t: 'hello', v: PROTOCOL, pid: '../../etc' }));
  assert.equal(await code2, 1008);
  // sin hola en el plazo, se cierra
  const ws3 = await raw();
  const code3 = new Promise((r) => ws3.on('close', (code) => r(code)));
  assert.equal(await code3, 4000);
  // y el servidor sigue sano
  const A = await connected(app, 'Ana');
  assert.equal((await A.request({ t: 'create', name: 'Ana' })).t, 'room');
  A.send({ t: 'cosa-rara', x: 1 });
  A.send({ t: 'kick' }); A.send({ t: 'kick', uid: { a: 1 } }); A.send({ t: 'next' }); A.send({ t: 'answer', q: 0, c: 0 }); A.send({ t: 'rematch' });
  await sleep(60);
  assert.equal(A.state.phase, 'lobby');
});

withApp('el límite de ritmo frena las ráfagas y cierra a quien insiste', async (app) => {
  const A = await connected(app, 'Ana');
  const gotRoom = new Promise((r) => A.subs.add((m) => { if (m && m.t === 'room') r(); }));
  A.send({ t: 'create', name: 'Ana' });
  await gotRoom;
  for (let i = 0; i < 400; i++) A.send({ t: 'settings', patch: { rounds: 15 } });
  await A.waitClose(2500);
  assert.equal(A.open, false);
  assert.equal(A.closeCode, 1008);
});

withApp('un servidor lleno de conexiones responde 503 en vez de colgarse', async (app) => {
  await connected(app, 'A');
  const res = await new Promise((resolve) => {
    const ws = new WebSocket(app.wsUrl);
    ws.on('unexpected-response', (req, r) => resolve(r.statusCode));
    ws.on('error', () => {});
    ws.on('open', () => resolve('abierto'));
  });
  assert.equal(res, 503);
}, { maxClients: 1 });

withApp('orígenes permitidos: se rechaza a los demás', async (app) => {
  const tryOrigin = (origin) => new Promise((resolve) => {
    const ws = new WebSocket(app.wsUrl, { origin });
    ws.on('unexpected-response', (req, r) => resolve(r.statusCode));
    ws.on('open', () => { ws.close(); resolve('abierto'); });
    ws.on('error', () => {});
  });
  assert.equal(await tryOrigin('https://juego.example.com'), 'abierto');
  assert.equal(await tryOrigin('https://malo.example.org'), 403);
}, { allowedOrigins: ['https://juego.example.com'] });
