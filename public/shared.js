/*
 * Sabios del Libro: lógica compartida entre el servidor (Node) y el navegador.
 * Aquí viven las constantes, el barajado determinista, la selección de preguntas y el cálculo de
 * puntos. No toca el DOM ni la red, así el servidor y el modo local calculan exactamente igual.
 *
 *   Node:       require('./public/shared.js').createShared(QUESTIONS)
 *   Navegador:  window.createShared(window.QUESTIONS)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = { createShared: factory };
  else root.createShared = factory;
})(typeof self !== 'undefined' ? self : this, function createShared(QUESTIONS) {
  'use strict';

  const MAX_PLAYERS = 4;
  const ALL_CATS = ['at', 'ev', 'nt', 'vs', 'cu'];
  const CATS = { at: 'Antiguo Testamento', ev: 'Vida de Jesús', nt: 'Hechos y cartas', vs: 'Versículos', cu: 'Cultura cristiana' };
  const ROUNDS = [10, 15, 20];
  const SECS = [15, 20, 30];
  const LEVELS = ['all', 'easy', 'hard'];
  const MODES = ['quiz', 'camino'];   // trivia clásica | Progreso del Peregrino (tablero con dados)
  const LENS = [24, 36, 48, 100];     // casillas del camino: corto, normal, largo, épico
  const AVATARS = [
    { k: 'david', e: '🐑', n: 'David' },
    { k: 'noe', e: '🌈', n: 'Noé' },
    { k: 'ester', e: '👑', n: 'Ester' },
    { k: 'daniel', e: '🦁', n: 'Daniel' },
    { k: 'moises', e: '🔥', n: 'Moisés' },
    { k: 'jonas', e: '🐋', n: 'Jonás' },
    { k: 'debora', e: '🌴', n: 'Débora' },
    { k: 'josue', e: '🎺', n: 'Josué' },
  ];
  const VERSES = [
    ['Jehová es mi pastor; nada me faltará.', 'Salmo 23:1'],
    ['Lámpara es a mis pies tu palabra, y lumbrera a mi camino.', 'Salmo 119:105'],
    ['Todo lo puedo en Cristo que me fortalece.', 'Filipenses 4:13'],
    ['Esfuérzate y sé valiente.', 'Josué 1:6'],
    ['Pedid, y se os dará; buscad, y hallaréis.', 'Mateo 7:7'],
  ];
  /* Para la pantalla final del Progreso del Peregrino. */
  const VERSES_CAMINO = [
    ['Prosigo a la meta, al premio del supremo llamamiento de Dios en Cristo Jesús.', 'Filipenses 3:14'],
    ['He peleado la buena batalla, he acabado la carrera, he guardado la fe.', '2 Timoteo 4:7'],
    ['Estrecha es la puerta, y angosto el camino que lleva a la vida.', 'Mateo 7:14'],
    ['Reconócelo en todos tus caminos, y él enderezará tus veredas.', 'Proverbios 3:6'],
    ['Lámpara es a mis pies tu palabra, y lumbrera a mi camino.', 'Salmo 119:105'],
    ['Jehová tu Dios estará contigo en dondequiera que vayas.', 'Josué 1:9'],
  ];

  const bank = Array.isArray(QUESTIONS) ? QUESTIONS : [];
  const BANK = new Map(bank.map((q) => [q.id, q]));
  const avatarOf = (k) => AVATARS.find((a) => a.k === k) || AVATARS[0];
  const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

  /* ----- azar determinista (mismo orden en cualquier máquina) ----- */
  function hashStr(s) {
    let x = 2166136261 >>> 0;
    for (let i = 0; i < s.length; i++) { x ^= s.charCodeAt(i); x = Math.imul(x, 16777619); }
    return x >>> 0;
  }
  function rng(seed) {
    let a = hashStr(String(seed));
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function shuffle(arr, r) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
  function roman(n) {
    const map = [[10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
    let s = '';
    for (const [v, r] of map) while (n >= v) { s += r; n -= v; }
    return s;
  }

  /* ----- ajustes de partida ----- */
  function defaultSettings() { return { mode: 'quiz', len: 36, rounds: 10, secs: 20, level: 'all', cats: ALL_CATS.slice() }; }

  /* Aplica solo los cambios válidos; ignora lo que no entiende. Siempre devuelve un objeto nuevo. */
  function normalizeSettings(base, patch) {
    const s = { mode: base.mode || 'quiz', len: base.len || 36, rounds: base.rounds, secs: base.secs, level: base.level, cats: base.cats.slice() };
    if (patch && typeof patch === 'object') {
      if (MODES.includes(patch.mode)) s.mode = patch.mode;
      if (LENS.includes(patch.len)) s.len = patch.len;
      if (ROUNDS.includes(patch.rounds)) s.rounds = patch.rounds;
      if (SECS.includes(patch.secs)) s.secs = patch.secs;
      if (LEVELS.includes(patch.level)) s.level = patch.level;
      if (Array.isArray(patch.cats)) {
        const c = ALL_CATS.filter((k) => patch.cats.includes(k));
        if (c.length) s.cats = c;
      }
    }
    return s;
  }

  /* ----- preguntas ----- */
  function poolFor(st) {
    return bank.filter((q) => st.cats.includes(q.c) && (st.level === 'all' || (st.level === 'easy' ? q.d <= 1 : q.d >= 2)));
  }
  function pickQuestions(st, seed) {
    return shuffle(poolFor(st), rng('pick:' + seed)).slice(0, st.rounds).map((q) => q.id);
  }
  /* Pregunta lista para mostrar. En el banco la opción 0 es la correcta; aquí se baraja con la
     semilla de la partida y se devuelve en qué posición quedó. */
  function buildQ(seed, idx, id) {
    const src = BANK.get(id);
    if (!src) throw new Error('Pregunta desconocida: ' + id);
    const order = shuffle([0, 1, 2, 3], rng(seed + ':' + idx + ':' + id));
    return { id, cat: src.c, text: src.q, opts: order.map((i) => src.o[i]), correct: order.indexOf(0), ref: src.r || '', expl: src.e || '' };
  }


  /* =====================================================================================
   *  Progreso del Peregrino (tablero con dados)
   *  El camino es una cadena de texto: una letra por casilla.
   *    S = Ciudad de Destrucción (salida)       F = Ciudad Celestial (la puerta final)
   *    A E N V C = casilla de pregunta de cada tema (at, ev, nt, vs, cu)
   *    minúsculas = lugares de «El Progreso del Peregrino» con un efecto propio
   * ===================================================================================== */
  const CAT_LETTER = { at: 'A', ev: 'E', nt: 'N', vs: 'V', cu: 'C' };
  const LETTER_CAT = { A: 'at', E: 'ev', N: 'nt', V: 'vs', C: 'cu' };
  const CAT_ICONS = { at: '📜', ev: '⭐', nt: '✉️', vs: '📖', cu: '🌍' };

  /* kind: skip (pierdes n turnos) | fwd / back (avanzas o retrocedes n) | again (tiras otra vez)
           hard (pregunta difícil; si aciertas, avanzas n más) | start | gate (la pregunta de la puerta) */
  const SQUARES = {
    S: { name: 'Ciudad de Destrucción', icon: '🏚️', kind: 'start', short: 'Salida', text: 'Aquí empieza el camino del peregrino hacia la Ciudad Celestial.' },
    F: { name: 'Ciudad Celestial', icon: '🏰', kind: 'gate', short: 'Responde bien para entrar', text: 'El peregrino está ante la puerta de la Ciudad Celestial. Para entrar debe responder bien.' },
    p: { name: 'Pantano del Desaliento', icon: '🕳️', kind: 'skip', n: 1, short: 'Pierdes un turno', text: 'El peregrino se hunde en el lodo del desaliento. Alguien le ayuda a salir, pero pierde su próximo turno.' },
    g: { name: 'Puerta Estrecha', icon: '🚪', kind: 'fwd', n: 3, short: 'Avanzas 3 casillas', text: 'El peregrino entra por la puerta estrecha, el comienzo del buen camino. ¡Avanza 3 casillas!' },
    i: { name: 'Casa del Intérprete', icon: '🕯️', kind: 'again', short: 'Tiras otra vez', text: 'El Intérprete le enseña cosas nuevas a la luz de su lámpara. ¡Tira otra vez!' },
    x: { name: 'La Cruz', icon: '✝️', kind: 'fwd', n: 4, short: 'Avanzas 4 casillas', text: 'Al pie de la cruz, la pesada carga cae de los hombros del peregrino. ¡Avanza 4 casillas!' },
    h: { name: 'Colina de la Dificultad', icon: '⛰️', kind: 'hard', n: 2, short: 'Pregunta difícil: si aciertas, avanzas 2 más', text: 'La subida es dura. Debe responder una pregunta difícil: si acierta, avanza 2 casillas más.' },
    l: { name: 'Palacio Hermoso', icon: '🏛️', kind: 'again', short: 'Tiras otra vez', text: 'El peregrino descansa en el Palacio Hermoso y recobra fuerzas. ¡Tira otra vez!' },
    r: { name: 'Feria de la Vanidad', icon: '🎪', kind: 'back', n: 3, short: 'Retrocedes 3 casillas', text: 'Las vanidades de la feria lo distraen del camino. Retrocede 3 casillas.' },
    d: { name: 'Castillo de la Duda', icon: '⛓️', kind: 'skip', n: 1, short: 'Pierdes un turno', text: 'El gigante Desesperación lo encierra en el Castillo de la Duda. Pierde su próximo turno.' },
    m: { name: 'Montes Deleitosos', icon: '🌄', kind: 'again', short: 'Tiras otra vez', text: 'Los pastores de los Montes Deleitosos le muestran la Ciudad a lo lejos. ¡Tira otra vez!' },
    u: { name: 'Valle de la Sombra de Muerte', icon: '🌑', kind: 'hard', n: 2, short: 'Pregunta difícil: si aciertas, avanzas 2 más', text: 'El valle es oscuro y peligroso. Debe responder una pregunta difícil: si acierta, avanza 2 casillas más.' },
    b: { name: 'Tierra de Beulah', icon: '🌷', kind: 'fwd', n: 2, short: 'Avanzas 2 casillas', text: 'En la Tierra de Beulah el aire es dulce y la Ciudad está cerca. ¡Avanza 2 casillas!' },
    w: { name: 'Señor Sabio Mundano', icon: '🎩', kind: 'back', n: 2, short: 'Retrocedes 2 casillas', text: 'El Señor Sabio Mundano le aconseja un atajo fácil, lejos del camino angosto. Retrocede 2 casillas.' },
    a: { name: 'Valle de la Humillación', icon: '🛡️', kind: 'hard', n: 2, short: 'Pregunta difícil: si aciertas, avanzas 2 más', text: 'En el valle lo ataca el terrible Apolión. Debe responder una pregunta difícil con la espada del Espíritu: si acierta, avanza 2 casillas más.' },
    c: { name: 'Prado del Camino Fácil', icon: '🌾', kind: 'skip', n: 1, short: 'Pierdes un turno', text: 'El prado parecía un buen atajo, pero llega la tormenta y se pierde. Pierde su próximo turno.' },
    e: { name: 'Tierra Encantada', icon: '😴', kind: 'hard', n: 2, short: 'Pregunta difícil: si aciertas, avanzas 2 más', text: 'El aire adormece al peregrino. Para mantenerse despierto debe responder una pregunta difícil: si acierta, avanza 2 casillas más.' },
    f: { name: 'Río del Agua de Vida', icon: '💧', kind: 'again', short: 'Tiras otra vez', text: 'El peregrino bebe del agua clara del río y recobra fuerzas. ¡Tira otra vez!' },
  };
  /* Qué lugares lleva cada longitud de camino, en el orden en que se encuentran. */
  const LANDMARKS = {
    24: ['p', 'g', 'h', 'r', 'm'],
    36: ['p', 'g', 'i', 'x', 'h', 'r', 'd', 'm'],
    48: ['p', 'g', 'i', 'x', 'h', 'l', 'r', 'd', 'm', 'u', 'b'],
    100: ['p', 'w', 'g', 'i', 'x', 'h', 'l', 'a', 'u', 'r', 'c', 'd', 'm', 'f', 'e', 'b'],
  };

  /* Información de una casilla (para pintarla y para que el servidor aplique su efecto). */
  function squareInfo(board, i) {
    const c = board[i];
    if (LETTER_CAT[c]) {
      const cat = LETTER_CAT[c];
      return { code: c, kind: 'q', cat, name: CATS[cat], icon: CAT_ICONS[cat], short: 'Pregunta de ' + CATS[cat], text: '' };
    }
    return { code: c, ...(SQUARES[c] || SQUARES.S) };
  }
  /* Lugares distintos que hay en este camino, para la leyenda. */
  function boardLandmarks(board) {
    const seen = [];
    for (const c of board) if (SQUARES[c] && c !== 'S' && c !== 'F' && !seen.includes(c)) seen.push(c);
    return seen;
  }

  /* Reparte los lugares a lo largo del camino sin pegarlos entre sí y sin que un salto (avanzar o
     retroceder) caiga sobre otro lugar: así cada casilla con efecto se nota y no se encadenan. */
  function placeLandmarks(len) {
    const list = LANDMARKS[len] || LANDMARKS[36];
    const n = list.length;
    const at = {}; // posición -> código
    const dests = new Set();
    let last = 0;
    list.forEach((code, k) => {
      const ideal = Math.round(3 + (k + 0.5) * (len - 7) / n);
      const info = SQUARES[code];
      const jump = info.kind === 'fwd' ? info.n : info.kind === 'back' ? -info.n : 0;
      for (const shift of [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5]) {
        const q = ideal + shift;
        if (q < 3 || q > len - 4 || q < last + 2) continue;
        if (at[q] || dests.has(q) || at[q - 1] || at[q + 1]) continue;
        let dest = null;
        if (jump) {
          dest = q + jump;
          if (dest < 1 || dest > len - 3 || at[dest]) continue;
        }
        at[q] = code;
        if (dest !== null) dests.add(dest);
        last = q;
        return;
      }
    });
    return at;
  }

  /* Camino completo: salida, lugares, casillas de preguntas repartidas entre los temas activos
     y la puerta final. Con la misma semilla sale siempre igual. */
  function buildBoard(len, cats, seed) {
    if (!LENS.includes(len)) len = 36;
    const use = ALL_CATS.filter((c) => (cats || ALL_CATS).includes(c));
    const themes = use.length ? use : ALL_CATS;
    const r = rng('board:' + seed);
    const at = placeLandmarks(len);
    let bag = [], lastCat = '';
    const nextCat = () => {
      if (!bag.length) {
        bag = shuffle(themes, r);
        if (themes.length > 1 && bag[0] === lastCat) bag.push(bag.shift()); // no repetir tema seguido al cambiar de vuelta
      }
      lastCat = bag.shift();
      return lastCat;
    };
    let out = '';
    for (let i = 0; i < len; i++) {
      if (i === 0) out += 'S';
      else if (i === len - 1) out += 'F';
      else if (at[i]) out += at[i];
      else out += CAT_LETTER[nextCat()];
    }
    return out;
  }

  /* Preguntas para una casilla del camino. `cat` = tema de la casilla; null = pregunta difícil
     (lugares difíciles y puerta final), de cualquier tema activo. Si los filtros dejan el grupo
     vacío se relajan, para que nunca falte una pregunta. */
  function poolBoard(st, cat) {
    const lvl = (q) => st.level === 'all' || (st.level === 'easy' ? q.d <= 1 : q.d >= 2);
    let pool = [];
    if (cat) {
      pool = bank.filter((q) => q.c === cat && lvl(q));
      if (!pool.length) pool = bank.filter((q) => q.c === cat);
    } else {
      const themes = st.cats && st.cats.length ? st.cats : ALL_CATS;
      for (const base of [bank.filter((q) => themes.includes(q.c) && lvl(q)), bank.filter((q) => themes.includes(q.c))]) {
        for (const d of [3, 2, 1]) {
          const p = base.filter((q) => q.d >= d);
          if (p.length) pool = p;
          if (p.length >= 6) break;
        }
        if (pool.length) break;
      }
    }
    return pool.length ? pool : bank.slice();
  }

  /* ----- puntos -----
     Acertar vale 100. Hasta 50 más por rapidez (lineal con el tiempo usado) y 10 por cada acierto
     seguido, con tope de 30. Fallar o no responder da 0 y rompe la racha. */
  function scoreRound(Qd, totalMs, ids, getAns, prevRes) {
    const res = {};
    for (const id of ids) {
      const a = getAns(id);
      const prev = prevRes && prevRes[id];
      const prevStreak = prev && prev.ok ? prev.st : 0;
      if (a && Number.isInteger(a.c) && a.c >= 0 && a.c < 4) {
        const ms = clamp(Math.round(Number(a.ms) || 0), 0, totalMs);
        const ok = a.c === Qd.correct;
        const st = ok ? prevStreak + 1 : 0;
        const pts = ok ? 100 + Math.round(50 * (1 - ms / totalMs)) + Math.min(st - 1, 3) * 10 : 0;
        res[id] = { c: a.c, ms, ok, st, pts };
      } else {
        res[id] = { c: -1, ms: 0, ok: false, st: 0, pts: 0 };
      }
    }
    return res;
  }
  /* rounds = { [númeroDeRonda]: { res: { [idJugador]: {pts, ok, st, ...} } } } */
  function totalsFrom(rounds, ids) {
    const out = {};
    for (const id of ids) {
      let pts = 0, hits = 0, best = 0;
      for (const k of Object.keys(rounds || {})) {
        const r = rounds[k] && rounds[k].res && rounds[k].res[id];
        if (r) { pts += r.pts; if (r.ok) hits++; best = Math.max(best, r.st); }
      }
      out[id] = { pts, hits, best };
    }
    return out;
  }

  return {
    MAX_PLAYERS, ALL_CATS, CATS, ROUNDS, SECS, LEVELS, MODES, LENS, AVATARS, VERSES, VERSES_CAMINO,
    CAT_LETTER, LETTER_CAT, CAT_ICONS, SQUARES, LANDMARKS,
    avatarOf, clamp, hashStr, rng, shuffle, roman,
    defaultSettings, normalizeSettings, poolFor, pickQuestions, buildQ, scoreRound, totalsFrom,
    buildBoard, squareInfo, boardLandmarks, poolBoard,
  };
});
