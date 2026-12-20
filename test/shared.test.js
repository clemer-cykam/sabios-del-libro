'use strict';
/* Pruebas de la lógica compartida y del banco de preguntas. Ejecutar con: npm test */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const QUESTIONS = require('../public/questions.js');
const SH = require('../public/shared.js').createShared(QUESTIONS);

test('el banco de preguntas es válido', () => {
  const ids = new Set();
  const problems = [];
  for (const q of QUESTIONS) {
    if (ids.has(q.id)) problems.push('id repetido: ' + q.id);
    ids.add(q.id);
    if (!SH.ALL_CATS.includes(q.c)) problems.push(q.id + ': categoría desconocida ' + q.c);
    if (![1, 2, 3].includes(q.d)) problems.push(q.id + ': dificultad inválida');
    if (typeof q.q !== 'string' || q.q.length < 10) problems.push(q.id + ': enunciado vacío');
    if (!Array.isArray(q.o) || q.o.length !== 4) problems.push(q.id + ': deben ser 4 opciones');
    else {
      if (new Set(q.o.map((x) => x.trim().toLowerCase())).size !== 4) problems.push(q.id + ': opciones repetidas');
      if (q.o.some((x) => typeof x !== 'string' || !x.trim())) problems.push(q.id + ': opción vacía');
    }
    if (typeof q.e !== 'string' || !q.e.trim()) problems.push(q.id + ': falta la explicación');
  }
  assert.deepEqual(problems, []);
  assert.ok(QUESTIONS.length >= 100, 'se esperaban al menos 100 preguntas');
});

test('hay preguntas suficientes en cada tema y nivel', () => {
  for (const cat of SH.ALL_CATS) {
    const n = QUESTIONS.filter((q) => q.c === cat).length;
    assert.ok(n >= 10, `el tema ${cat} tiene solo ${n} preguntas`);
  }
  for (const level of SH.LEVELS) {
    const st = { ...SH.defaultSettings(), level };
    assert.ok(SH.poolFor(st).length >= 20, `el nivel ${level} tiene pocas preguntas`);
  }
});

test('la selección de preguntas es determinista, sin repetidas y respeta el filtro', () => {
  const st = { ...SH.defaultSettings(), rounds: 20 };
  const a = SH.pickQuestions(st, 'semilla');
  const b = SH.pickQuestions(st, 'semilla');
  const c = SH.pickQuestions(st, 'otra');
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
  assert.equal(a.length, 20);
  assert.equal(new Set(a).size, 20);
  const only = SH.pickQuestions({ ...st, cats: ['vs'], level: 'easy' }, 'x');
  for (const id of only) {
    const q = QUESTIONS.find((x) => x.id === id);
    assert.equal(q.c, 'vs');
    assert.ok(q.d <= 1);
  }
});

test('las opciones se barajan igual para la misma semilla y la correcta se localiza', () => {
  for (const q of QUESTIONS.slice(0, 40)) {
    const a = SH.buildQ('s1', 3, q.id);
    const b = SH.buildQ('s1', 3, q.id);
    assert.deepEqual(a, b);
    assert.equal(a.opts[a.correct], q.o[0]);
    assert.deepEqual([...a.opts].sort(), [...q.o].sort());
  }
  // a lo largo de muchas semillas la correcta cae en las 4 posiciones
  const seen = new Set();
  for (let i = 0; i < 60; i++) seen.add(SH.buildQ('seed' + i, 0, QUESTIONS[0].id).correct);
  assert.equal(seen.size, 4);
  assert.throws(() => SH.buildQ('s', 0, 'no-existe'));
});

