/*
 * Sabios del Libro · pantalla de la Memoria bíblica.
 *
 * Pinta lo que cuenta quien lleva la partida (las reglas viven en memoria.js): las cartas con su volteo en 3D,
 * quién juega y cuánto tiempo le queda, la pareja encontrada con su versículo o nota y el podio.
 * Aquí no se decide nada: se pide «dar vuelta una carta», «continuar» o «terminar» y llega la foto nueva.
 *
 * Fases: pick (quien tiene el turno destapa dos cartas) → show (se ven las dos; si son pareja, con su nota) → … → final.
 *
 * Se usa igual que camino-view.js: window.createMemoryView({ SH, h, On, isOpen, send, toast, leaveRoom, finePointer, joinRematch? })()
 *   On.snap, On.endsAt (se acaba el tiempo de elegir), On.nextAt (termina la espera de las cartas destapadas)
 *   send({ t: 'flip', n, i, picks })  carta i en el turno n; picks = todas las que lleva destapadas en este turno
 *   send({ t: 'next', n }) · send({ t: 'end' }) · send({ t: 'rematch' })
 */
(function () {
  'use strict';

  window.createMemoryView = function createMemoryView(ctx) {
    const { SH, h, On, isOpen, send, toast, leaveRoom, joinRematch } = ctx;
    const { VERSES, clamp, avatarOf } = SH;

    const reduced = () => !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
    const P = (s, uid) => s.players[uid] || { name: 'Jugador', av: 'david' };
    const seatOf = (s, uid) => Math.max(0, s.roster.indexOf(uid));
    const second = (s, uid) => uid === s.you && !s.shared;
    const inGame = (s) => s.roster.includes(s.you) && !(s.players[s.you] || {}).left;
    const tokenOf = (s, uid) => h('span', { class: 'tok', style: `--c:var(--seat${seatOf(s, uid)})`, 'aria-hidden': 'true' }, avatarOf(P(s, uid).av).e);

    /* ----- sonidos: sintetizados, sin archivos; se pueden silenciar ----- */
    const Snd = (() => {
      let ac = null;
      let muted = false;
      try { muted = window.localStorage.getItem('sdl-mute') === '1'; } catch (e) { /* ignorar */ }
      function ctxOf() {
        if (!ac) { try { ac = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return null; } }
        if (ac.state === 'suspended') ac.resume().catch(() => {});
        return ac;
      }
      function tone(f, at, dur, type, vol) {
        const c = ctxOf();
        if (!c) return;
        const t0 = c.currentTime + at;
        const o = c.createOscillator(), g = c.createGain();
        o.type = type || 'sine'; o.frequency.setValueAtTime(f, t0);
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.exponentialRampToValueAtTime(vol || 0.12, t0 + 0.012);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
        o.connect(g); g.connect(c.destination);
        o.start(t0); o.stop(t0 + dur + 0.03);
      }
      const play = (fn) => { if (!muted) { try { fn(); } catch (e) { /* ignorar */ } } };
      return {
        get muted() { return muted; },
        toggle() { muted = !muted; try { window.localStorage.setItem('sdl-mute', muted ? '1' : '0'); } catch (e) { /* ignorar */ } if (!muted) ctxOf(); return muted; },
        unlock() { if (!muted) ctxOf(); },
        flip() { play(() => { tone(620, 0, 0.07, 'triangle', 0.1); tone(930, 0.04, 0.06, 'triangle', 0.06); }); },
        match() { play(() => { [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(f, i * 0.09, 0.28, 'sine', 0.13)); }); },
        miss() { play(() => { tone(220, 0, 0.18, 'triangle', 0.12); tone(165, 0.12, 0.26, 'triangle', 0.1); }); },
        win() { play(() => { [523.25, 659.25, 783.99, 1046.5, 783.99, 1046.5, 1318.5].forEach((f, i) => tone(f, i * 0.13, 0.34, 'sine', 0.14)); }); },
      };
    })();

    /* ----- textos ----- */
    function announceText(s) {
      const nm = P(s, s.turn).name;
      const me = second(s, s.turn);
      switch (s.phase) {
        case 'pick': return (me ? 'Es tu turno: elige dos cartas. ' : `Turno de ${nm}. `) + (s.skipped || []).map((k) => skipText(s, k)).join(' ');
        case 'show': {
          const L = s.last;
          if (L.ok) return `${me ? 'Encontraste' : nm + ' encontró'} una pareja: ${L.name}. ${L.verse || L.note || ''} Suma ${L.gain} ${L.gain === 1 ? 'estrella' : 'estrellas'}.`;
          return me ? 'No encontraste pareja. Las cartas vuelven a taparse.' : `${nm} no encontró pareja. Las cartas vuelven a taparse.`;
        }
        case 'final': return s.winner ? `Terminó la memoria. Ganó ${P(s, s.winner).name}.` : 'La partida terminó.';
        default: return '';
      }
    }
    function skipText(s, k) {
      const nm = P(s, k.uid).name;
      return k.why === 'off' ? `${nm} está sin conexión: se le salta el turno.` : `${nm} lleva dos turnos sin jugar: se le salta.`;
    }
    const cardLabel = (i, f) => (f ? `Carta ${i + 1}: ${f.x}` : `Carta ${i + 1}, boca abajo`);

    function confirmButton(id, label, armedLabel, action, extra) {
      let armed = false, timer = 0;
      const b = h('button', {
        id, class: 'btn small quiet' + (extra ? ' ' + extra : ''), type: 'button',
        onclick: () => {
          if (!armed) { armed = true; b.textContent = armedLabel; timer = setTimeout(() => { armed = false; b.textContent = label; }, 3000); }
          else { clearTimeout(timer); armed = false; b.textContent = label; action(); }
        },
      }, label);
      return b;
    }

    /* ================================================================= */
    return function MemoryView() {
      const codeTag = h('span', { class: 'codetag' });
      const roundMark = h('span', { class: 'roundmark' });
      const progFill = h('i');
      const seals = h('ol', { class: 'seals camino-seals memo-seals', 'aria-label': 'Jugadores y sus estrellas' });
      const grid = h('div', { class: 'mgrid', role: 'group', 'aria-label': 'Cartas' });
      const gridBox = h('div', { class: 'mbox' }, grid);
      const stage = h('div', { class: 'stage' });
      const foot = h('div', { class: 'foot' });
      const say = h('div', { class: 'sr', role: 'status', 'aria-live': 'polite' });
      const el = h('section', { class: 'play camino memoria' },
        h('div', { class: 'bar' }, h('div', { class: 'bar-top' }, codeTag, roundMark), h('div', { class: 'prog', 'aria-hidden': 'true' }, progFill)),
        seals, gridBox, stage, foot, say);
      el.addEventListener('pointerdown', () => Snd.unlock(), { passive: true });

      let gridKey = '', cardKey = '', cards = [], st = {}, ft = {};
      let picks = { n: -1, list: [] };           // cartas que llevo destapadas en este turno (para el pedido)
      const pend = new Set();                    // cartas pedidas que todavía no vuelven en la foto
      let prev = null;                           // foto anterior, para los sonidos

      /* ---------- las cartas ---------- */
      function buildGrid(s) {
        cards = [];
        grid.dataset.n = String(s.n);
        grid.replaceChildren(...Array.from({ length: s.n }, (_, i) => {
          const front = h('span', { class: 'mface mfront' });
          const b = h('button', { class: 'mcard', type: 'button', 'data-i': String(i), 'aria-label': cardLabel(i, null), onclick: () => flipCard(i) },
            h('span', { class: 'mflip' }, h('span', { class: 'mface mback', 'aria-hidden': 'true' }, h('span', { class: 'mglyph' }, '✝')), front));
          cards.push({ b, front, f: '' });
          return b;
        }));
      }
      function fillFront(c, f) {
        const key = f.pid + f.sd;
        if (c.f === key) return;
        c.f = key;
        const t = String(f.x);
        c.front.className = 'mface mfront k-' + f.k;
        c.front.replaceChildren(h('span', { class: 'mtxt' }, t));
        c.fit = '';
      }
      /* Ajusta cada texto al tamaño real de su carta: el más grande que quepa, sin partir las palabras. */
      function fitCards() {
        for (const c of cards) {
          const box = c.front, t = box.firstChild;
          if (!t || !c.f || box.classList.contains('k-em')) continue;
          const W = box.clientWidth, H = box.clientHeight;
          if (!W) continue;                      // todavía no está en pantalla
          const key = c.f + ':' + W + 'x' + H;
          if (c.fit === key) continue;
          c.fit = key;
          const cs = getComputedStyle(box);
          const availW = W - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
          const availH = H - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
          const maxPx = Math.max(10, Math.min(availW / 5.2, box.classList.contains('k-vs') ? 15 : 19));
          let fs = maxPx;
          t.style.overflowWrap = 'normal'; t.style.hyphens = 'none';
          for (; fs > 8; fs -= 0.5) {
            t.style.fontSize = fs + 'px';
            if (t.offsetHeight <= availH && t.scrollWidth <= availW + 1) break;
          }
          if (fs <= 8) { t.style.fontSize = '8.5px'; t.style.overflowWrap = 'anywhere'; }
        }
      }
      function syncCards(s) {
        const mineTurn = s.phase === 'pick' && s.turn === s.you && inGame(s) && isOpen();
        for (let i = 0; i < cards.length; i++) {
          const c = cards[i], f = s.cards[i];
          const isDone = s.done.includes(i), isUp = s.up.includes(i);
          if (f) fillFront(c, f);
          if (f) pend.delete(i);
          c.b.classList.toggle('up', isUp && !isDone);
          c.b.classList.toggle('done', isDone);
          c.b.classList.toggle('bad', s.phase === 'show' && !!s.last && !s.last.ok && isUp);
          c.b.classList.toggle('good', s.phase === 'show' && !!s.last && s.last.ok && isUp);
          c.b.classList.toggle('pend', !f && pend.has(i));
          c.b.style.setProperty('--c', isDone && s.own[i] !== undefined ? `var(--seat${seatOf(s, s.own[i])})` : 'var(--gold-fill)');
          const can = mineTurn && !f && !pend.has(i) && picks.list.length < 2;
          c.b.classList.toggle('can', can);
          c.b.setAttribute('aria-label', cardLabel(i, f));
          c.b.setAttribute('aria-disabled', can ? 'false' : 'true');
        }
      }
      function flipCard(i) {
        const s = On.snap;
        if (!s || s.phase !== 'pick' || s.turn !== s.you || !inGame(s)) return;
        if (s.cards[i] || pend.has(i)) return;
        if (!isOpen()) { toast('Sin conexión. Espera un momento y vuelve a intentarlo.'); return; }
        if (picks.n !== s.turnN) picks = { n: s.turnN, list: s.up.slice() };
        if (picks.list.length >= 2) return;
        picks.list = picks.list.concat(i);
        pend.add(i);
        const sent = send({ t: 'flip', n: s.turnN, i, picks: picks.list.slice() });
        if (!sent) { picks.list = picks.list.filter((x) => x !== i); pend.delete(i); toast('Sin conexión. Espera un momento y vuelve a intentarlo.'); }
        else if (sent.then) sent.then((ok) => { if (ok === false) { pend.delete(i); picks.list = picks.list.filter((x) => x !== i); toast('No se pudo enviar la jugada. Inténtalo de nuevo.'); const cur = On.snap; if (cur) syncCards(cur); } });
        Snd.flip();
        syncCards(s);
      }

      /* ---------- marcador ---------- */
      function renderSeals(s) {
        seals.replaceChildren(...s.roster.map((uid, i) => {
          const p = P(s, uid);
          const turn = uid === s.turn && s.phase !== 'final';
          const streak = (s.streak && s.streak[uid]) || 0;
          return h('li', {
            class: 'seal' + (uid === s.you ? ' me' : '') + (turn ? ' turn' : '') + (p.left || p.off ? ' gone' : ''),
            style: `--c:var(--seat${i})`, 'aria-current': turn ? 'true' : null,
          },
          h('span', { class: 'tok', 'aria-hidden': 'true' }, avatarOf(p.av).e),
          h('span', { class: 'who' }, turn ? h('span', { class: 'dc', 'aria-hidden': 'true' }, '🃏 ') : null, p.name || 'Jugador', uid === s.you && !s.shared ? h('span', { class: 'you' }, ' (tú)') : null),
          h('span', { class: 'sc' }, h('span', { class: 'ps' }, plural((s.pairs && s.pairs[uid]) || 0, 'pareja', 'parejas') + (streak > 1 ? ` · racha ${streak}` : '')),
            h('span', { class: 'ht', 'aria-label': plural((s.pts && s.pts[uid]) || 0, 'estrella', 'estrellas') }, '★ ' + ((s.pts && s.pts[uid]) || 0))));
        }));
      }

      /* ---------- tarjetas de abajo ---------- */
      function whose(s, text) { return h('div', { class: 'whose' }, tokenOf(s, s.turn), h('h2', null, text)); }

      function buildPick(s) {
        const me = s.turn === s.you;
        const num = h('span', { class: 't-num' }, '');
        const fill = h('i');
        const timer = h('div', { class: 'timer', role: 'timer', 'aria-label': 'Tiempo para elegir' }, num, h('div', { class: 't-bar' }, fill));
        const info = h('p', { class: 'rollinfo' });
        st = { num, fill, timer, info, cta: null };
        stage.replaceChildren(h('article', { class: 'leaf enter' },
          whose(s, me && !s.shared ? 'Es tu turno' : 'Turno de ' + P(s, s.turn).name),
          info, timer,
          ...(s.skipped || []).map((k) => h('p', { class: 'note-line' }, skipText(s, k)))));
      }
      function patchPick(s) {
        if (!st.timer) return;
        const total = s.totalMs || 20000;
        const left = clamp(On.endsAt - Date.now(), 0, total);
        st.num.textContent = String(Math.ceil(left / 1000));
        st.fill.style.transform = `scaleX(${(left / total).toFixed(3)})`;
        st.timer.classList.toggle('low', left <= 5000);
        const me = s.turn === s.you;
        let msg;
        if (me) msg = !isOpen() ? 'Sin conexión. Reconectando…' : s.up.length ? 'Ahora elige la segunda carta.' : (s.shared ? `${P(s, s.turn).name}: toca dos cartas para destaparlas.` : 'Toca dos cartas para destaparlas y busca la pareja.');
        else if ((s.players[s.turn] || {}).off) msg = `${P(s, s.turn).name} está sin conexión. Si no vuelve enseguida, se le pasa el turno.`;
        else msg = s.up.length ? `${P(s, s.turn).name} destapó una carta…` : `${P(s, s.turn).name} está eligiendo cartas…`;
        if (st.info.textContent !== msg) st.info.textContent = msg;
      }

      function buildShow(s) {
        const L = s.last;
        const me = second(s, L.uid);
        const nm = P(s, L.uid).name;
        st = { cta: null };
        let body;
        if (L.ok) {
          body = h('div', { class: 'match' },
            h('p', { class: 'mv-title' }, h('span', { class: 'mv-ic', 'aria-hidden': 'true' }, '✨'), me ? '¡Encontraste una pareja!' : `¡${nm} encontró una pareja!`),
            L.th === 'v'
              ? h('blockquote', { class: 'verse', style: 'margin:0' }, '«' + L.verse + '»', h('cite', null, L.ref))
              : h('div', { class: 'mv-note' }, h('strong', null, L.name), L.note ? h('span', null, L.note) : null, h('cite', null, L.ref)),
            h('p', { class: 'mv-gain' }, `+${plural(L.gain, 'estrella', 'estrellas')}`, L.streak > 1 ? ` · racha de ${L.streak} parejas seguidas` : '', ' ★'));
        } else {
          const A = s.cards[L.a], B = s.cards[L.b];
          body = h('div', { class: 'match miss' },
            h('p', { class: 'mv-title' }, h('span', { class: 'mv-ic', 'aria-hidden': 'true' }, '🤔'), me ? 'No son pareja. Memoriza dónde están.' : `${nm} no encontró pareja. ¡Memoriza dónde están!`),
            h('p', { class: 'mv-two' }, h('span', { class: 'mv-chip' }, A ? A.x : '?'), h('span', { 'aria-hidden': 'true' }, ' ≠ '), h('span', { class: 'mv-chip' }, B ? B.x : '?')));
        }
        stage.replaceChildren(h('article', { class: 'leaf enter' }, whose(s, L.ok ? 'Pareja' : 'Sin pareja'), body));
      }

      function buildFinal(s) {
        const order = s.order || s.roster;
        const by = (uid) => P(s, uid);
        const top = order[0];
        const total = s.n / 2;
        const found = order.reduce((a, uid) => a + ((s.pairs && s.pairs[uid]) || 0), 0);
        const title = s.ended ? 'Partida terminada' : second(s, top) ? '¡Ganaste la memoria!' : `${by(top).name} ganó la memoria`;
        const sub = s.ended
          ? `El anfitrión terminó la partida: ${found} de ${total} parejas encontradas.`
          : `Encontraron las ${total} parejas en ${plural(s.tries || 0, 'intento', 'intentos')}.`;
        const podium = h('div', { class: 'podium', role: 'list' }, [order[1], order[0], order[2], order[3]].filter(Boolean).map((uid) => {
          const rank = order.indexOf(uid) + 1;
          return h('div', { class: 'pod p' + Math.min(rank, 4), role: 'listitem', style: `--c:var(--seat${seatOf(s, uid)})` },
            h('span', { class: 'tok', 'aria-hidden': 'true' }, avatarOf(by(uid).av).e),
            h('span', { class: 'nm' }, by(uid).name),
            h('span', { class: 'pts' }, '★ ' + ((s.pts && s.pts[uid]) || 0)),
            h('div', { class: 'step', 'aria-label': 'Puesto ' + rank }, String(rank)));
        }));
        const table = h('div', { class: 'table-wrap' }, h('table', { class: 'tbl tbl-camino' },
          h('thead', null, h('tr', null, h('th', null, '#'), h('th', null, 'Jugador'), h('th', null, 'Parejas'), h('th', { class: 'num' }, 'Estrellas'))),
          h('tbody', null, order.map((uid, i) => h('tr', null,
            h('td', null, String(i + 1)), h('td', null, avatarOf(by(uid).av).e + ' ' + by(uid).name),
            h('td', null, String((s.pairs && s.pairs[uid]) || 0)), h('td', { class: 'num' }, '★ ' + ((s.pts && s.pts[uid]) || 0)))))));
        const v = VERSES[(s.verse || 0) % VERSES.length];
        st = { cta: null };
        stage.replaceChildren(h('article', { class: 'leaf enter' },
          h('div', { class: 'final' },
            h('h2', null, title), h('p', { class: 'lede' }, sub), podium, table,
            h('blockquote', { class: 'verse', style: 'margin:0' }, '«' + v[0] + '»', h('cite', null, v[1])))));
      }

      function skipWait() {
        const s = On.snap;
        if (s && s.phase === 'show') send({ t: 'next', n: s.turnN });
      }

      function buildFoot(s) {
        ft = {};
        const items = [];
        if (s.phase === 'show') {
          ft.next = h('button', { id: 'next', class: 'btn primary', type: 'button', onclick: skipWait }, 'Continuar');
          ft.info = h('span', { class: 'grow' });
          st.cta = ft.next;
          items.push(ft.next, ft.info);
        } else if (s.phase === 'final') {
          ft.again = h('button', { id: 'again', class: 'btn primary', type: 'button', onclick: () => { if (!send({ t: 'rematch' })) toast('Sin conexión. Espera un momento y vuelve a intentarlo.'); } }, 'Revancha');
          ft.join = joinRematch ? h('button', { id: 'joinre', class: 'btn primary', type: 'button', onclick: () => joinRematch() }, 'Unirme a la revancha') : null;
          ft.info = h('span', { class: 'grow' });
          items.push(ft.again);
          if (ft.join) items.push(ft.join);
          items.push(ft.info);
        } else {
          ft.info = h('span', { class: 'grow' });
          items.push(ft.info);
        }
        ft.mute = h('button', {
          id: 'mute', class: 'btn small quiet', type: 'button', 'aria-pressed': String(Snd.muted),
          onclick: () => { const m = Snd.toggle(); ft.mute.textContent = m ? '🔇 Sin sonido' : '🔊 Sonido'; ft.mute.setAttribute('aria-pressed', String(m)); },
        }, Snd.muted ? '🔇 Sin sonido' : '🔊 Sonido');
        items.push(ft.mute);
        if (s.phase !== 'final' && s.host === s.you) {
          items.push(confirmButton('endgame', 'Terminar partida', 'Toca de nuevo para terminar', () => { if (!send({ t: 'end' })) toast('Sin conexión. Espera un momento y vuelve a intentarlo.'); }));
        }
        items.push(confirmButton('exit', s.phase === 'final' ? 'Volver al inicio' : 'Salir de la partida', 'Toca de nuevo para salir', leaveRoom, 'spacer'));
        foot.replaceChildren(...items);
      }
      function patchFoot(s) {
        if (ft.next) {
          const can = s.host === s.you || s.turn === s.you;
          ft.next.hidden = !can;
          const secs = Math.max(0, Math.ceil((On.nextAt - Date.now()) / 1000));
          ft.info.textContent = `Sigue en ${secs} s.`;
        }
        if (ft.again) {
          const can = s.host === s.you;
          if (ft.join) {
            ft.again.hidden = !can || !!s.rematch;
            ft.join.hidden = can || !s.rematch;
            ft.info.textContent = can || s.rematch ? '' : 'El anfitrión puede crear una revancha.';
          } else {
            ft.again.hidden = !can;
            ft.info.textContent = can ? '' : 'El anfitrión puede iniciar una revancha; verás la sala de espera cuando lo haga.';
          }
        }
      }

      /* ---------- sonidos al cambiar la foto ---------- */
      function sounds(s) {
        const p = prev;
        prev = { phase: s.phase, up: s.up.slice(), done: s.done.length, turnN: s.turnN, key: s.last ? s.last.a + ':' + s.last.b + ':' + s.turnN : '' };
        if (!p) return;
        const newUp = s.up.filter((i) => !p.up.includes(i)).length;
        if (s.phase === 'final' && p.phase !== 'final') { Snd.win(); return; }
        if (s.phase === 'show' && p.phase !== 'show') {
          if (s.last && s.last.ok) Snd.match(); else Snd.miss();
          return;
        }
        if (newUp && s.turn !== s.you) Snd.flip(); // la carta de otro jugador
      }

      /* ---------- ciclo de la vista ---------- */
      function update() {
        const s = On.snap;
        if (!s || s.mode !== 'memoria') return;
        const gk = s.n + '|' + s.roster.join(',');
        if (gk !== gridKey) { gridKey = gk; cardKey = ''; pend.clear(); picks = { n: -1, list: [] }; prev = null; buildGrid(s); }
        codeTag.textContent = s.code;
        roundMark.textContent = s.phase === 'final' ? 'Fin de la partida' : `Quedan ${plural(s.left, 'pareja', 'parejas')} · Turno ${s.turnN}`;
        progFill.style.width = (((s.n / 2 - s.left) / (s.n / 2)) * 100).toFixed(1) + '%';
        if (picks.n === s.turnN && s.phase === 'pick') picks.list = picks.list.filter((i) => s.up.includes(i) || pend.has(i));
        if (s.phase === 'pick' && s.turn === s.you && picks.n !== s.turnN) picks = { n: s.turnN, list: s.up.slice() };
        sounds(s);
        renderSeals(s);
        const ck = `${s.phase}:${s.turnN}`;
        if (ck !== cardKey) {
          cardKey = ck;
          if (s.phase === 'pick') { pend.clear(); buildPick(s); }
          else if (s.phase === 'show') buildShow(s);
          else buildFinal(s);
          buildFoot(s);
          say.textContent = announceText(s);
        }
        syncCards(s);
        fitCards();
        patch(s);
      }
      if (typeof ResizeObserver === 'function') new ResizeObserver(() => fitCards()).observe(grid);
      function patch(s) {
        if (s.phase === 'pick') patchPick(s);
        patchFoot(s);
      }
      function tick() {
        const s = On.snap;
        if (!s || s.mode !== 'memoria' || cardKey !== `${s.phase}:${s.turnN}`) return;
        patch(s);
      }

      /* Teclado: flechas para moverse entre cartas; Enter o espacio en una carta la destapa; Enter o espacio fuera de un botón continúa. */
      function onKey(e) {
        const s = On.snap;
        if (!s) return;
        const a = document.activeElement;
        const idx = a && a.classList && a.classList.contains('mcard') ? Number(a.dataset.i) : -1;
        if (idx >= 0 && e.key.startsWith('Arrow')) {
          const cols = Math.round(grid.clientWidth && cards[0] ? grid.clientWidth / (cards[0].b.offsetWidth || 1) : 4) || 4;
          const d = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -cols, ArrowDown: cols }[e.key];
          const j = idx + d;
          if (j >= 0 && j < cards.length) { e.preventDefault(); cards[j].b.focus(); }
          return;
        }
        const onControl = a && a !== document.body && ['BUTTON', 'A', 'SUMMARY', 'INPUT'].includes(a.tagName);
        const wants = e.key === 'Enter' || e.key === ' ';
        if (wants && !onControl && st.cta && !st.cta.disabled && !st.cta.hidden) { e.preventDefault(); st.cta.click(); }
      }

      return { el, update, tick, onKey };
    };
  };
})();
