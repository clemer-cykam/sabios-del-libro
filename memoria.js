/*
 * Sabios del Libro · Memoria bíblica (reglas del juego de parejas).
 *
 * Igual que camino.js, este módulo no sabe nada de redes ni de pantallas: solo cambia el estado de la sala.
 * Lo llama quien lleva la partida desde sus relojes y mensajes (server.js en la versión abierta; el navegador
 * del anfitrión en la versión de Claude) y después avisa a los jugadores.
 *
 *   Node:       const { createMemoria } = require('./memoria.js')
 *   Navegador:  window.createMemoria(opciones, SH)
 *
 * Fases de la partida (room.phase):
 *   pick   quien tiene el turno da vuelta dos cartas (si se acaba el tiempo, el juego las da vuelta por él)
 *   show   las dos cartas se ven: si son pareja se muestra qué es (con su versículo o su nota); si no, se vuelven a tapar
 *   final  no quedan parejas (o el anfitrión terminó la partida)
 *
 * Reglas:
 *   - La dificultad (settings.msz) decide las cartas: 1 Fácil = 12 cartas, solo imágenes (dos cartas con el mismo dibujo);
 *     2 Medio = 16, imagen y su nombre; 3 Difícil = 24, además versículo y su cita.
 *   - Quien encuentra una pareja se la queda y vuelve a jugar; quien falla pasa el turno.
 *   - Puntos: cada pareja vale tantas estrellas como parejas seguidas lleva ese jugador en su racha (1, 2, 3…).
 *   - Gana quien tenga más estrellas; si empatan, más parejas.
 *   - Las cartas las baraja quien lleva la partida: nadie sabe dónde está cada una hasta que se da vuelta.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = { createMemoria: factory(require('node:crypto')) };
  else root.createMemoria = factory(null);
})(typeof self !== 'undefined' ? self : this, function (nodeCrypto) {
  'use strict';

  function webRandomInt(n) {
    const c = (typeof self !== 'undefined' ? self : globalThis).crypto;
    const a = new Uint32Array(1);
    const lim = Math.floor(4294967296 / n) * n;
    let x;
    do { c.getRandomValues(a); x = a[0]; } while (x >= lim);
    return x % n;
  }
  const rint = (n) => (nodeCrypto ? nodeCrypto.randomInt(n) : webRandomInt(n));
  const rhex = (n) => {
    if (nodeCrypto) return nodeCrypto.randomBytes(n).toString('hex');
    const c = (typeof self !== 'undefined' ? self : globalThis).crypto;
    const buf = new Uint8Array(n);
    c.getRandomValues(buf);
    return Array.from(buf, (v) => v.toString(16).padStart(2, '0')).join('');
  };

  /* ----- las parejas -----
     a y b son las dos caras: k = 'em' (dibujo), 'tx' (nombre), 'vs' (versículo), 'rf' (cita).
     th: e = escenas bíblicas, p = El Progreso del Peregrino, v = versículos.  r = cita; e = nota que sale al emparejar. */
  const em = (x) => ({ k: 'em', x });
  const tx = (x) => ({ k: 'tx', x });
  const PAIRS = [
    // Escenas bíblicas
    { id: 'e1', th: 'e', a: em('🌈'), b: tx('Noé y el arca'), r: 'Génesis 9:13', e: 'Dios puso el arco iris en las nubes como señal de su pacto.' },
    { id: 'e2', th: 'e', a: em('🐋'), b: tx('Jonás y el gran pez'), r: 'Jonás 1:17', e: 'Dios envió un gran pez que tragó a Jonás; estuvo en su vientre tres días y tres noches.' },
    { id: 'e3', th: 'e', a: em('🦁'), b: tx('Daniel en el foso'), r: 'Daniel 6:22', e: 'Dios envió su ángel y cerró la boca de los leones.' },
    { id: 'e4', th: 'e', a: em('🌊'), b: tx('Moisés y el mar Rojo'), r: 'Éxodo 14:21-22', e: 'Las aguas se dividieron y el pueblo pasó en seco.' },
    { id: 'e5', th: 'e', a: em('🔥'), b: tx('La zarza ardiente'), r: 'Éxodo 3:2', e: 'Moisés vio una zarza que ardía sin consumirse, y Dios le habló desde ella.' },
    { id: 'e6', th: 'e', a: em('🪨'), b: tx('David y Goliat'), r: '1 Samuel 17:49', e: 'David lanzó una piedra con su honda e hirió al gigante en la frente.' },
    { id: 'e7', th: 'e', a: em('⭐'), b: tx('La estrella de Belén'), r: 'Mateo 2:9', e: 'La estrella guió a los sabios de oriente hasta donde estaba el niño.' },
    { id: 'e8', th: 'e', a: em('🍞'), b: tx('Los panes y los peces'), r: 'Juan 6:9-13', e: 'Jesús dio gracias y alimentó a la multitud con cinco panes y dos peces.' },
    { id: 'e9', th: 'e', a: em('⛵'), b: tx('La tormenta calmada'), r: 'Marcos 4:39', e: 'Jesús reprendió al viento y hubo grande calma.' },
    { id: 'e10', th: 'e', a: em('🐑'), b: tx('La oveja perdida'), r: 'Lucas 15:4-6', e: 'El pastor deja las noventa y nueve y busca a la que se perdió.' },
    { id: 'e11', th: 'e', a: em('🎺'), b: tx('Las murallas de Jericó'), r: 'Josué 6:20', e: 'Cuando sonaron las trompetas y el pueblo gritó, cayeron los muros.' },
    { id: 'e12', th: 'e', a: em('🪜'), b: tx('La escalera de Jacob'), r: 'Génesis 28:12', e: 'Jacob soñó con una escalera que llegaba al cielo, con ángeles que subían y bajaban.' },
    { id: 'e13', th: 'e', a: em('🕊️'), b: tx('El bautismo de Jesús'), r: 'Mateo 3:16', e: 'El Espíritu de Dios descendió como paloma sobre Jesús.' },
    { id: 'e14', th: 'e', a: em('🌅'), b: tx('La tumba vacía'), r: 'Lucas 24:6', e: 'Los ángeles dijeron a las mujeres: «No está aquí, sino que ha resucitado».' },
    // El Progreso del Peregrino
    { id: 'p1', th: 'p', a: em('🎒'), b: tx('Cristiano y su carga'), r: 'El Progreso del Peregrino', e: 'Cristiano lleva a la espalda una pesada carga que solo cae al pie de la Cruz.' },
    { id: 'p2', th: 'p', a: em('🕳️'), b: tx('El Pantano del Desaliento'), r: 'El Progreso del Peregrino', e: 'Cristiano se hunde en el lodo hasta que Ayuda le tiende la mano.' },
    { id: 'p3', th: 'p', a: em('✝️'), b: tx('La Cruz'), r: 'El Progreso del Peregrino', e: 'Al pie de la Cruz la carga cae de los hombros del peregrino.' },
    { id: 'p4', th: 'p', a: em('🚪'), b: tx('La Puerta Estrecha'), r: 'El Progreso del Peregrino', e: 'Es la puerta por la que se entra al camino, abierta a quien llama.' },
    { id: 'p5', th: 'p', a: em('🎪'), b: tx('La Feria de la Vanidad'), r: 'El Progreso del Peregrino', e: 'Allí se vende de todo y Fiel es juzgado por su fe.' },
    { id: 'p6', th: 'p', a: em('⛰️'), b: tx('La Colina de la Dificultad'), r: 'El Progreso del Peregrino', e: 'Es empinada, pero Cristiano la sube porque arriba hay descanso.' },
    { id: 'p7', th: 'p', a: em('🏰'), b: tx('El Castillo de la Duda'), r: 'El Progreso del Peregrino', e: 'El gigante Desesperación encierra allí a los peregrinos.' },
    { id: 'p8', th: 'p', a: em('🗝️'), b: tx('La llave de la Promesa'), r: 'El Progreso del Peregrino', e: 'Con ella Cristiano y Esperanzado abren la puerta de la mazmorra.' },
    { id: 'p9', th: 'p', a: em('🏛️'), b: tx('El Palacio Hermoso'), r: 'El Progreso del Peregrino', e: 'Allí los peregrinos descansan y se preparan para seguir el camino.' },
    { id: 'p10', th: 'p', a: em('🌑'), b: tx('El Valle de la Sombra de Muerte'), r: 'El Progreso del Peregrino', e: 'Es un camino oscuro y angosto donde Cristiano ora y sigue adelante.' },
    { id: 'p11', th: 'p', a: em('🐉'), b: tx('Apolión'), r: 'El Progreso del Peregrino', e: 'Es el monstruo que combate a Cristiano en el Valle de la Humillación.' },
    { id: 'p12', th: 'p', a: em('🏞️'), b: tx('El río de la Muerte'), r: 'El Progreso del Peregrino', e: 'Los peregrinos lo cruzan para llegar a la Ciudad Celestial.' },
    { id: 'p13', th: 'p', a: em('🏙️'), b: tx('La Ciudad Celestial'), r: 'El Progreso del Peregrino', e: 'Es la meta del viaje: allí los peregrinos entran con gozo.' },
    { id: 'p14', th: 'p', a: em('📜'), b: tx('El rollo'), r: 'El Progreso del Peregrino', e: 'Cristiano recibe un rollo al pie de la Cruz y lo lee en el camino.' },
    // Versículos y sus citas
    { id: 'v1', th: 'v', a: { k: 'vs', x: 'Jehová es mi pastor; nada me faltará.' }, b: { k: 'rf', x: 'Salmo 23:1' }, r: 'Salmo 23:1', e: '' },
    { id: 'v2', th: 'v', a: { k: 'vs', x: 'Lámpara es a mis pies tu palabra, y lumbrera a mi camino.' }, b: { k: 'rf', x: 'Salmo 119:105' }, r: 'Salmo 119:105', e: '' },
    { id: 'v3', th: 'v', a: { k: 'vs', x: 'Todo lo puedo en Cristo que me fortalece.' }, b: { k: 'rf', x: 'Filipenses 4:13' }, r: 'Filipenses 4:13', e: '' },
    { id: 'v4', th: 'v', a: { k: 'vs', x: 'Dios es amor.' }, b: { k: 'rf', x: '1 Juan 4:8' }, r: '1 Juan 4:8', e: '' },
    { id: 'v5', th: 'v', a: { k: 'vs', x: 'En el principio creó Dios los cielos y la tierra.' }, b: { k: 'rf', x: 'Génesis 1:1' }, r: 'Génesis 1:1', e: '' },
    { id: 'v6', th: 'v', a: { k: 'vs', x: 'Jesús lloró.' }, b: { k: 'rf', x: 'Juan 11:35' }, r: 'Juan 11:35', e: '' },
    { id: 'v7', th: 'v', a: { k: 'vs', x: 'Yo soy el camino, y la verdad, y la vida.' }, b: { k: 'rf', x: 'Juan 14:6' }, r: 'Juan 14:6', e: '' },
    { id: 'v8', th: 'v', a: { k: 'vs', x: 'Jehová es mi luz y mi salvación.' }, b: { k: 'rf', x: 'Salmo 27:1' }, r: 'Salmo 27:1', e: '' },
    { id: 'v9', th: 'v', a: { k: 'vs', x: 'Regocijaos en el Señor siempre.' }, b: { k: 'rf', x: 'Filipenses 4:4' }, r: 'Filipenses 4:4', e: '' },
    { id: 'v10', th: 'v', a: { k: 'vs', x: 'Fíate de Jehová de todo tu corazón.' }, b: { k: 'rf', x: 'Proverbios 3:5' }, r: 'Proverbios 3:5', e: '' },
    { id: 'v11', th: 'v', a: { k: 'vs', x: 'Esfuérzate y sé valiente.' }, b: { k: 'rf', x: 'Josué 1:9' }, r: 'Josué 1:9', e: '' },
    { id: 'v12', th: 'v', a: { k: 'vs', x: 'Pedid, y se os dará.' }, b: { k: 'rf', x: 'Mateo 7:7' }, r: 'Mateo 7:7', e: '' },
    { id: 'v13', th: 'v', a: { k: 'vs', x: 'Yo soy la luz del mundo.' }, b: { k: 'rf', x: 'Juan 8:12' }, r: 'Juan 8:12', e: '' },
    { id: 'v14', th: 'v', a: { k: 'vs', x: 'Bendice, alma mía, a Jehová.' }, b: { k: 'rf', x: 'Salmo 103:1' }, r: 'Salmo 103:1', e: '' },
  ];
  const BY_ID = new Map(PAIRS.map((p) => [p.id, p]));
  const SIZES = { 1: 12, 2: 16, 3: 24 }; // cartas
  const THEME_NAMES = { e: 'Escenas bíblicas', p: 'El Progreso del Peregrino', v: 'Versículos' };

  /* Mezcla estable con una semilla de texto (la misma que usa shared.js). */
  function shuffled(SH, arr, seed) { return SH.shuffle(arr.slice(), SH.rng(seed)); }

  /* La dificultad decide qué hay en las cartas:
       1 Fácil   (12): solo imágenes. Cada pareja son dos cartas con el mismo dibujo (escenas bíblicas y lugares del Peregrino).
       2 Medio   (16): imagen y texto. Un dibujo y su nombre (escenas bíblicas y lugares del Peregrino).
       3 Difícil (24): los tres temas. Dibujo y nombre, y además versículo y su cita. */
  const LEVEL_THEMES = { 1: ['e', 'p'], 2: ['e', 'p'], 3: ['e', 'p', 'v'] };

  /* Elige n parejas repartidas entre los temas del nivel (turnándose, para que haya de todo). */
  function choosePairs(SH, n, seed, level) {
    const themes = LEVEL_THEMES[level] || LEVEL_THEMES[3];
    const lists = themes.map((th, i) => shuffled(SH, PAIRS.filter((p) => p.th === th).map((p) => p.id), seed + ':th:' + th + i));
    const order = shuffled(SH, themes.map((_, i) => i), seed + ':orden');
    const out = [];
    for (let k = 0; out.length < n && k < 100; k++) {
      const l = lists[order[k % themes.length]];
      if (l.length) out.push(l.shift());
    }
    return out;
  }

  function createMemoria(o, SH) {
    const firstSeat = (n) => (o.firstPlayer ? o.firstPlayer(n) : rint(n)) % n;
    const MATCH_MS = o.memMatchMs || 5000;
    const MISS_MS = o.memMissMs || 2600;

    /* Estado propio de la memoria dentro de la sala. Se llama al crear la sala y al volver a la espera. */
    function reset(room) {
      room.mode = '';        // 'memoria' mientras dura una partida de este modo
      room.board = '';       // solo para que la foto guardada se reconozca como partida con tablero
      room.deck = [];        // cartas barajadas: 'e3a' = pareja e3, cara a
      room.msz = 2;
      room.up = [];          // cartas destapadas que todavía no son pareja (0, 1 o 2)
      room.done = [];        // cartas ya emparejadas
      room.own = {};         // carta -> uid de quien se la llevó
      room.pts = {};         // uid -> estrellas
      room.pairs = {};       // uid -> parejas
      room.streak = {};      // uid -> parejas seguidas
      room.afk = {};         // uid -> turnos seguidos en que el juego tuvo que destapar por él
      room.turn = null;
      room.turnN = 0;
      room.last = null;      // { uid, a, b, ok, pid, gain, streak } del último intento
      room.skipped = [];
      room.winner = null;
      room.ended = false;
      room.tries = 0;        // intentos hechos
    }

    const pairOf = (room, i) => room.deck[i].slice(0, -1);
    const sideOf = (room, i) => room.deck[i].slice(-1);
    /* En el nivel Fácil las dos cartas de una pareja muestran el mismo dibujo. */
    const faceOf = (room, i) => { const p = BY_ID.get(pairOf(room, i)); return sideOf(room, i) === 'a' || room.msz === 1 ? p.a : p.b; };
    const pairsLeft = (room) => room.deck.length / 2 - room.done.length / 2;

    function start(room, t) {
      const st = room.settings;
      reset(room);
      room.mode = 'memoria';
      room.seed = o.seed || rhex(5); // o.seed: solo para pruebas
      room.msz = SIZES[st.msz] ? st.msz : 2;
      const n = SIZES[room.msz] / 2;
      const ids = o.pairs && o.pairs.length === n ? o.pairs : choosePairs(SH, n, room.seed, room.msz); // o.pairs: solo para pruebas
      const cards = [];
      for (const id of ids) cards.push(id + 'a', id + 'b');
      room.deck = o.keepOrder ? cards : shuffled(SH, cards, room.seed + ':cartas'); // o.keepOrder: solo para pruebas
      room.board = 'M' + room.msz;
      room.totalMs = o.questionMs(st.secs);
      room.q = -1; room.qs = []; room.Qs = []; room.rounds = {};
      for (const uid of room.roster) { room.pts[uid] = 0; room.pairs[uid] = 0; room.streak[uid] = 0; room.afk[uid] = 0; }
      nextTurn(room, t, { first: true });
      return null;
    }

    /* ----- turnos ----- */
    function pickTurn(room, fromIdx, startK) {
      const ids = room.roster;
      const n = ids.length;
      for (let k = startK; k < startK + n * 2; k++) {
        const uid = ids[(((fromIdx + k) % n) + n) % n];
        const p = room.players.get(uid);
        if (!p || p.left) continue;
        if (!p.ws) { room.skipped.push({ uid, why: 'off' }); continue; }
        if ((room.afk[uid] || 0) >= 2) { room.skipped.push({ uid, why: 'afk' }); continue; }
        return uid;
      }
      return null;
    }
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
      room.up = [];
      room.last = null;
      room.phase = 'pick';
      room.endsAt = t + room.totalMs;
      room.nextAt = 0;
    }

    /* ----- jugadas ----- */
    function resolve(room, t) {
      const [a, b] = room.up;
      const uid = room.turn;
      const ok = pairOf(room, a) === pairOf(room, b);
      room.tries += 1;
      let gain = 0;
      if (ok) {
        room.streak[uid] = (room.streak[uid] || 0) + 1;
        gain = room.streak[uid];
        room.pts[uid] = (room.pts[uid] || 0) + gain;
        room.pairs[uid] = (room.pairs[uid] || 0) + 1;
        room.done.push(a, b);
        room.own[a] = uid; room.own[b] = uid;
      } else {
        room.streak[uid] = 0;
      }
      room.last = { uid, a, b, ok, pid: pairOf(room, a), gain, streak: room.streak[uid] };
      room.phase = 'show';
      room.endsAt = 0;
      room.nextAt = t + (ok ? MATCH_MS : MISS_MS);
    }

    /* Quien tiene el turno da vuelta una carta. n = número de turno que vio en pantalla. */
    function flip(room, p, n, idx, t) {
      if (room.phase !== 'pick' || p.uid !== room.turn || n !== room.turnN) return false;
      if (!Number.isInteger(idx) || idx < 0 || idx >= room.deck.length) return false;
      if (room.done.includes(idx) || room.up.includes(idx)) return false;
      room.afk[p.uid] = 0;
      room.up.push(idx);
      if (room.up.length === 2) resolve(room, t);
      return true;
    }

    /* Si se acabó el tiempo, el juego destapa al azar las cartas que falten. */
    function autoFlip(room, t) {
      const free = [];
      for (let i = 0; i < room.deck.length; i++) if (!room.done.includes(i) && !room.up.includes(i)) free.push(i);
      while (room.up.length < 2 && free.length) room.up.push(free.splice(rint(free.length), 1)[0]);
      if (room.up.length === 2) resolve(room, t);
    }

    function endShow(room, t) {
      const ok = room.last && room.last.ok;
      room.up = [];
      if (pairsLeft(room) <= 0) { finish(room); return; }
      nextTurn(room, t, { again: !!ok });
    }

    function order(room) {
      const seat = (uid) => room.roster.indexOf(uid);
      return room.roster.slice().sort((x, y) => (room.pts[y] || 0) - (room.pts[x] || 0) || (room.pairs[y] || 0) - (room.pairs[x] || 0) || seat(x) - seat(y));
    }
    function finish(room) {
      room.phase = 'final';
      room.endsAt = 0; room.nextAt = 0;
      room.up = [];
      room.winner = order(room)[0] || null;
    }

    /* ----- relojes y mensajes ----- */
    function step(room, t) {
      const act = room.players.get(room.turn);
      switch (room.phase) {
        case 'pick':
          if (!act || act.left) { nextTurn(room, t); return true; }
          if (!act.ws && t - act.offSince > o.offTurnMs) { nextTurn(room, t, { note: { uid: room.turn, why: 'off' } }); return true; }
          if (t >= room.endsAt) {
            room.afk[room.turn] = (room.afk[room.turn] || 0) + 1;
            autoFlip(room, t);
            return true;
          }
          return false;
        case 'show':
          if (t >= room.nextAt) { endShow(room, t); return true; }
          return false;
        default:
          return false;
      }
    }

    /* Quien jugó (o el anfitrión) salta la espera de las cartas destapadas. */
    function skipWait(room, p, isHost, m, t) {
      if (!isHost && p.uid !== room.turn) return false;
      if (room.phase === 'show' && m.n === room.turnN) { endShow(room, t); return true; }
      return false;
    }
    function end(room) {
      if (room.phase !== 'pick' && room.phase !== 'show') return false;
      room.ended = true;
      finish(room);
      return true;
    }
    function onAnswer() { /* la memoria no tiene preguntas */ }

    /* Lo que se agrega a la foto de la sala que ven los jugadores. Las cartas tapadas NO viajan. */
    function state(room, s, t) {
      s.mode = 'memoria';
      s.roster = room.roster;
      s.msz = room.msz;
      s.n = room.deck.length;
      s.turn = room.turn;
      s.turnN = room.turnN;
      s.pts = room.pts;
      s.pairs = room.pairs;
      s.streak = room.streak;
      s.up = room.up;
      s.done = room.done;
      s.own = room.own;
      s.left = pairsLeft(room);
      const cards = {};
      for (const i of room.up) cards[i] = Object.assign({ pid: pairOf(room, i), sd: sideOf(room, i) }, faceOf(room, i));
      for (const i of room.done) cards[i] = Object.assign({ pid: pairOf(room, i), sd: sideOf(room, i) }, faceOf(room, i));
      s.cards = cards;
      switch (room.phase) {
        case 'pick':
          s.leftMs = Math.max(0, room.endsAt - t);
          s.totalMs = room.totalMs;
          s.skipped = room.skipped;
          break;
        case 'show': {
          const L = room.last;
          const pr = BY_ID.get(L.pid);
          s.last = L.ok ? Object.assign({}, L, { th: pr.th, name: pr.b.k === 'tx' ? pr.b.x : pr.a.x, ref: pr.r, note: pr.e, verse: pr.th === 'v' ? pr.a.x : '' }) : L;
          s.nextMs = Math.max(0, room.nextAt - t);
          break;
        }
        case 'final':
          s.order = order(room);
          s.winner = room.winner;
          s.ended = room.ended;
          s.tries = room.tries;
          s.verse = SH.hashStr(room.seed) % SH.VERSES.length;
          break;
        default:
      }
      return s;
    }

    function shift() { /* los tiempos de la memoria se descuentan en quien guarda la foto (endsAt y nextAt) */ }

    return { reset, start, step, flip, skipWait, end, onAnswer, state, shift, order };
  }

  createMemoria.PAIRS = PAIRS;
  createMemoria.SIZES = SIZES;
  createMemoria.THEME_NAMES = THEME_NAMES;
  return createMemoria;
});