test('puntos: 100 por acertar, hasta 50 por rapidez y 10 por racha (máximo 30)', () => {
  const Qd = { correct: 2 };
  const total = 20000;
  const one = (c, ms, prev) => SH.scoreRound(Qd, total, ['a'], () => ({ c, ms }), prev ? { a: prev } : null).a;
  assert.deepEqual(one(2, 0), { c: 2, ms: 0, ok: true, st: 1, pts: 150 });
  assert.equal(one(2, 10000).pts, 125);
  assert.equal(one(2, 20000).pts, 100);
  assert.equal(one(2, 99999).pts, 100, 'el tiempo se limita al máximo');
  assert.deepEqual(one(1, 100), { c: 1, ms: 100, ok: false, st: 0, pts: 0 });
  // racha: 150, 160, 170, 180, 180
  let prev = null;
  const got = [];
  for (let i = 0; i < 5; i++) { prev = one(2, 0, prev); got.push(prev.pts); }
  assert.deepEqual(got, [150, 160, 170, 180, 180]);
  // fallar rompe la racha; no responder también
  assert.equal(one(2, 0, one(1, 0, prev)).pts, 150);
  const none = SH.scoreRound(Qd, total, ['a'], () => null, { a: prev }).a;
  assert.deepEqual(none, { c: -1, ms: 0, ok: false, st: 0, pts: 0 });
  // respuestas inválidas cuentan como sin respuesta
  for (const bad of [{ c: 4, ms: 0 }, { c: -1, ms: 0 }, { c: 1.5, ms: 0 }, { c: '2', ms: 0 }]) {
    assert.equal(SH.scoreRound(Qd, total, ['a'], () => bad, null).a.pts, 0);
  }
});

test('totales y ajustes', () => {
  const rounds = {
    0: { res: { a: { pts: 150, ok: true, st: 1 }, b: { pts: 0, ok: false, st: 0 } } },
    1: { res: { a: { pts: 160, ok: true, st: 2 }, b: { pts: 140, ok: true, st: 1 } } },
  };
  assert.deepEqual(SH.totalsFrom(rounds, ['a', 'b']), { a: { pts: 310, hits: 2, best: 2 }, b: { pts: 140, hits: 1, best: 1 } });
  const base = SH.defaultSettings();
  assert.deepEqual(SH.normalizeSettings(base, { rounds: 15, secs: 30, level: 'hard', cats: ['at', 'zz', 'cu'] }),
    { mode: 'quiz', len: 36, lv: 5, msz: 2, rounds: 15, secs: 30, level: 'hard', cats: ['at', 'cu'] });
  assert.deepEqual(SH.normalizeSettings(base, { mode: 'camino', len: 48 }), { ...base, mode: 'camino', len: 48 });
  assert.deepEqual(SH.normalizeSettings(base, { mode: 'otro', len: 40 }), base, 'modo y longitud inválidos se ignoran');
  assert.deepEqual(SH.normalizeSettings(base, { rounds: 99, secs: 1, level: 'x', cats: [] }), base, 'valores inválidos se ignoran');
  assert.equal(base.mode, 'quiz');
  assert.deepEqual(SH.normalizeSettings(base, 'basura'), base);
  assert.deepEqual(SH.normalizeSettings(base, { cats: 'at' }), base);
  assert.equal(SH.roman(14), 'XIV');
  assert.equal(SH.roman(9), 'IX');
});

/* ----- Progreso del Peregrino: el tablero ----- */

