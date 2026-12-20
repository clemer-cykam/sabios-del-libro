/*
 * Sabios del Libro · cliente (versión abierta).
 *
 * Modo en línea: el servidor (server.js) es el árbitro. Este archivo solo pide cosas
 * («crear sala», «responder la opción 2») y pinta el estado que el servidor envía por WebSocket.
 * La conexión se recupera sola; la identidad de cada pestaña es un código aleatorio guardado en
 * sessionStorage, así recargar la página no te saca de la partida.
 *
 * Modo local: 1 a 4 jugadores por turnos en el mismo dispositivo. No necesita servidor.
 */
(function () {
  'use strict';

  const SH = window.createShared(window.QUESTIONS || []);
  const { ALL_CATS, CATS, AVATARS, MAX_PLAYERS, VERSES, roman, clamp, avatarOf } = SH;
  const PROTOCOL = 2;

  /* ================= utilidades ================= */
  const app = document.getElementById('app');

  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    if (props) {
      for (const [k, v] of Object.entries(props)) {
        if (v == null || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k === 'text') el.textContent = v;
        else if (k === 'style') el.style.cssText = v; // vía CSSOM: permitido por la política de seguridad
        else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
        else el.setAttribute(k, v === true ? '' : v);
      }
    }
    for (const kid of kids.flat(Infinity)) {
      if (kid == null || kid === false) continue;
      el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    }
    return el;
  }

  let toastTimer = 0;
  function toast(msg) {
    const t = document.getElementById('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 4500);
  }
  async function copyText(text, okMsg) {
    try { await navigator.clipboard.writeText(text); toast(okMsg || 'Copiado.'); return; } catch (e) { /* probar el método antiguo */ }
    try {
      const ta = h('textarea', { 'aria-hidden': 'true', style: 'position:fixed;top:0;left:0;opacity:0' });
      ta.value = text;
      document.body.append(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      if (ok) { toast(okMsg || 'Copiado.'); return; }
    } catch (e) { /* seguir */ }
    toast('No se pudo copiar. Cópialo a mano: ' + text);
  }
  const inviteUrl = (code) => location.origin + location.pathname + '#' + code;

  const finePointer = !!(window.matchMedia && window.matchMedia('(pointer: fine)').matches);

  /* ================= estado ================= */
  const S = {
    prof: { nick: '', av: 'david' },
    screen: 'home', // 'home' | 'lsetup'
    view: null,
    current: null,
    local: null,
    draft: { count: 2, settings: SH.defaultSettings() },
    inviteCode: '', // código leído del enlace (#ABCDE)
  };
  /* Estado de la sala en línea: la última foto que mandó el servidor. */
  const On = { snap: null, endsAt: 0, nextAt: 0, pending: null, kickedAt: 0, leavePending: false };

  function loadProf() {
    try {
      const j = JSON.parse(localStorage.getItem('sdl.prof') || '{}');
      if (typeof j.nick === 'string') S.prof.nick = j.nick.slice(0, 16);
      if (AVATARS.some((a) => a.k === j.av)) S.prof.av = j.av;
    } catch (e) { /* sin almacenamiento: no pasa nada */ }
  }
  function saveProf() {
    try { localStorage.setItem('sdl.prof', JSON.stringify(S.prof)); } catch (e) { /* ignorar */ }
  }
  const nickName = () => (S.prof.nick || '').trim() || avatarOf(S.prof.av).n;

  /* Identidad de esta pestaña ante el servidor: secreta y distinta en cada pestaña. */
  function makePid() {
    let pid = '';
    try { pid = sessionStorage.getItem('sdl.pid') || ''; } catch (e) { /* ignorar */ }
    if (!/^[a-f0-9]{24}$/.test(pid)) {
      const a = new Uint8Array(12);
      window.crypto.getRandomValues(a);
      pid = Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
      try { sessionStorage.setItem('sdl.pid', pid); } catch (e) { /* ignorar */ }
    }
    return pid;
  }

  /* ================= conexión con el servidor ================= */
  const Net = {
    ws: null, status: 'connecting', // connecting | open | reconnecting | replaced | old | nofile
    everOpen: false, tries: 0, startedAt: Date.now(),
    retryT: 0, pingT: 0, deadT: 0, rx: 0, rtt: 0, rid: 0, waiters: new Map(), pid: '',
  };
  const isOpen = () => Net.status === 'open' && !!Net.ws && Net.ws.readyState === 1;
  const wsUrl = () => (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws';

  function rawSend(obj) { if (Net.ws && Net.ws.readyState === 1) Net.ws.send(JSON.stringify(obj)); }
  function send(obj) {
    if (!isOpen()) return false;
    Net.ws.send(JSON.stringify(obj));
    return true;
  }
  /* Petición con respuesta: se resuelve con el estado de la sala o se rechaza con el mensaje de error. */
  function request(msg, ms) {
    return new Promise((resolve, reject) => {
      if (!isOpen()) { reject(new Error('Sin conexión con el servidor. Espera un momento y vuelve a intentarlo.')); return; }
      const rid = ++Net.rid;
      const timer = setTimeout(() => { Net.waiters.delete(rid); reject(new Error('El servidor tardó demasiado en responder.')); }, ms || 8000);
      Net.waiters.set(rid, {
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      });
      Net.ws.send(JSON.stringify({ ...msg, rid }));
    });
  }
  function settle(rid, m) {
    const w = Net.waiters.get(rid);
    if (!w) return false;
    Net.waiters.delete(rid);
    if (m.t === 'error') w.reject(new Error(m.msg || 'No se pudo completar la acción.')); else w.resolve(m);
    return true;
  }

  function netConnect() {
    clearTimeout(Net.retryT);
    if (Net.status === 'replaced' || Net.status === 'old') return;
    if (Net.ws && Net.ws.readyState <= 1) return;
    if (location.protocol === 'file:') { Net.status = 'nofile'; refresh(); return; }
    let ws;
    try { ws = new WebSocket(wsUrl()); } catch (e) { netRetry(); return; }
    Net.ws = ws;
    Net.status = Net.everOpen ? 'reconnecting' : 'connecting';
    ws.onopen = () => { if (Net.ws === ws) { Net.rx = Date.now(); rawSend({ t: 'hello', v: PROTOCOL, pid: Net.pid }); } };
    ws.onmessage = (ev) => { if (Net.ws === ws) { Net.rx = Date.now(); onNetMessage(ev.data); } };
    ws.onclose = () => { if (Net.ws === ws) netLost(); };
    ws.onerror = () => { /* el cierre posterior se encarga */ };
    refresh();
  }
  function netRetry() {
    clearTimeout(Net.retryT);
    const wait = Math.min(10000, 500 * 2 ** Math.min(Net.tries, 5));
    Net.tries++;
    Net.retryT = setTimeout(netConnect, wait * (0.8 + Math.random() * 0.4));
  }
  function netLost() {
    clearInterval(Net.pingT);
    clearTimeout(Net.deadT);
    const ws = Net.ws;
    Net.ws = null;
    if (ws) { ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null; try { ws.close(); } catch (e) { /* ya cerrada */ } }
    for (const w of [...Net.waiters.values()]) w.reject(new Error('Se perdió la conexión. Inténtalo de nuevo.'));
    Net.waiters.clear();
    if (Net.status !== 'replaced' && Net.status !== 'old') {
      Net.status = Net.everOpen ? 'reconnecting' : 'connecting';
      netRetry();
    }
    refresh();
  }
  function sendPing(deadAfter) {
    if (!isOpen()) return;
    rawSend({ t: 'ping', ts: Date.now() });
    clearTimeout(Net.deadT);
    const limit = deadAfter || 8000;
    Net.deadT = setTimeout(() => { if (Net.ws && Date.now() - Net.rx > limit - 500) netLost(); }, limit);
  }
  /* Al volver a la pestaña o recuperar la red: reconectar ya, o comprobar que la conexión sigue viva. */
  function netWake() {
    if (Net.status === 'replaced' || Net.status === 'old') return;
    if (!Net.ws) { Net.tries = 0; netConnect(); return; }
    if (isOpen()) sendPing(4000);
  }

  function onNetMessage(data) {
    let m;
    try { m = JSON.parse(data); } catch (e) { return; }
    switch (m.t) {
      case 'hello':
        if (m.v !== PROTOCOL) { Net.status = 'old'; netLost(); return; }
        Net.status = 'open'; Net.everOpen = true; Net.tries = 0;
        clearInterval(Net.pingT);
        Net.pingT = setInterval(() => sendPing(), 15000);
        sendPing();
        break;
      case 'room': applyRoom(m); break;
      case 'none': applyNone(m); break;
      case 'error':
        if (!(m.rid !== undefined && settle(m.rid, m))) { toast(m.msg || 'Algo salió mal.'); On.pending = null; }
        break;
      case 'kicked': On.kickedAt = Date.now(); toast('El anfitrión te quitó de la sala.'); break;
      case 'replaced': Net.status = 'replaced'; netLost(); return;
      case 'pong': {
        clearTimeout(Net.deadT);
        const r = Date.now() - m.ts;
        if (m.ts > 0 && r >= 0 && r < 20000) Net.rtt = Net.rtt ? Net.rtt * 0.7 + r * 0.3 : r;
        break;
      }
      default:
    }
    refresh();
  }

  function applyRoom(m) {
    if (On.leavePending) { // pediste salir sin conexión: se cumple ahora
      On.leavePending = false;
      rawSend({ t: 'leave' });
      return;
    }
    const prev = On.snap;
    const t = Date.now();
    const lat = Math.min(Net.rtt / 2, 1500); // el mensaje tardó en llegar: se descuenta del reloj
    On.snap = m;
    On.endsAt = m.phase === 'question' || m.phase === 'roll' || m.phase === 'pick' ? t + m.leftMs - lat : 0;
    On.nextAt = m.phase === 'reveal' || m.phase === 'move' || m.phase === 'event' || m.phase === 'level' || m.phase === 'show' ? t + m.nextMs - lat : 0;
    if (!prev || prev.code !== m.code) {
      S.inviteCode = '';
      try { history.replaceState(null, '', '#' + m.code); } catch (e) { /* ignorar */ }
    }
    if (m.rid !== undefined) settle(m.rid, m);
  }
  function applyNone(m) {
    const had = !!On.snap;
    On.snap = null;
    On.pending = null;
    try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* ignorar */ }
    if (m.rid !== undefined && settle(m.rid, m)) return;
    if (had && Date.now() - On.kickedAt > 2000) {
      toast(m.why === 'closed' ? 'La sala se cerró.' : 'La sala ya no existe. Puede que el servidor se haya reiniciado.');
    }
  }

  /* ----- acciones ----- */
  function leaveRoom() {
    if (!send({ t: 'leave' })) On.leavePending = true;
    On.snap = null;
    On.pending = null;
    S.screen = 'home';
    S.inviteCode = '';
    try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* ignorar */ }
    refresh();
  }
  const isHost = () => !!(On.snap && On.snap.host === On.snap.you);
  const rosterIds = () => (!On.snap ? [] : On.snap.phase === 'lobby' ? On.snap.order : On.snap.roster);
  function hostDo(msg) { if (!send(msg)) toast('Sin conexión. Espera un momento y vuelve a intentarlo.'); }

  /* fuente de datos para la vista de partida (en línea) */
  const onlineSrc = {
    kind: 'online',
    game() {
      const s = On.snap;
      return {
        phase: s.phase, q: s.q, total: s.total, settings: s.settings, code: s.code, k: s.phase + ':' + s.q,
        Q: s.Q || null, res: s.res || null, totals: s.totals || {}, verse: s.verse || 0,
        endsAt: On.endsAt, nextAt: On.nextAt, totalMs: s.totalMs || s.settings.secs * 1000,
      };
    },
    players() {
      const s = On.snap;
      return rosterIds().map((id, i) => {
        const p = s.players[id] || {};
        return { id, seat: i, name: p.name || 'Jugador', av: p.av || 'david', left: !!p.left, off: !!p.off };
      });
    },
    me() {
      const s = On.snap;
      if (!s || !s.roster || !s.roster.includes(s.you)) return null;
      const p = s.players[s.you];
      return p && !p.left ? s.you : null;
    },
    answered() { return new Set((On.snap && On.snap.answered) || []); },
    choice(q) {
      const s = On.snap;
      if (s.q === q && s.mine !== null && s.mine !== undefined) return s.mine;
      return On.pending && On.pending.q === q ? On.pending.c : undefined;
    },
    pick(c) {
      const q = On.snap.q;
      if (!send({ t: 'answer', q, c })) { toast('Sin conexión. Tu respuesta no se envió; espera a que vuelva.'); return; }
      On.pending = { q, c };
    },
    connected() { return isOpen(); },
    canAdvance() { return isHost(); },
    advance() { hostDo({ t: 'next', q: On.snap.q }); },
    exit: leaveRoom,
    canRematch() { return isHost(); },
    rematch() { hostDo({ t: 'rematch' }); },
  };

  /* ================= motor local (mismo dispositivo) ================= */
  function startLocal(players, settings) {
    const seed = Math.random().toString(36).slice(2, 10);
    const qs = SH.pickQuestions(settings, seed);
    if (!qs.length) { toast('No hay preguntas con esos filtros.'); return; }
    S.local = {
      players, settings: { ...settings, cats: settings.cats.slice() }, seed, qs, Qs: [], q: 0, turn: 0,
      phase: players.length > 1 ? 'pass' : 'question', answers: {}, rounds: {}, seenAt: Date.now(),
    };
    refresh();
  }
  const localQ = (L, q) => L.Qs[q] || (L.Qs[q] = SH.buildQ(L.seed, q, L.qs[q]));
  const localIds = (L) => L.players.map((_, i) => String(i));
  const localSrc = {
    kind: 'local',
    game() {
      const L = S.local;
      const totalMs = L.settings.secs * 1000;
      const g = {
        phase: L.phase, q: L.q, total: L.qs.length, settings: L.settings, code: '', turn: L.turn,
        k: `${L.phase}:${L.q}:${L.turn}`, totals: SH.totalsFrom(L.rounds, localIds(L)), res: null, Q: null,
        verse: SH.hashStr(L.seed) % VERSES.length, endsAt: L.seenAt + totalMs, nextAt: 0, totalMs,
      };
      if (L.phase === 'question' || L.phase === 'reveal') g.Q = localQ(L, L.q);
      if (L.phase === 'reveal') g.res = L.rounds[L.q].res;
      return g;
    },
    players() { return S.local.players.map((p, i) => ({ id: String(i), seat: i, name: p.name, av: p.av })); },
    me() { return S.local.phase === 'question' ? String(S.local.turn) : null; },
    answered(q) { return new Set(Object.keys(S.local.answers[q] || {})); },
    choice() { return undefined; },
    pick(c, ms) {
      const L = S.local;
      if (!L.answers[L.q]) L.answers[L.q] = {};
      L.answers[L.q][L.turn] = { c, ms };
      if (L.turn + 1 < L.players.length) { L.turn++; L.phase = 'pass'; }
      else {
        const prev = L.rounds[L.q - 1] && L.rounds[L.q - 1].res;
        L.rounds[L.q] = { res: SH.scoreRound(localQ(L, L.q), L.settings.secs * 1000, localIds(L), (id) => L.answers[L.q] && L.answers[L.q][id], prev) };
        L.phase = 'reveal';
      }
      L.seenAt = Date.now();
      refresh();
    },
    ready() { S.local.phase = 'question'; S.local.seenAt = Date.now(); refresh(); },
    connected() { return true; },
    canAdvance() { return true; },
    advance() {
      const L = S.local;
      if (L.phase !== 'reveal') return;
      if (L.q + 1 >= L.qs.length) L.phase = 'final';
      else { L.q++; L.turn = 0; L.phase = L.players.length > 1 ? 'pass' : 'question'; }
      L.seenAt = Date.now();
      refresh();
    },
    exit() { S.local = null; S.screen = 'home'; refresh(); },
    canRematch() { return true; },
    rematch() { const L = S.local; startLocal(L.players, L.settings); },
  };

  /* ================= vistas ================= */

  /* ----- ajustes de partida (sala y modo local) ----- */
  function SettingsPanel(onChange, config) {
    const withModes = !!(config && config.modes); // solo la sala en línea ofrece el Progreso del Peregrino
    const state = { st: null, editable: false };
    const groups = {};
    const segEls = {};
    function seg(key, label, choices) {
      const btns = choices.map((o) => h('button', {
        type: 'button', class: 'pill', 'aria-pressed': 'false',
        onclick: () => { if (state.editable) onChange({ [key]: o.v }); },
      }, o.t));
      groups[key] = { opts: choices, btns };
      segEls[key] = h('fieldset', { class: 'seg' }, h('legend', { class: 'legend' }, label), h('div', { class: 'opts-row' }, btns));
      return segEls[key];
    }
    const catBtns = ALL_CATS.map((k) => h('button', {
      type: 'button', class: 'pill', 'aria-pressed': 'true',
      onclick: () => {
        if (!state.editable) return;
        const cur = new Set(state.st.cats);
        if (cur.has(k)) { if (cur.size > 1) cur.delete(k); } else cur.add(k);
        onChange({ cats: ALL_CATS.filter((c) => cur.has(c)) });
      },
    }, CATS[k]));
    const catsBox = h('fieldset', { class: 'seg' }, h('legend', { class: 'legend' }, 'Temas'), h('div', { class: 'opts-row' }, catBtns));
    const note = h('p', { class: 'note pool-note', 'aria-live': 'polite' });
    const modeNote = h('p', { class: 'note mode-note', 'aria-live': 'polite' }); // para que quien no elige también oiga el cambio de modo
    const el = h('div', { class: 'settings' },
      withModes ? seg('mode', 'Modo de juego', [{ v: 'quiz', t: 'Trivia clásica' }, { v: 'camino', t: 'Progreso del Peregrino' }, { v: 'memoria', t: 'Memoria bíblica' }]) : null,
      withModes ? modeNote : null,
      seg('lv', 'Partida', [{ v: 5, t: 'Por niveles · 5' }, { v: 3, t: 'Jornada corta · 3' }, { v: 0, t: 'Un solo tablero' }]),
      seg('len', 'Largo del camino', [{ v: 24, t: 'Corto · 24' }, { v: 36, t: 'Normal · 36' }, { v: 48, t: 'Largo · 48' }, { v: 100, t: 'Épico · 100' }]),
      seg('msz', 'Cartas', [{ v: 1, t: 'Fácil · 12 imágenes' }, { v: 2, t: 'Medio · 16 imagen y texto' }, { v: 3, t: 'Difícil · 24 los tres temas' }]),
      seg('rounds', 'Preguntas', SH.ROUNDS.map((n) => ({ v: n, t: String(n) }))),
      seg('secs', 'Tiempo por pregunta', SH.SECS.map((n) => ({ v: n, t: n + ' s' }))),
      seg('level', 'Nivel', [{ v: 'all', t: 'Todos' }, { v: 'easy', t: 'Fácil' }, { v: 'hard', t: 'Difícil' }]),
      catsBox,
      note);
    function set(st, editable, pool) {
      state.st = st; state.editable = editable;
      for (const [key, g] of Object.entries(groups)) {
        g.opts.forEach((o, i) => { g.btns[i].setAttribute('aria-pressed', String(st[key] === o.v)); g.btns[i].disabled = !editable; });
      }
      catBtns.forEach((b, i) => { b.setAttribute('aria-pressed', String(st.cats.includes(ALL_CATS[i]))); b.disabled = !editable; });
      const n = pool === undefined ? SH.poolFor(st).length : pool;
      const camino = withModes && st.mode === 'camino';
      const niveles = camino && st.lv > 0;
      segEls.lv.hidden = !camino;
      segEls.len.hidden = !camino || niveles;
      const memoria = withModes && st.mode === 'memoria';
      segEls.msz.hidden = !memoria;
      segEls.level.hidden = niveles || memoria;
      segEls.rounds.hidden = camino || memoria;
      catsBox.hidden = memoria;
      segEls.secs.querySelector('legend').textContent = memoria ? 'Tiempo por turno' : 'Tiempo por pregunta';
      modeNote.textContent = memoria
        ? 'Por turnos, destapa dos cartas: si son pareja te las quedas y sigues; cada pareja seguida vale una estrella más. La dificultad cambia las cartas: Fácil, solo imágenes; Medio, imagen y su nombre; Difícil, también versículos con su cita.'
        : niveles
        ? `Cada nivel es un tablero de 35 casillas con su paisaje y su dificultad: de fácil a muy difícil${st.lv === 3 ? ' (jornada corta: tres niveles)' : ''}. Quien cruza primero la puerta gana 3 estrellas y cada acierto suma 1. Al final, el premio: gozo en el Señor.`
        : camino
        ? 'Cada jugador mueve su ficha tirando el dado hacia la Ciudad Celestial. Las casillas son preguntas bíblicas, y los lugares de «El Progreso del Peregrino» traen premios y estorbos.'
        : 'Todos responden la misma pregunta a la vez; gana quien suma más puntos.';
      if (memoria) {
        note.textContent = st.msz === 1 ? 'Seis parejas de dibujos iguales, de escenas bíblicas y del Peregrino.' : st.msz === 3 ? 'Doce parejas: dibujos con su nombre y versículos con su cita.' : 'Ocho parejas: cada dibujo con su nombre.';
      } else if (camino) {
        note.textContent = n === 0 ? 'No hay preguntas con estos filtros.'
          : n < 30 ? `Con estos filtros hay solo ${n} preguntas: algunas se repetirán.`
          : `${n} preguntas disponibles con estos filtros. Cada casilla de pregunta saca una al azar.`;
      } else {
        note.textContent = n === 0 ? 'No hay preguntas con estos filtros.'
          : n < st.rounds ? `Con estos filtros hay ${n} preguntas: se jugarán ${n}.`
          : `${n} preguntas disponibles con estos filtros.`;
      }
    }
    return { el, set };
  }

  /* ----- estado de la conexión, en palabras ----- */
  function netInfo() {
    switch (Net.status) {
      case 'open': return { text: 'Listo para jugar en línea con hasta 4 jugadores.', cls: 'ok' };
      case 'connecting':
        return { text: Date.now() - Net.startedAt > 5000 ? 'El servidor está despertando. Puede tardar hasta un minuto…' : 'Conectando con el servidor…', cls: '' };
      case 'reconnecting': return { text: 'Se perdió la conexión con el servidor. Reintentando…', cls: 'warn' };
      case 'old': return { text: 'Hay una versión nueva del juego. Recarga la página para seguir jugando.', cls: 'warn' };
      case 'nofile': return { text: 'Abre el juego desde la dirección del servidor (por ejemplo http://localhost:3000), no como un archivo.', cls: 'warn' };
      default: return { text: '', cls: '' };
    }
  }

  /* ----- inicio ----- */
  function HomeView() {
    const nick = h('input', {
      id: 'nick', class: 'text', type: 'text', maxlength: '16', autocomplete: 'off', value: S.prof.nick,
      placeholder: 'Tu nombre en la partida', 'aria-label': 'Tu nombre en la partida',
      oninput: (e) => { S.prof.nick = e.target.value.slice(0, 16); saveProf(); },
    });
    const avBtns = AVATARS.map((a) => h('button', {
      type: 'button', class: 'av', 'aria-pressed': 'false', 'data-k': a.k,
      onclick: () => { S.prof.av = a.k; saveProf(); paintAv(); },
    }, h('span', { class: 'em', 'aria-hidden': 'true' }, a.e), a.n));
    function paintAv() { avBtns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.k === S.prof.av))); }
    paintAv();

    const status = h('p', { class: 'status', role: 'status' });
    const invite = h('p', { class: 'invite', hidden: true });
    let busy = false;
    async function run(fn) {
      if (busy) return;
      busy = true; update();
      try { await fn(); } catch (e) { toast((e && e.message) || 'Algo salió mal. Inténtalo otra vez.'); }
      busy = false; update();
    }
    const createBtn = h('button', {
      id: 'create', class: 'btn primary', type: 'button',
      onclick: () => run(() => request({ t: 'create', name: nickName(), av: S.prof.av })),
    }, 'Crear sala');
    const codeIn = h('input', {
      id: 'code', class: 'text code-input', type: 'text', maxlength: '5', autocomplete: 'off', autocapitalize: 'characters',
      placeholder: 'CÓDIGO', 'aria-label': 'Código de la sala', value: S.inviteCode,
      oninput: (e) => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); update(); },
      onkeydown: (e) => { if (e.key === 'Enter' && !joinBtn.disabled) joinBtn.click(); },
    });
    const joinBtn = h('button', {
      id: 'join', class: 'btn', type: 'button',
      onclick: () => run(() => request({ t: 'join', code: codeIn.value, name: nickName(), av: S.prof.av })),
    }, 'Entrar');

    function update() {
      const info = netInfo();
      status.className = 'status ' + info.cls;
      if (status.textContent !== info.text) status.textContent = info.text;
      const ok = Net.status === 'open';
      createBtn.disabled = !ok || busy;
      joinBtn.disabled = !ok || busy || codeIn.value.length !== 5;
      const invited = !!S.inviteCode && codeIn.value === S.inviteCode;
      invite.hidden = !invited;
      if (invited) invite.textContent = `Te invitaron a la sala ${S.inviteCode}. Elige tu nombre y personaje, y toca «Entrar».`;
      joinBtn.classList.toggle('primary', invited);
      createBtn.classList.toggle('primary', !invited);
    }

    const el = h('div', { class: 'home' },
      h('div', { class: 'top' }, h('span', { class: 'mark' }, 'Sabios del Libro'), h('span', { class: 'sub' }, 'Juego bíblico')),
      h('header', { class: 'hero' },
        h('p', { class: 'eyebrow' }, 'Juego bíblico · de 1 a 4 jugadores'),
        h('h1', null, 'Sabios del ', h('span', null, 'Libro')),
        h('p', { class: 'lede' }, 'Responde preguntas de la Biblia contra tus amigos: todos contestan a la vez y gana quien más acierta. O recorran juntos el Progreso del Peregrino, tirando el dado: cada casilla es una pregunta.')),
      h('div', { class: 'entry' },
        h('section', { class: 'card profile' },
          h('h2', null, 'Tu jugador'),
          h('div', { class: 'field' }, h('label', { for: 'nick' }, 'Nombre'), nick),
          h('div', { class: 'field' }, h('span', { class: 'legend' }, 'Personaje'), h('div', { class: 'avs' }, avBtns))),
        h('section', { class: 'card online' },
          h('h2', null, 'Jugar en línea'),
          status,
          invite,
          h('div', { class: 'row' }, createBtn, h('span', { class: 'hint' }, 'Tú serás el anfitrión y compartes el enlace.')),
          h('div', { class: 'field' }, h('label', { for: 'code' }, 'Entrar con un código'), h('div', { class: 'row' }, codeIn, joinBtn))),
        h('section', { class: 'card local' },
          h('h2', null, 'En este dispositivo'),
          h('p', { class: 'hint' }, 'Trivia clásica para hasta 4 jugadores por turnos, pasándose el teléfono, o practica tú solo. No necesita conexión.'),
          h('button', { class: 'btn', type: 'button', onclick: () => { S.screen = 'lsetup'; refresh(); } }, 'Jugar aquí'))),
      h('section', { class: 'rules' },
        h('p', null, h('strong', null, 'Puntos (trivia clásica). '), 'Cada acierto vale 100. Sumas hasta 50 más por responder rápido y 10 extra por cada acierto seguido, hasta 30.'),
        h('p', null, h('strong', null, 'Progreso del Peregrino. '), 'Solo en línea. Tiras el dado y avanzas; si caes en una casilla de pregunta y aciertas, te quedas, y si fallas, vuelves. Son cinco niveles, del más fácil al más difícil: quien cruza primero la puerta gana 3 estrellas y cada acierto suma 1. Al final, el premio: gozo en el Señor. Lo eliges al crear la sala.'),
        h('p', null, h('strong', null, 'Memoria bíblica. '), 'Solo en línea. Cartas boca abajo. Por turnos destapas dos: si son pareja te las quedas, ves su nota y sigues jugando. Cada pareja seguida vale una estrella más que la anterior. En Fácil solo hay imágenes iguales; en Medio, cada dibujo con su nombre; en Difícil se suman los versículos con su cita.'),
        h('p', null, h('strong', null, 'Jugar en línea. '), 'Crea una sala y envía el enlace por WhatsApp o donde quieras. No hace falta cuenta ni descargar nada: cada quien entra desde su navegador.')));

    return { el, update, tick: update };
  }

  /* ----- configuración del modo local ----- */
  function LocalSetupView() {
    const d = S.draft;
    const panel = SettingsPanel((patch) => { d.settings = SH.normalizeSettings(d.settings, patch); panel.set(d.settings, true); });
    const countBtns = [1, 2, 3, 4].map((n) => h('button', {
      type: 'button', class: 'pill', 'aria-pressed': 'false',
      onclick: () => { d.count = n; paint(); },
    }, n === 1 ? '1 (práctica)' : String(n)));
    const nameRows = [0, 1, 2, 3].map((i) => h('div', { class: 'field' },
      h('label', { for: 'ln' + i }, 'Jugador ' + (i + 1)),
      h('input', { id: 'ln' + i, class: 'text', type: 'text', maxlength: '16', autocomplete: 'off', placeholder: AVATARS[i].n })));
    function paint() {
      countBtns.forEach((b, i) => b.setAttribute('aria-pressed', String(d.count === i + 1)));
      nameRows.forEach((r, i) => { r.hidden = i >= d.count; });
    }
    paint(); panel.set(d.settings, true);
    const start = h('button', {
      id: 'lstart', class: 'btn primary', type: 'button',
      onclick: () => {
        const players = [];
        for (let i = 0; i < d.count; i++) {
          const v = nameRows[i].querySelector('input').value.trim();
          players.push({ name: v || AVATARS[i].n, av: AVATARS[i].k });
        }
        startLocal(players, d.settings);
      },
    }, 'Comenzar');
    const el = h('div', { class: 'home' },
      h('div', { class: 'top' }, h('span', { class: 'mark' }, 'Sabios del Libro'), h('span', { class: 'sub' }, 'En este dispositivo')),
      h('div', { class: 'entry' },
        h('section', { class: 'card online' },
          h('h2', null, '¿Cuántos juegan?'),
          h('div', { class: 'opts-row row' }, countBtns),
          nameRows,
          h('p', { class: 'hint' }, 'Cada quien responde en su turno. Pasen el dispositivo cuando se les indique.')),
        h('section', { class: 'card local' }, h('h2', null, 'Partida'), panel.el)),
      h('div', { class: 'row', style: 'margin-top:18px' }, start,
        h('button', { class: 'btn quiet', type: 'button', onclick: () => { S.screen = 'home'; refresh(); } }, 'Volver')));
    return { el, update() {} };
  }

  /* ----- sala de espera ----- */
  function LobbyView() {
    const seatEls = [0, 1, 2, 3].map((i) => {
      const kick = h('button', { class: 'btn small quiet kick', type: 'button', onclick: () => hostDo({ t: 'kick', uid: seat.dataset.id }) }, 'Quitar');
      const tok = h('span', { class: 'tok', 'aria-hidden': 'true' });
      const nm = h('span', { class: 'nm' });
      const sn = h('span', { class: 'sn' }, 'Jugador ' + (i + 1));
      const tag = h('span', { class: 'tag' }, 'Anfitrión');
      const off = h('span', { class: 'off' }, 'Sin conexión');
      const empty = h('span', { class: 'em-t' }, 'Esperando jugador…');
      const seat = h('li', { class: 'seat empty', style: `--c:var(--seat${i})` }, tok, nm, sn, tag, off, empty, kick);
      return { seat, kick, tok, nm, sn, tag, off, empty };
    });
    const panel = SettingsPanel((patch) => hostDo({ t: 'settings', patch }), { modes: true });
    const info = h('p', { class: 'status', role: 'status' });
    const startBtn = h('button', { id: 'start', class: 'btn primary', type: 'button', onclick: () => hostDo({ t: 'start' }) }, 'Comenzar partida');
    const leaveBtn = h('button', { id: 'leave', class: 'btn quiet', type: 'button', onclick: () => leaveRoom() }, 'Salir de la sala');
    const copyBtn = h('button', { id: 'copylink', class: 'btn small', type: 'button', onclick: () => copyText(inviteUrl(On.snap.code), 'Enlace copiado. Pégalo en tu chat.') }, 'Copiar enlace');
    const waBtn = h('a', { id: 'wa', class: 'btn small', target: '_blank', rel: 'noopener noreferrer', href: 'https://wa.me/' }, 'Enviar por WhatsApp');
    const linkLine = h('p', { class: 'linkline' });
    const codeEl = h('div', { class: 'roomcode', 'aria-label': 'Código de la sala' });
    let lastCode = '';
    const el = h('div', { class: 'lobby' },
      h('div', { class: 'top' }, h('span', { class: 'mark' }, 'Sabios del Libro'), h('span', { class: 'sub' }, 'Sala de espera')),
      h('div', { class: 'lobby-head' }, codeEl,
        h('div', { class: 'field' },
          h('p', null, 'Invita a tus amigos con este enlace. Al abrirlo solo tienen que elegir su nombre y tocar «Entrar».'),
          h('div', { class: 'share' }, copyBtn, waBtn),
          linkLine)),
      h('ol', { class: 'seats', 'aria-label': 'Jugadores' }, seatEls.map((s) => s.seat)),
      h('section', { class: 'card' }, h('h2', null, 'Partida'), panel.el),
      info,
      h('div', { class: 'actions' }, startBtn, leaveBtn));

    function update() {
      const s = On.snap; if (!s) return;
      const me = s.you;
      const host = s.host === me;
      codeEl.textContent = s.code;
      if (s.code !== lastCode) {
        lastCode = s.code;
        const url = inviteUrl(s.code);
        linkLine.textContent = url;
        waBtn.setAttribute('href', 'https://wa.me/?text=' + encodeURIComponent(`Te invito a jugar Sabios del Libro, un juego bíblico. Entra a la sala ${s.code}: ${url}`));
      }
      const list = s.order.map((id) => ({ id, ...s.players[id] }));
      seatEls.forEach((e, i) => {
        const p = list[i];
        e.seat.classList.toggle('full', !!p);
        e.seat.classList.toggle('empty', !p);
        e.tok.hidden = !p; e.nm.hidden = !p; e.tag.hidden = !(p && p.id === s.host);
        e.off.hidden = !(p && p.off);
        e.empty.hidden = !!p;
        e.kick.hidden = !(p && host && p.id !== me);
        if (p) {
          e.seat.dataset.id = p.id;
          e.tok.textContent = avatarOf(p.av).e;
          e.tok.style.cssText = `--c:var(--seat${i})`;
          e.nm.textContent = p.name + (p.id === me ? ' (tú)' : '');
        } else delete e.seat.dataset.id;
      });
      panel.set(s.settings, host, s.pool);
      startBtn.hidden = !host;
      startBtn.disabled = !isOpen() || list.length === 0;
      startBtn.textContent = list.length < 2 ? 'Comenzar (jugarás solo)' : `Comenzar con ${list.length} jugadores`;
      const hostName = (s.players[s.host] || {}).name || 'El anfitrión';
      if (!isOpen()) info.textContent = 'Sin conexión. Reconectando…';
      else if (host) info.textContent = list.length < 2 ? 'Espera a tus amigos o comienza para practicar.' : 'Cuando todos estén, toca «Comenzar».';
      else info.textContent = `Esperando a que ${hostName} comience la partida…`;
    }
    return { el, update };
  }

  /* ----- partida (en línea y local) ----- */
  function PlayView(src) {
    const codeTag = h('span', { class: 'codetag' });
    const roundMark = h('span', { class: 'roundmark' });
    const pips = h('div', { class: 'pips', 'aria-hidden': 'true' });
    const seals = h('ol', { class: 'seals', 'aria-label': 'Marcador' });
    const stage = h('div', { class: 'stage' });
    const foot = h('div', { class: 'foot' });
    const el = h('section', { class: 'play' },
      h('div', { class: 'bar' }, h('div', { class: 'bar-top' }, codeTag, roundMark), pips), seals, stage, foot);

    let key = null, st = {}, ft = {};

    function update() {
      const g = src.game();
      if (!g) return;
      const players = src.players();
      if (g.k !== key) { key = g.k; build(g, players); }
      patchAll(g, players);
    }
    function tick() {
      const g = src.game();
      if (!g || g.k !== key) return;
      if (g.phase === 'question') patchTimer(g);
      patchFoot(g);
    }

    /* --- construcción por fase (una vez por pregunta/fase) --- */
    function build(g, players) {
      codeTag.textContent = src.kind === 'online' ? g.code : 'Mismo dispositivo';
      roundMark.textContent = g.phase === 'final' ? 'Fin de la partida' : `Ronda ${g.q + 1} de ${g.total}`;
      pips.replaceChildren(...Array.from({ length: g.total }, (_, i) => h('i', {
        class: g.phase === 'final' || i < g.q || (g.phase === 'reveal' && i === g.q) ? 'done' : i === g.q ? 'now' : '',
      })));
      st = {};
      if (g.phase === 'pass') buildPass(g, players);
      else if (g.phase === 'question') buildQuestion(g);
      else if (g.phase === 'reveal') buildReveal(g, players);
      else buildFinal(g, players);
      buildFoot(g);
    }

    function buildPass(g, players) {
      const p = players[g.turn];
      stage.replaceChildren(h('article', { class: 'leaf enter' },
        h('div', { class: 'pass' },
          h('span', { class: 'tok', style: `--c:var(--seat${p.seat})`, 'aria-hidden': 'true' }, avatarOf(p.av).e),
          h('h2', null, 'Turno de ' + p.name),
          h('p', { class: 'lede' }, 'Pasa el dispositivo. Toca el botón cuando estés listo; los demás no deberían ver la pregunta.'),
          h('button', { id: 'ready', class: 'btn primary', type: 'button', onclick: () => src.ready() }, 'Estoy listo'))));
    }

    function buildQuestion(g) {
      const Qd = g.Q;
      const optBtns = Qd.opts.map((t, i) => h('button', { class: 'opt', type: 'button', onclick: () => onPick(i) },
        h('span', { class: 'ltr', 'aria-hidden': 'true' }, 'ABCD'[i]),
        h('span', { class: 'otxt' }, t),
        h('span', { class: 'mark', 'aria-hidden': 'true' })));
      const timerNum = h('span', { class: 't-num' }, String(g.settings.secs));
      const timerFill = h('i');
      const timer = h('div', { class: 'timer', role: 'timer', 'aria-label': 'Tiempo restante' }, timerNum, h('div', { class: 't-bar' }, timerFill));
      const status = h('p', { class: 'qstatus', 'aria-live': 'polite' });
      const turn = src.kind === 'local' ? h('span', { class: 'turn' }) : null;
      st = { optBtns, timerNum, timerFill, timer, status, turn };
      stage.replaceChildren(h('article', { class: 'leaf enter' },
        h('div', { class: 'leaf-top' },
          h('span', { class: 'numeral', 'aria-hidden': 'true' }, roman(g.q + 1)),
          h('span', { class: 'chip' }, CATS[Qd.cat]),
          turn, timer),
        h('h2', { class: 'qtext' }, Qd.text),
        h('ol', { class: 'opts' }, optBtns.map((b) => h('li', null, b))),
        status));
    }

    function buildReveal(g, players) {
      const Qd = g.Q;
      const res = g.res || {};
      const meId = src.me();
      const optEls = Qd.opts.map((t, i) => {
        const pickers = players.filter((p) => res[p.id] && res[p.id].c === i);
        const mine = !!(meId && res[meId] && res[meId].c === i);
        const right = i === Qd.correct;
        const cls = 'opt static' + (right ? ' correct' : mine ? ' wrong' : ' faded');
        const mark = right ? (mine ? '✓ Correcta · tu respuesta' : '✓ Correcta') : mine ? '✗ Tu respuesta' : '';
        return h('li', { class: 'opt-wrap' },
          h('div', { class: cls },
            h('span', { class: 'ltr', 'aria-hidden': 'true' }, 'ABCD'[i]), h('span', { class: 'otxt' }, t), h('span', { class: 'mark' }, mark)),
          pickers.length ? h('div', { class: 'pickers' },
            pickers.map((p) => h('span', { class: 'pk', style: `--c:var(--seat${p.seat})`, 'aria-hidden': 'true' }, avatarOf(p.av).e)),
            h('span', { class: 'sr' }, 'La eligieron: ' + pickers.map((p) => p.name).join(', '))) : null);
      });
      const rows = players.map((p) => ({ p, r: res[p.id] })).sort((a, b) => ((b.r && b.r.pts) || 0) - ((a.r && a.r.pts) || 0));
      const results = h('ul', { class: 'results' }, rows.map(({ p, r }) => {
        const detail = !r || r.c < 0 ? 'Sin respuesta'
          : r.ok ? `Acertó en ${(r.ms / 1000).toFixed(1)} s${r.st > 1 ? ` · racha de ${r.st}` : ''}` : 'Falló';
        return h('li', { style: `--c:var(--seat${p.seat})` },
          h('span', { class: 'pk', 'aria-hidden': 'true', style: `--c:var(--seat${p.seat})` }, avatarOf(p.av).e),
          h('span', null, h('span', { class: 'rn' }, p.name), h('br'), h('span', { class: 'rd' }, detail)),
          h('span', { class: 'rp' + (r && r.pts ? '' : ' zero') }, r && r.pts ? '+' + r.pts : '0'));
      }));
      stage.replaceChildren(h('article', { class: 'leaf enter' },
        h('div', { class: 'leaf-top' },
          h('span', { class: 'numeral', 'aria-hidden': 'true' }, roman(g.q + 1)),
          h('span', { class: 'chip' }, CATS[Qd.cat])),
        h('h2', { class: 'qtext' }, Qd.text),
        h('ol', { class: 'opts' }, optEls),
        h('div', { class: 'reveal-grid' },
          results,
          h('div', { class: 'explain' }, Qd.expl, Qd.ref ? h('span', { class: 'ref' }, 'Referencia: ' + Qd.ref) : null))));
    }

    function buildFinal(g, players) {
      const rows = players
        .map((p) => ({ id: p.id, ...(g.totals[p.id] || { pts: 0, hits: 0, best: 0 }) }))
        .sort((a, b) => b.pts - a.pts || b.hits - a.hits);
      let rank = 0;
      rows.forEach((r, i) => { if (i === 0 || r.pts !== rows[i - 1].pts) rank = i + 1; r.rank = rank; });
      const by = Object.fromEntries(players.map((p) => [p.id, p]));
      const winners = rows.filter((r) => r.rank === 1);
      let title;
      if (players.length === 1) title = '¡Terminaste!';
      else if (winners.length > 1) title = 'Empate: ' + winners.map((w) => by[w.id].name).join(' y ');
      else title = 'Ganó ' + by[winners[0].id].name;
      const order = [rows[1], rows[0], rows[2], rows[3]].filter(Boolean);
      const podium = h('div', { class: 'podium', role: 'list' }, order.map((r) => {
        const p = by[r.id];
        return h('div', { class: 'pod p' + Math.min(r.rank, 4), role: 'listitem', style: `--c:var(--seat${p.seat})` },
          h('span', { class: 'tok', 'aria-hidden': 'true' }, avatarOf(p.av).e),
          h('span', { class: 'nm' }, p.name),
          h('span', { class: 'pts' }, r.pts + ' pts'),
          h('div', { class: 'step', 'aria-label': 'Puesto ' + r.rank }, String(r.rank)));
      }));
      const table = h('div', { class: 'table-wrap' }, h('table', { class: 'tbl' },
        h('thead', null, h('tr', null, h('th', null, '#'), h('th', null, 'Jugador'), h('th', { class: 'num' }, 'Puntos'), h('th', { class: 'num' }, 'Aciertos'), h('th', { class: 'num' }, 'Mejor racha'))),
        h('tbody', null, rows.map((r) => h('tr', null,
          h('td', null, String(r.rank)), h('td', null, avatarOf(by[r.id].av).e + ' ' + by[r.id].name),
          h('td', { class: 'num' }, String(r.pts)), h('td', { class: 'num' }, `${r.hits} de ${g.total}`), h('td', { class: 'num' }, String(r.best)))))));
      const v = VERSES[g.verse % VERSES.length];
      stage.replaceChildren(h('article', { class: 'leaf enter' },
        h('div', { class: 'final' },
          h('h2', null, title),
          podium, table,
          h('blockquote', { class: 'verse', style: 'margin:0' }, '«' + v[0] + '»', h('cite', null, v[1])))));
    }

    function exitButton(label) {
      let armed = false, timer = 0;
      const b = h('button', {
        id: 'exit', class: 'btn small quiet spacer', type: 'button',
        onclick: () => {
          if (!armed) {
            armed = true; b.textContent = 'Toca de nuevo para salir';
            timer = setTimeout(() => { armed = false; b.textContent = label; }, 3000);
          } else { clearTimeout(timer); src.exit(); }
        },
      }, label);
      return b;
    }

    function buildFoot(g) {
      ft = {};
      const items = [];
      if (g.phase === 'reveal') {
        const last = g.q + 1 >= g.total;
        ft.next = h('button', { id: 'next', class: 'btn primary', type: 'button', onclick: () => src.advance() }, last ? 'Ver resultados' : 'Siguiente pregunta');
        ft.info = h('span', { class: 'grow' });
        items.push(ft.next, ft.info);
      } else if (g.phase === 'question' || g.phase === 'pass') {
        ft.info = h('span', { class: 'grow' });
        items.push(ft.info);
      } else if (g.phase === 'final') {
        ft.again = h('button', { id: 'again', class: 'btn primary', type: 'button', onclick: () => src.rematch() }, src.kind === 'local' ? 'Jugar otra vez' : 'Revancha');
        ft.info = h('span', { class: 'grow' });
        items.push(ft.again, ft.info);
      }
      items.push(exitButton(g.phase === 'final' ? 'Volver al inicio' : 'Salir de la partida'));
      foot.replaceChildren(...items);
    }

    /* --- parches en vivo --- */
    function patchAll(g, players) {
      renderSeals(g, players);
      if (g.phase === 'question') patchQuestion(g, players);
      patchFoot(g);
    }

    function renderSeals(g, players) {
      const answered = g.phase === 'question' ? src.answered(g.q) : new Set();
      const meId = src.me() || (g.phase === 'pass' ? String(g.turn) : null);
      const lastRes = g.phase === 'reveal' ? g.res : null;
      seals.replaceChildren(...players.map((p) => {
        const gain = lastRes && lastRes[p.id] && lastRes[p.id].pts;
        const pts = (g.totals[p.id] || { pts: 0 }).pts;
        const cls = 'seal' + (p.id === meId ? ' me' : '') + (p.left || p.off ? ' gone' : '');
        return h('li', { class: cls, style: `--c:var(--seat${p.seat})` },
          h('span', { class: 'tok', 'aria-hidden': 'true' }, avatarOf(p.av).e),
          h('span', { class: 'who' }, p.name, src.kind === 'online' && p.id === meId ? h('span', { class: 'you' }, ' (tú)') : null),
          h('span', { class: 'sc' }, String(pts), gain ? h('span', { class: 'gain' }, ' +' + gain) : null),
          answered.has(p.id) ? h('span', { class: 'done', 'aria-label': 'Ya respondió' }, '✓') : null);
      }));
    }

    function patchTimer(g) {
      if (!st.timerNum) return;
      const total = g.totalMs;
      const left = clamp(g.endsAt - Date.now(), 0, total);
      st.timerNum.textContent = String(Math.ceil(left / 1000));
      st.timerFill.style.transform = `scaleX(${(left / total).toFixed(3)})`;
      st.timer.classList.toggle('low', left <= 5000);
      if (left <= 0 && src.kind === 'local' && src.me() !== null) { src.pick(-1, total); return; }
      const can = !!src.me() && src.choice(g.q) === undefined && left > 0 && src.connected();
      st.optBtns.forEach((b) => { b.disabled = !can; });
    }

    function patchQuestion(g, players) {
      const left = g.endsAt - Date.now();
      const mine = src.choice(g.q);
      const meId = src.me();
      st.optBtns.forEach((b, i) => {
        b.classList.toggle('picked', mine === i);
        b.classList.toggle('dim', mine !== undefined && mine !== i);
        b.setAttribute('aria-pressed', String(mine === i));
      });
      if (st.turn && meId !== null) {
        const p = players.find((x) => x.id === meId);
        st.turn.textContent = p ? 'Turno de ' + p.name : '';
      }
      const answered = src.answered(g.q);
      const active = players.filter((p) => !p.left).length;
      let msg;
      if (!meId) msg = src.kind === 'online' ? 'Saliste de esta partida. Puedes seguir mirando.' : '';
      else if (src.kind === 'local') msg = 'Elige una respuesta. Cuanto antes, más puntos.';
      else if (!src.connected() && mine === undefined) msg = 'Sin conexión. Reconectando…';
      else if (mine !== undefined) msg = `Respuesta enviada. Esperando a los demás (${answered.size} de ${active}).`;
      else if (left <= 0) msg = 'Se acabó el tiempo. Esperando el resultado…';
      else msg = 'Elige una respuesta. Cuanto antes, más puntos.' + (finePointer ? ' También puedes usar las teclas A, B, C y D.' : '');
      if (st.status.textContent !== msg) st.status.textContent = msg;
      patchTimer(g);
    }

    function patchFoot(g) {
      if (g.phase === 'reveal') {
        ft.next.hidden = !src.canAdvance();
        if (src.kind === 'online') {
          const s = Math.max(0, Math.ceil((g.nextAt - Date.now()) / 1000));
          ft.info.textContent = `La siguiente pregunta llega en ${s} s.`;
        } else ft.info.textContent = '';
      } else if (g.phase === 'final') {
        const can = src.canRematch();
        ft.again.hidden = !can;
        ft.info.textContent = src.kind === 'online' && !can ? 'El anfitrión puede iniciar una revancha; verás la sala de espera cuando lo haga.' : '';
      }
    }

    /* Atajos para quien juega con teclado: A, B, C, D o 1, 2, 3, 4. */
    function onKey(e) {
      if (e.key.length !== 1) return;
      const k = e.key.toLowerCase();
      const i = 'abcd'.indexOf(k) >= 0 ? 'abcd'.indexOf(k) : '1234'.indexOf(k);
      if (i >= 0) onPick(i);
    }

    function onPick(i) {
      const g = src.game();
      if (g.phase !== 'question' || !src.me() || src.choice(g.q) !== undefined || !src.connected()) return;
      const now = Date.now();
      if (now >= g.endsAt) return;
      src.pick(i, clamp(now - (g.endsAt - g.totalMs), 0, g.totalMs));
      update();
    }

    return { el, update, tick, onKey };
  }

  /* ----- esta partida se abrió en otra pestaña ----- */
  function ReplacedView() {
    const el = h('div', { class: 'home' },
      h('div', { class: 'top' }, h('span', { class: 'mark' }, 'Sabios del Libro'), h('span', { class: 'sub' }, 'Conexión')),
      h('section', { class: 'card replaced' },
        h('h1', null, 'Tu partida se abrió en otra pestaña'),
        h('p', null, 'Cada jugador necesita su propia pestaña o dispositivo. Si prefieres seguir aquí, toca el botón: la otra pestaña dejará de jugar.'),
        h('div', { class: 'row' },
          h('button', {
            id: 'takeover', class: 'btn primary', type: 'button',
            onclick: () => { Net.status = 'connecting'; Net.tries = 0; Net.everOpen = true; netConnect(); },
          }, 'Jugar aquí'))));
    return { el, update() {} };
  }

  /* ----- Progreso del Peregrino (tablero con dados): la pantalla vive en camino-view.js ----- */
  const BoardView = window.createBoardView({ SH, h, On, isOpen, send, toast, leaveRoom, finePointer });

  const MemoryView = window.createMemoryView({ SH, h, On, isOpen, send, toast, leaveRoom, finePointer });

  /* ================= enrutador ================= */
  function route() {
    let want;
    if (Net.status === 'replaced') want = 'replaced';
    else if (On.snap) want = On.snap.phase === 'lobby' ? 'lobby' : On.snap.mode === 'camino' ? 'board' : On.snap.mode === 'memoria' ? 'memoria' : 'play';
    else if (S.local) want = 'play-local';
    else want = S.screen;
    if (want !== S.view) {
      S.view = want;
      const make = {
        home: HomeView, lsetup: LocalSetupView, lobby: LobbyView, replaced: ReplacedView,
        play: () => PlayView(onlineSrc), 'play-local': () => PlayView(localSrc), board: () => BoardView(), memoria: () => MemoryView(),
      }[want];
      S.current = make();
      app.replaceChildren(h('div', { class: 'shell' }, S.current.el));
      try { window.scrollTo(0, 0); } catch (e) { /* ignorar */ }
    }
    const bar = document.getElementById('netbar');
    const lost = !!On.snap && Net.status !== 'open' && Net.status !== 'replaced';
    bar.hidden = !lost;
    if (lost) bar.textContent = Net.status === 'old' ? 'Hay una versión nueva del juego. Recarga la página.' : 'Sin conexión. Reconectando…';
    if (S.current && S.current.update) S.current.update();
  }
  let raf = 0;
  function refresh() {
    if (raf) return;
    raf = requestAnimationFrame(() => { raf = 0; try { route(); } catch (e) { console.error(e); } });
  }

  /* ================= arranque ================= */
  function readInvite() {
    try {
      const m = /^#([A-Za-z0-9]{5})$/.exec(location.hash);
      S.inviteCode = m && !On.snap ? m[1].toUpperCase() : '';
    } catch (e) { S.inviteCode = ''; }
  }
  function boot() {
    loadProf();
    Net.pid = makePid();
    readInvite();
    route();
    setInterval(() => { if (S.current && S.current.tick) S.current.tick(); }, 250);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { netWake(); refresh(); } });
    window.addEventListener('online', netWake);
    window.addEventListener('pageshow', (e) => { if (e.persisted) netWake(); });
    window.addEventListener('hashchange', () => { readInvite(); if (S.view === 'home') { S.view = null; refresh(); } });
    document.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      const tag = document.activeElement && document.activeElement.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (S.current && S.current.onKey) S.current.onKey(e);
    });
    netConnect();
  }
  boot();
})();