test('los lugares del camino están completos y bien descritos', () => {
  const kinds = new Set(['start', 'gate', 'skip', 'fwd', 'back', 'again', 'hard']);
  for (const [code, sq] of Object.entries(SH.SQUARES)) {
    assert.ok(kinds.has(sq.kind), `${code}: tipo ${sq.kind}`);
    for (const k of ['name', 'icon', 'short', 'text']) assert.ok(typeof sq[k] === 'string' && sq[k].length >= (k === 'icon' ? 1 : 4), `${code}: falta ${k}`);
    if (['skip', 'fwd', 'back', 'hard'].includes(sq.kind)) assert.ok(Number.isInteger(sq.n) && sq.n >= 1 && sq.n <= 4, `${code}: falta n`);
  }
  for (const len of SH.LENS) {
    assert.deepEqual(SH.LANDMARKS[len].filter((c) => !SH.SQUARES[c]), [], `largo ${len}: lugares sin descripción`);
    assert.equal(new Set(SH.LANDMARKS[len]).size, SH.LANDMARKS[len].length, 'sin lugares repetidos');
  }
  assert.deepEqual(SH.LENS, [24, 36, 48, 100]);
  assert.deepEqual(SH.MODES, ['quiz', 'camino', 'memoria']);
  for (const [text, ref] of SH.VERSES_CAMINO) assert.ok(text.length > 10 && /\d/.test(ref), 'versículo con texto y cita');
  for (const cat of SH.ALL_CATS) {
    assert.ok(SH.CAT_ICONS[cat] && SH.CAT_LETTER[cat] && SH.LETTER_CAT[SH.CAT_LETTER[cat]] === cat, `tema ${cat}`);
  }
});

test('squareInfo describe cada casilla del camino', () => {
  const board = SH.buildBoard(36, SH.ALL_CATS, 'info');
  assert.deepEqual([SH.squareInfo(board, 0).code, SH.squareInfo(board, 0).kind], ['S', 'start']);
  assert.deepEqual([SH.squareInfo(board, 35).code, SH.squareInfo(board, 35).kind], ['F', 'gate']);
  for (let i = 1; i < 35; i++) {
    const sq = SH.squareInfo(board, i);
    if (SH.LETTER_CAT[board[i]]) {
      assert.equal(sq.kind, 'q');
      assert.equal(sq.cat, SH.LETTER_CAT[board[i]]);
      assert.equal(sq.name, SH.CATS[sq.cat]);
      assert.equal(sq.icon, SH.CAT_ICONS[sq.cat]);
    } else {
      assert.equal(sq.kind, SH.SQUARES[board[i]].kind);
      assert.ok(sq.name && sq.icon && sq.short);
    }
  }
  assert.deepEqual(SH.boardLandmarks('SAEpAgEF'), ['p', 'g']);
  assert.deepEqual(SH.boardLandmarks(board).sort(), [...SH.LANDMARKS[36]].sort());
});

test('el camino siempre sale bien: largo, salida y puerta, lugares separados, saltos sobre casillas normales y temas elegidos', () => {
  const subsets = [SH.ALL_CATS, ['at'], ['at', 'vs'], ['ev', 'nt', 'cu'], ['cu'], ['nt', 'vs']];
  let boards = 0;
  for (const len of SH.LENS) {
    for (const cats of subsets) {
      for (let seed = 0; seed < 250; seed++) {
        const b = SH.buildBoard(len, cats, 'prueba' + seed);
        boards++;
        const where = `largo ${len}, temas ${cats}, semilla ${seed}`;
        assert.equal(b.length, len, where);
        assert.equal(b[0], 'S', where);
        assert.equal(b[len - 1], 'F', where);
        const marks = [...b].map((c, i) => [c, i]).filter(([c]) => SH.SQUARES[c] && c !== 'S' && c !== 'F');
        assert.deepEqual(marks.map(([c]) => c), SH.LANDMARKS[len], `${where}: lugares y orden`);
        for (const [c, i] of marks) {
          assert.ok(i >= 3 && i <= len - 4, `${where}: «${c}» en la casilla ${i} (muy cerca de la salida o de la puerta)`);
          assert.ok(!SH.SQUARES[b[i - 1]] && !SH.SQUARES[b[i + 1]], `${where}: lugares pegados en ${i}`);
          const sq = SH.SQUARES[c];
          if (sq.kind === 'fwd' || sq.kind === 'back') {
            const dest = sq.kind === 'fwd' ? Math.min(i + sq.n, len - 2) : Math.max(i - sq.n, 0);
            assert.ok(SH.LETTER_CAT[b[dest]], `${where}: el salto de «${c}» en ${i} cae en «${b[dest]}», no en una casilla de pregunta`);
          }
        }
        let prev = '';
        for (const ch of b) {
          const cat = SH.LETTER_CAT[ch];
          if (!cat) { prev = ''; continue; }
          assert.ok(cats.includes(cat), `${where}: tema ${cat} no elegido`);
          if (cats.length > 1) assert.notEqual(cat, prev, `${where}: mismo tema dos veces seguidas`);
          prev = cat;
        }
        // todos los temas elegidos aparecen
        for (const cat of cats) assert.ok(b.includes(SH.CAT_LETTER[cat]), `${where}: falta el tema ${cat}`);
      }
    }
  }
  assert.ok(boards >= 4500);
  // determinista; con otra semilla cambia; largos o temas inválidos se corrigen
  assert.equal(SH.buildBoard(36, SH.ALL_CATS, 'a'), SH.buildBoard(36, SH.ALL_CATS, 'a'));
  assert.notEqual(SH.buildBoard(36, SH.ALL_CATS, 'a'), SH.buildBoard(36, SH.ALL_CATS, 'b'));
  assert.equal(SH.buildBoard(99, SH.ALL_CATS, 'a').length, 36);
  assert.equal(SH.buildBoard(24, [], 'a').length, 24);
  assert.equal(SH.buildBoard(24, ['zz'], 'a').length, 24);
});

test('preguntas del camino: por tema, difíciles para lugares y puerta, y nunca faltan', () => {
  const st = SH.defaultSettings();
  for (const cat of SH.ALL_CATS) {
    for (const level of SH.LEVELS) {
      const pool = SH.poolBoard({ ...st, level }, cat);
      assert.ok(pool.length >= 5, `${cat}/${level}: solo ${pool.length}`);
      assert.ok(pool.every((q) => q.c === cat), `${cat}/${level}: solo del tema`);
      if (level === 'easy') assert.ok(pool.every((q) => q.d <= 1));
      if (level === 'hard') assert.ok(pool.every((q) => q.d >= 2));
    }
  }
  const hard = SH.poolBoard(st, null);
  assert.ok(hard.length >= 6, 'hay suficientes preguntas difíciles');
  assert.ok(hard.every((q) => q.d === 3), 'las difíciles son las de nivel 3');
  // con un solo tema y pocas difíciles se relaja a las de nivel 2 y 3
  for (const cats of [['vs'], ['ev'], ['at'], ['nt'], ['cu']]) {
    const p = SH.poolBoard({ ...st, cats }, null);
    assert.ok(p.length >= 6 && p.every((q) => cats.includes(q.c)), `temas ${cats}: ${p.length} preguntas`);
    assert.ok(p.every((q) => q.d >= 2), 'siguen siendo difíciles');
  }
  // con el nivel «fácil» no hay difíciles: se usan las más difíciles que haya
  const easy = SH.poolBoard({ ...st, level: 'easy' }, null);
  assert.ok(easy.length >= 6 && easy.every((q) => q.d <= 1));
  // jamás vacío, aunque el filtro no deje nada
  assert.ok(SH.poolBoard({ ...st, cats: ['zz'], level: 'hard' }, null).length > 0);
  assert.ok(SH.poolBoard({ ...st, level: 'hard' }, 'cu').length > 0);
});

test('las preguntas sobre El Progreso del Peregrino están y el banco es amplio', () => {
  const bunyan = QUESTIONS.filter((q) => /Peregrino|Bunyan|Cristiano/.test(q.q + q.e));
  assert.ok(bunyan.length >= 8, `solo ${bunyan.length} preguntas sobre el libro`);
  assert.ok(QUESTIONS.length >= 200, `el banco tiene ${QUESTIONS.length}`);
  assert.equal(SH.CATS.cu, 'Cultura cristiana');
  for (const cat of SH.ALL_CATS) {
    const n = QUESTIONS.filter((q) => q.c === cat);
    assert.ok(n.length >= 30, `${cat}: ${n.length}`);
    assert.ok(n.some((q) => q.d === 1) && n.some((q) => q.d === 2) && n.some((q) => q.d === 3), `${cat}: faltan niveles`);
  }
});

test('niveles: ajustes, temas, tableros de 35 casillas y dificultad de las preguntas por nivel', () => {
  const base = SH.defaultSettings();
  assert.equal(base.lv, 5);
  assert.equal(SH.normalizeSettings(base, { lv: 3 }).lv, 3);
  assert.equal(SH.normalizeSettings(base, { lv: 0 }).lv, 0);
  assert.equal(SH.normalizeSettings(base, { lv: 4 }).lv, 5, 'un valor inventado se ignora');
  assert.equal(SH.normalizeSettings({ ...base, lv: undefined }, {}).lv, 5, 'una sala vieja sin el ajuste usa 5');
  assert.deepEqual(SH.LVS, [0, 3, 5]);
  assert.deepEqual([1, 2, 3, 4, 5].map((n) => SH.themeOf(5, n)), [1, 2, 3, 4, 5]);
  assert.deepEqual([1, 2, 3].map((n) => SH.themeOf(3, n)), [1, 3, 5]);
  for (const theme of [1, 2, 3, 4, 5]) {
    const T = SH.LV_THEMES[theme];
    assert.ok(T.name && T.diff && T.places && T.intro && T.ok && T.bad && T.gate && T.lines.length === 3 && T.stars === theme);
    for (const last of [false, true]) {
      for (let seed = 0; seed < 150; seed++) {
        const b = SH.buildLevelBoard(theme, last, SH.ALL_CATS, 'n' + seed);
        const where = `tema ${theme}, última ${last}, semilla ${seed}`;
        assert.equal(b.length, 35, where);
        assert.equal(b[0], SH.LV_START[theme - 1], where);
        assert.equal(b[34], last ? 'F' : SH.LV_GATE[theme - 1], where);
        assert.equal(SH.squareInfo(b, 0).kind, 'start');
        assert.equal(SH.squareInfo(b, 34).kind, 'gate');
        const marks = [...b].map((c, i) => [c, i]).filter(([c]) => SH.SQUARES[c] && SH.SQUARES[c].kind !== 'start' && SH.SQUARES[c].kind !== 'gate');
        assert.deepEqual(marks.map(([c]) => c), T.lm, `${where}: lugares y orden`);
        for (const [c, i] of marks) {
          assert.ok(!SH.SQUARES[b[i - 1]] && !SH.SQUARES[b[i + 1]], `${where}: lugares pegados`);
          const sq = SH.SQUARES[c];
          if (sq.kind === 'fwd' || sq.kind === 'back') {
            const dest = sq.kind === 'fwd' ? Math.min(i + sq.n, 33) : Math.max(i - sq.n, 0);
            assert.ok(SH.LETTER_CAT[b[dest]], `${where}: el salto de «${c}» no cae en una casilla de pregunta`);
          }
        }
      }
    }
    // preguntas del nivel: solo del grado que le toca (si el banco da de sobra)
    for (const cat of [null, ...SH.ALL_CATS]) {
      const pool = SH.poolBoard({ ...base, cats: SH.ALL_CATS }, cat, theme);
      assert.ok(pool.length >= 3);
      for (const q of pool) assert.ok(SH.LV_D[theme].includes(q.d), `tema ${theme} cat ${cat}: pregunta ${q.id} de grado ${q.d}`);
    }
  }
  assert.deepEqual(SH.boardLandmarks(SH.buildLevelBoard(1, false, null, 'x')).sort(), [...SH.LV_THEMES[1].lm].sort(), 'la leyenda no cuenta salida ni puerta');
  assert.ok(SH.JOY_VERSES.length >= 3);
});
