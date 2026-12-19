/*
 * Sabios del Libro · pantalla del Progreso del Peregrino.
 *
 * Pinta lo que cuenta quien lleva la partida (las reglas viven en camino.js): el camino con las fichas,
 * el dado y, según la fase, la tarjeta de tirar, de lugar especial, de pregunta, de resultado o el final.
 * Aquí no se decide nada: se pide «tirar», «responder» o «continuar» y llega la foto nueva.
 *
 * Fases: roll (tirar) → move (el dado rueda y la ficha camina) → event (lugar especial) o question
 * (pregunta) → reveal (resultado) → … → final.
 *
 * Quien la use le da un contexto: { SH, h, On, isOpen, send, toast, leaveRoom, finePointer, joinRematch? }.
 *   On.snap     la foto actual (ver camino.js · state, más: players, you, host, code, mine, answered, rematch?,
 *               shared? = un solo dispositivo para todos: se habla de «Turno de Ana» en vez de «Es tu turno»)
 *   On.endsAt   cuándo se acaba el tiempo de tirar o de responder (hora de este dispositivo)
 *   On.nextAt   cuándo termina la espera del lugar especial o del resultado
 *   On.pending  { q, c } respuesta enviada que aún no vuelve en la foto
 *   send(msg)   pide «roll», «answer», «next», «rematch» o «end»; devuelve false si no pudo enviarlo
 *               (o una promesa que se resuelve en false si falló después)
 *   joinRematch opcional: unirse a la sala de revancha que creó el anfitrión
 */
(function () {
  'use strict';

  window.createBoardView = function createBoardView(ctx) {
    const { SH, h, On, isOpen, send, toast, leaveRoom, finePointer, joinRematch } = ctx;
    const { CATS, CAT_ICONS, SQUARES, VERSES_CAMINO, LV_THEMES, JOY_VERSES, clamp, avatarOf } = SH;

    const reduced = () => !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    const PIPS = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
    const LM_CLASS = { skip: 'bad', back: 'bad', fwd: 'good', again: 'again', hard: 'hard' };
    const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
    const casillas = (n) => plural(n, 'casilla', 'casillas');
    const P = (s, uid) => s.players[uid] || { name: 'Jugador', av: 'david' };
    const seatOf = (s, uid) => Math.max(0, s.roster.indexOf(uid));
    const tokenOf = (s, uid) => h('span', { class: 'tok', style: `--c:var(--seat${seatOf(s, uid)})`, 'aria-hidden': 'true' }, avatarOf(P(s, uid).av).e);
    const inGame = (s) => s.roster.includes(s.you) && !(s.players[s.you] || {}).left;
    /* ¿Se habla de `uid` en segunda persona («Acertaste»)? No cuando todos comparten un solo dispositivo («Uno acertó»). */
    const second = (s, uid) => uid === s.you && !s.shared;
    const cellName = (s, i) => (i === 0 ? 'Salida' : i === s.board.length - 1 ? 'Ciudad Celestial' : 'Casilla ' + i);
    /* «la salida», «la casilla 7», «la puerta»: para frases como «vuelves a …» */
    const ref = (s, i) => (i === 0 ? 'la salida' : i === s.board.length - 1 ? 'la puerta' : 'la casilla ' + i);

    /* Por niveles: el tema del nivel en curso (nombre, dificultad, textos) y la puerta de este tablero. */
    const theme = (s) => (s.lv ? LV_THEMES[s.lv.theme] : null);
    const starRow = (n) => '★'.repeat(n) + '☆'.repeat(5 - n);
    const gateSq = (s) => SQUARES[s.board[s.board.length - 1]] || SQUARES.F;
    /* «la puerta de la Ciudad Celestial», «la puerta de la Feria de la Vanidad» */
    const gateRef = (s) => 'la puerta de ' + (gateSq(s).name === 'Ciudad Celestial' ? 'la Ciudad Celestial' : gateSq(s).name.replace(/^La /, 'la ').replace(/^El /, 'el '));
    const stars = (s, uid) => (s.stars && s.stars[uid]) || 0;

    /* ----- el dado ----- */
    const ROLL_MS = 1000; // lo que tarda el dado en girar antes de que camine la ficha
    /* Giro del cubo (en grados, X e Y) que deja de frente cada cara: caras opuestas suman 7. */
    const ORI = { 1: [0, 0], 2: [-90, 0], 3: [0, -90], 4: [0, 90], 5: [90, 0], 6: [0, 180] };
    /* Un dado de verdad: un cubo en 3D que flota, se lanza con el botón y se puede arrastrar para verlo desde otros ángulos. */
    function Die() {
      const faces = [1, 2, 3, 4, 5, 6].map((n) => h('div', { class: 'face f' + n },
        Array.from({ length: 9 }, (_, i) => h('i', PIPS[n].includes(i) ? { class: 'on' } : null)),
        h('b', { class: 'qm' }, '?')));
      const cube = h('div', { class: 'cube' }, faces);
      const turn = h('div', { class: 'turn' }, cube);
      const el = h('div', { class: 'die idle', 'aria-hidden': 'true', title: 'Arrástralo para girarlo' }, h('span', { class: 'dshadow' }), turn);
      let timer = 0, rx = -18, ry = 24, drag = null;
      const tilt = (smooth) => {
        turn.style.transition = smooth ? 'transform 0.35s ease-out' : 'none';
        turn.style.transform = `rotateX(${rx}deg) rotateY(${ry}deg)`;
      };
      const orient = (rxx, ryy, rz) => { cube.style.transform = `rotateX(${rxx}deg) rotateY(${ryy}deg) rotateZ(${rz || 0}deg)`; };
      tilt(false); orient(0, 0, 0);
      /* arrastrar con el dedo o el ratón: el dado gira y se queda en el ángulo que le des */
      turn.addEventListener('pointerdown', (e) => {
        if (el.classList.contains('rolling')) return;
        drag = { x: e.clientX, y: e.clientY };
        el.classList.add('grab');
        try { turn.setPointerCapture(e.pointerId); } catch (err) { /* ignorar */ }
      });
      turn.addEventListener('pointermove', (e) => {
        if (!drag) return;
        ry += (e.clientX - drag.x) * 0.8; rx -= (e.clientY - drag.y) * 0.8;
        drag.x = e.clientX; drag.y = e.clientY;
        tilt(false);
      });
      const drop = () => { drag = null; el.classList.remove('grab'); };
      turn.addEventListener('pointerup', drop);
      turn.addEventListener('pointercancel', drop);
      function show(v) {
        clearTimeout(timer);
        el.classList.remove('rolling');
        el.classList.toggle('idle', !v);
        cube.style.transition = 'none';
        const o = ORI[v] || ORI[1];
        orient(o[0], o[1], 0);
      }
      /* Lo lanza al aire: gira con vueltas al azar y cae mostrando el número que ya salió. */
      function roll(v, ms, done) {
        clearTimeout(timer);
        if (ms < 150 || reduced()) { show(v); if (done) done(); return; }
        el.classList.remove('idle');
        rx = -18; ry = 24; tilt(true);
        const sign = () => (Math.random() < 0.5 ? -1 : 1);
        const turns = () => 360 * (1 + Math.floor(Math.random() * 2)) * sign();
        cube.style.transition = 'none';
        orient(Math.random() * 360, Math.random() * 360, Math.random() * 360);
        void cube.offsetWidth; // fija la posición de salida antes de animar
        el.style.setProperty('--roll', ms + 'ms');
        el.classList.add('rolling');
        cube.style.transition = `transform ${ms}ms cubic-bezier(0.3, 0.45, 0.4, 1)`;
        const o = ORI[v];
        orient(o[0] + turns(), o[1] + turns(), turns());
        timer = setTimeout(() => {
          if (!el.isConnected) return;
          show(v);
          if (done) done();
        }, ms);
      }
      return { el, show, roll };
    }

    /* ----- botón que pide confirmación con un segundo toque ----- */
    function confirmButton(id, label, armedLabel, action, extra) {
      let armed = false, timer = 0;
      const b = h('button', {
        id, class: 'btn small quiet' + (extra ? ' ' + extra : ''), type: 'button',
        onclick: () => {
          if (!armed) {
            armed = true; b.textContent = armedLabel;
            timer = setTimeout(() => { armed = false; b.textContent = label; }, 3000);
          } else { clearTimeout(timer); armed = false; b.textContent = label; action(); }
        },
      }, label);
      return b;
    }

    /* ----- textos ----- */
    function skipText(s, k) {
      const you = k.uid === s.you;
      const nm = P(s, k.uid).name;
      if (k.why === 'skip') return you ? 'Pierdes este turno por el lugar donde caíste.' : `${nm} pierde este turno por el lugar donde cayó.`;
      if (k.why === 'off') return you ? 'Estabas sin conexión: se te saltó el turno.' : `${nm} está sin conexión: se le salta el turno.`;
      return you
        ? 'Llevas varias tiradas automáticas: se te salta el turno hasta que vuelvas a jugar.'
        : `${nm} lleva varias tiradas automáticas: se le salta el turno hasta que vuelva a jugar.`;
    }
    function effectLine(s, ev, uid) {
      const me = second(s, uid);
      const nm = P(s, uid).name;
      switch (SQUARES[ev.code].kind) {
        case 'skip': return me ? 'Pierdes tu próximo turno.' : `${nm} pierde su próximo turno.`;
        case 'fwd': return me ? `Avanzas de ${ref(s, ev.from)} a ${ref(s, ev.dest)}.` : `${nm} avanza de ${ref(s, ev.from)} a ${ref(s, ev.dest)}.`;
        case 'back': return me ? `Retrocedes de ${ref(s, ev.from)} a ${ref(s, ev.dest)}.` : `${nm} retrocede de ${ref(s, ev.from)} a ${ref(s, ev.dest)}.`;
        case 'again': return me ? '¡Tiras otra vez!' : `${nm} tira otra vez.`;
        default: return '';
      }
    }
    function moveText(s) {
      const d = s.die;
      const me = second(s, s.turn);
      const nm = P(s, s.turn).name;
      const steps = d.to - d.from;
      const last = s.board.length - 1;
      let t = me ? `Sacaste un ${d.v}.` : `${nm} sacó un ${d.v}.`;
      if (steps > 0) t += me ? ` Avanzas ${casillas(steps)}.` : ` Avanza ${casillas(steps)}.`;
      if (d.to === last) t += me ? ` ¡Llegas a ${gateRef(s)}!` : ` ¡Llega a ${gateRef(s)}!`;
      return t;
    }
    /* [icono, texto, clase] del resultado de la pregunta */
    function verdict(s) {
      const m = s.mv;
      const me = second(s, m.uid);
      const nm = P(s, m.uid).name;
      const none = !!(s.res && s.res[m.uid] && s.res[m.uid].c < 0);
      if (m.gate) {
        if (m.win) return ['🏰', me ? '¡Entraste a la Ciudad Celestial!' : `¡${nm} entró a la Ciudad Celestial!`, 'ok'];
        if (m.lvUp) return [gateSq(s).icon, me ? `¡Cruzaste ${gateRef(s)}! Ganas 3 ★.` : `¡${nm} cruzó ${gateRef(s)} y gana 3 ★!`, 'ok'];
        return ['🚪', me ? 'La puerta sigue cerrada. Lo intentarás en tu próximo turno.' : `La puerta sigue cerrada para ${nm}. Lo intentará en su próximo turno.`, 'bad'];
      }
      if (m.ok) {
        let t;
        if (m.hard && m.dest > m.to) t = me ? `¡Acertaste una pregunta difícil! Avanzas hasta ${ref(s, m.dest)}.` : `¡${nm} acertó una pregunta difícil y avanza hasta ${ref(s, m.dest)}!`;
        else t = me ? `¡Acertaste! Te quedas en ${ref(s, m.to)}.` : `¡${nm} acertó! Se queda en ${ref(s, m.to)}.`;
        if (m.again) t += me ? ' Sacaste un 6: tiras otra vez.' : ' Sacó un 6: tira otra vez.';
        return ['✓', t, 'ok'];
      }
      const back = ref(s, m.dest);
      if (none) return ['⏳', me ? `Se acabó el tiempo: vuelves a ${back}.` : `${nm} no respondió a tiempo y vuelve a ${back}.`, 'bad'];
      return ['✗', me ? `Fallaste: vuelves a ${back}.` : `${nm} falló y vuelve a ${back}.`, 'bad'];
    }
    function announceText(s) {
      const nm = P(s, s.turn).name;
      const me = second(s, s.turn);
      switch (s.phase) {
        case 'roll': return (me ? 'Es tu turno. ' : `Turno de ${nm}. `) + (s.skipped || []).map((k) => skipText(s, k)).join(' ');
        case 'move': return moveText(s);
        case 'event': return `${me ? 'Llegaste' : nm + ' llegó'} a ${SQUARES[s.ev.code].name}. ${effectLine(s, s.ev, s.turn)}`;
        case 'question': return me ? 'Te toca responder una pregunta.' : `${nm} responde una pregunta.` + (s.shared ? '' : ' Tú también puedes responder.');
        case 'reveal': return verdict(s)[1];
        case 'level': return `¡Nivel ${s.up.from} superado! ${P(s, s.up.uid).name} cruzó primero la puerta. Sigue el nivel ${s.up.to}.`;
        case 'final': return s.lv ? 'Terminó el Progreso del Peregrino. Gozo en el Señor.' : s.winner ? `${P(s, s.winner).name} llegó a la Ciudad Celestial.` : 'La partida terminó.';
        default: return '';
      }
    }

    /* ================================================================= */
    return function BoardView() {
      const codeTag = h('span', { class: 'codetag' });
      const roundMark = h('span', { class: 'roundmark' });
      const progFill = h('i');
      const seals = h('ol', { class: 'seals camino-seals', 'aria-label': 'Jugadores y su casilla' });
      const boardBox = h('div', { class: 'boardbox' });
      const stage = h('div', { class: 'stage' });
      const foot = h('div', { class: 'foot' });
      const say = h('div', { class: 'sr', role: 'status', 'aria-live': 'polite' });
      const el = h('section', { class: 'play camino' },
        h('div', { class: 'bar' }, h('div', { class: 'bar-top' }, codeTag, roundMark), h('div', { class: 'prog', 'aria-hidden': 'true' }, progFill)),
        seals, boardBox, stage, foot, say);

      let boardKey = '', cardKey = '', mode = '', narrowMini = null, boardStr = '', boardTheme = 0;
      const f2 = (n) => String(Math.round(n * 100) / 100);
      let B = null;                    // partes del camino: celdas, fichas, mini recorrido
      let st = {}, ft = {};            // referencias de la tarjeta y del pie actuales
      const W = {};                    // uid -> { shown, goal, wait, next, step }: las fichas caminan paso a paso
      const where = {};                // uid -> casilla donde se ve la ficha ahora
      let walkTimer = 0, moveSeen = -1, rolled = -1;
      let winRoot = null, winActions = null, winHidden = -1, winReopen = null; // la ventana flotante del dado

      /* ---------- el camino ---------- */
      function buildBoard(s) {
        const len = s.board.length;
        const ol = h('ol', { class: 'board', 'aria-label': `Camino de ${len} casillas` });
        const art = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        art.setAttribute('class', 'art');
        art.setAttribute('aria-hidden', 'true');
        art.setAttribute('focusable', 'false');
        const map = h('div', { class: 'map' }, art, ol);
        const cells = [];
        for (let i = 0; i < len; i++) {
          const sq = SH.squareInfo(s.board, i);
          const cls = ['cell'];
          if (sq.kind === 'q') cls.push('k-' + sq.cat);
          else if (sq.kind === 'start') cls.push('start');
          else if (sq.kind === 'gate') cls.push('gate');
          else cls.push('lm', 'lm-' + (LM_CLASS[sq.kind] || 'again'));
          const toks = h('span', { class: 'toks n0' });
          const li = h('li', { class: cls.join(' ') },
            i === 0 || i === len - 1 ? null : h('span', { class: 'no', 'aria-hidden': 'true' }, String(i)),
            h('span', { class: 'ic', 'aria-hidden': 'true' }, sq.icon),
            toks);
          cells.push({ li, toks, sq });
          ol.append(li);
        }
        const chips = {}, minis = {};
        s.roster.forEach((uid, i) => {
          const p = P(s, uid);
          const mk = (extra) => h('span', { class: 'pc' + (extra ? ' ' + extra : ''), style: `--c:var(--seat${i})`, 'aria-hidden': 'true' }, avatarOf(p.av).e);
          chips[uid] = mk('');
          minis[uid] = mk('mc r' + (i % 2));
        });
        const fill = h('i');
        const mini = h('div', { class: 'mini', hidden: true, 'aria-hidden': 'true' },
          h('span', { class: 'rail' }, fill),
          h('span', { class: 'end s' }, SQUARES.S.icon),
          h('span', { class: 'end f' }, SQUARES.F.icon),
          h('div', { class: 'track' }, Object.values(minis)));
        B = { len, last: len - 1, map, art, ol, cells, chips, minis, mini, fill };
        for (const uid of Object.keys(where)) delete where[uid];
        for (const uid of Object.keys(W)) delete W[uid];
        boardBox.replaceChildren(map, mini, buildLegend(s));
        mode = ''; narrowMini = null;
      }

      function buildLegend(s) {
        const cats = SH.ALL_CATS.filter((c) => s.board.includes(SH.CAT_LETTER[c]));
        return h('details', { class: 'legend-box' },
          h('summary', null, 'Leyenda y reglas'),
          h('div', { class: 'lg' },
            s.lv ? h('p', null, `Esta partida tiene ${s.lv.total} niveles de 35 casillas, de fácil a muy difícil. Quien acierta primero la pregunta de la puerta gana 3 ★ y el nivel termina para todos; cada acierto suma 1 ★. Al final se premia con el gozo en el Señor.`) : null,
            h('p', null, 'Tira el dado y avanza. Si caes en una casilla de pregunta, respóndela: si aciertas te quedas; si fallas, vuelves a la casilla de donde saliste. Con un 6 y un acierto, tiras otra vez. Todos pueden responder, pero solo la respuesta de quien tiró mueve su ficha; las demás suman aciertos. Para entrar a la Ciudad Celestial hay que acertar la pregunta de la puerta.'),
            h('ul', { class: 'lg-list' }, cats.map((c) => h('li', null, h('span', { class: 'em', 'aria-hidden': 'true' }, CAT_ICONS[c]), h('span', null, h('strong', null, CATS[c]), ' · pregunta')))),
            h('ul', { class: 'lg-list' }, SH.boardLandmarks(s.board).map((code) => {
              const q = SQUARES[code];
              return h('li', null, h('span', { class: 'em', 'aria-hidden': 'true' }, q.icon), h('span', null, h('strong', null, q.name), ' · ', q.short));
            }))));
      }

      /* Dibuja el mapa y pone cada casilla en su sitio (el camino serpentea de abajo hacia arriba). */
      function layout(wide) {
        const A = window.CaminoArt.build(boardStr, wide, boardTheme);
        B.art.setAttribute('viewBox', `0 0 ${A.W} ${A.H}`);
        B.art.innerHTML = A.art;
        B.map.style.setProperty('--ar', `${A.W} / ${A.H}`);
        B.map.dataset.mode = wide ? 'wide' : 'narrow';
        B.ol.style.setProperty('--cw', f2(A.cell / A.W * 100));
        B.cells.forEach((c, i) => {
          const p = A.cells[i];
          c.li.style.setProperty('--x', f2(p.x / A.W * 100));
          c.li.style.setProperty('--y', f2(p.y / A.H * 100));
        });
      }

      function describeCell(s, i) {
        const c = B.cells[i];
        const here = Object.keys(where).filter((u) => where[u] === i).map((u) => P(s, u).name);
        const sq = c.sq;
        const what = sq.kind === 'q' ? sq.name : sq.kind === 'start' ? sq.name : sq.kind === 'gate' ? sq.name : `${sq.name}: ${sq.short}`;
        const label = `${cellName(s, i)}. ${what}.` + (here.length ? ' Aquí: ' + here.join(', ') + '.' : '');
        c.li.setAttribute('aria-label', label);
        c.li.setAttribute('title', `${cellName(s, i)}: ${what}`);
      }
      function refreshCell(s, i) {
        const c = B.cells[i];
        const n = c.toks.childElementCount;
        c.toks.className = 'toks n' + Math.min(4, n);
        c.li.classList.toggle('occ', n > 0);
        describeCell(s, i);
      }

      /* Pone la ficha de uid en la casilla idx (y la del recorrido corto). */
      function place(s, uid, idx, hop) {
        const prev = where[uid];
        const chip = B.chips[uid];
        if (!chip || !B.cells[idx]) return;
        B.cells[idx].toks.append(chip);
        where[uid] = idx;
        if (prev !== undefined && prev !== idx) refreshCell(s, prev);
        refreshCell(s, idx);
        if (hop && !reduced()) { chip.classList.remove('hop'); void chip.offsetWidth; chip.classList.add('hop'); }
        B.minis[uid].style.left = (idx / B.last * 100).toFixed(2) + '%';
        let lead = 0;
        for (const u of Object.keys(where)) lead = Math.max(lead, where[u]);
        B.fill.style.width = (lead / B.last * 100).toFixed(2) + '%';
      }

      /* Las fichas caminan casilla a casilla hacia su meta; si la diferencia es enorme o la pestaña está oculta, saltan. */
      function goalTo(s, uid, to, o) {
        const w = W[uid] || (W[uid] = { shown: null, goal: null, wait: 0, next: 0, step: 200 });
        const now = Date.now();
        if (w.shown === null || (o && o.snap) || Math.abs(to - w.shown) > 14 || document.hidden || reduced()) {
          w.shown = to; w.goal = to; place(s, uid, to, false);
          return;
        }
        if (w.goal !== to) {
          w.goal = to;
          w.step = (o && o.step) || 200;
          w.wait = now + ((o && o.delay) || 0);
        }
        if (w.shown !== w.goal) kick();
      }
      function kick() { if (!walkTimer) walkTimer = setTimeout(walkLoop, 40); }
      function walkLoop() {
        walkTimer = 0;
        if (!el.isConnected || !B) return;
        const s = On.snap;
        if (!s) return;
        const t = Date.now();
        let busy = false;
        for (const uid of Object.keys(W)) {
          const w = W[uid];
          if (w.shown === w.goal) continue;
          busy = true;
          if (t < w.wait || t < w.next) continue;
          w.shown += Math.sign(w.goal - w.shown);
          w.next = t + w.step;
          place(s, uid, w.shown, true);
        }
        if (busy) walkTimer = setTimeout(walkLoop, 40);
      }

      /* Forma del mapa según el ancho (apaisado o vertical), recorrido corto en pantallas angostas durante la pregunta. */
      function syncLayout(s) {
        const wide = window.innerWidth >= 640;
        const want = wide ? 'wide' : 'narrow';
        if (want !== mode) { mode = want; boardStr = s.board; boardTheme = s.lv ? s.lv.theme : 0; layout(wide); }
        const mini = !wide && (s.phase === 'question' || s.phase === 'reveal' || s.phase === 'final');
        if (mini !== narrowMini) { narrowMini = mini; B.map.hidden = mini; B.mini.hidden = !mini; }
      }

      function syncTokens(s) {
        const last = B.last;
        for (const uid of s.roster) {
          const p = P(s, uid);
          let to = clamp(s.pos[uid] || 0, 0, last);
          let o;
          if (s.phase === 'move' && uid === s.turn && s.die) {
            // la ficha camina por el dado: en la foto todavía no está en su casilla de llegada
            to = clamp(s.die.to, 0, last);
            if (moveSeen !== s.turnN) {
              moveSeen = s.turnN;
              const steps = to - s.die.from;
              const spare = (s.nextMs || 0) - (steps * 240 + 350);
              o = { step: 240, delay: clamp(spare, 0, ROLL_MS), snap: spare < -150 };
            }
          } else if (s.phase === 'event' || s.phase === 'reveal') {
            o = { step: 170, delay: s.phase === 'reveal' ? 900 : 450 };
          }
          goalTo(s, uid, to, o);
          const chip = B.chips[uid];
          chip.classList.toggle('active', uid === s.turn && s.phase !== 'final');
          const gone = !!(p.left || p.off);
          chip.classList.toggle('gone', gone);
          B.minis[uid].classList.toggle('gone', gone);
          B.minis[uid].classList.toggle('active', uid === s.turn && s.phase !== 'final');
        }
      }

      /* ---------- marcador ---------- */
      function renderSeals(s) {
        const answered = new Set(s.phase === 'question' ? s.answered || [] : []);
        seals.replaceChildren(...s.roster.map((uid, i) => {
          const p = P(s, uid);
          const pos = s.pos[uid] || 0;
          const here = s.phase === 'final' && s.winner === uid ? 'Ciudad Celestial' : s.phase === 'level' && pos >= B.last ? 'Cruzó la puerta' : pos === 0 ? 'Salida' : pos >= B.last ? 'En la puerta' : 'Casilla ' + pos;
          const turn = uid === s.turn && s.phase !== 'final';
          const hits = s.hits[uid] || 0;
          return h('li', {
            class: 'seal' + (uid === s.you ? ' me' : '') + (turn ? ' turn' : '') + (p.left || p.off ? ' gone' : ''),
            style: `--c:var(--seat${i})`, 'aria-current': turn ? 'true' : null,
          },
          h('span', { class: 'tok', 'aria-hidden': 'true' }, avatarOf(p.av).e),
          h('span', { class: 'who' }, turn ? h('span', { class: 'dc', 'aria-hidden': 'true' }, '🎲 ') : null, p.name || 'Jugador', uid === s.you && !s.shared ? h('span', { class: 'you' }, ' (tú)') : null),
          h('span', { class: 'sc' }, h('span', { class: 'ps' }, here), s.lv ? h('span', { class: 'ht', 'aria-label': plural(stars(s, uid), 'estrella', 'estrellas') }, '★ ' + stars(s, uid)) : h('span', { class: 'ht', 'aria-label': plural(hits, 'acierto', 'aciertos') }, '✓ ' + hits)),
          answered.has(uid) ? h('span', { class: 'done', 'aria-label': 'Ya respondió' }, '✓') : null);
        }));
      }

      /* ---------- tarjetas por fase ---------- */
      function buildCard(s) {
        st = {};
        setWin(null);
        if (s.phase === 'roll') buildRoll(s);
        else if (s.phase === 'move') buildMove(s);
        else if (s.phase === 'event') buildEvent(s);
        else if (s.phase === 'question') buildQuestion(s);
        else if (s.phase === 'reveal') buildReveal(s);
        else if (s.phase === 'level') buildLevel(s);
        else buildFinal(s);
        buildFoot(s);
      }

      /* ---------- la ventana flotante del dado ---------- */
      function setWin(node) {
        if (winRoot) winRoot.remove();
        winRoot = node; winActions = null; winReopen = null;
        if (node) el.appendChild(node);
      }
      function hideWin() {
        const s = On.snap;
        if (!winRoot || !s) return;
        winHidden = s.turnN;
        winRoot.classList.add('min');
        if (winReopen) winReopen.hidden = false;
      }
      function showWin() {
        winHidden = -1;
        if (winRoot) winRoot.classList.remove('min');
        if (winReopen) winReopen.hidden = true;
        const b = st.btn; if (b) { try { b.focus({ preventScroll: true }); } catch (e) { /* ignorar */ } }
      }
      /* Una ventana que flota sobre el tablero, con el peregrino camino a la Ciudad Celestial de fondo. */
      function diceWindow(s, low) {
        const C = window.CaminoArt.diceScene(s.lv ? s.lv.theme : 1);
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('class', 'dw-scene'); svg.setAttribute('viewBox', `0 0 ${C.W} ${C.H}`);
        svg.setAttribute('preserveAspectRatio', 'xMidYMid slice');
        svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('focusable', 'false');
        svg.innerHTML = C.art;
        const body = h('div', { class: 'dw-body' });
        const close = low ? null : h('button', { class: 'dw-x', type: 'button', 'aria-label': 'Ocultar el dado para ver el tablero', title: 'Ocultar', onclick: hideWin }, '✕');
        const root = h('div', { class: 'dwrap' + (low ? ' low' : '') }, h('aside', { class: 'dicewin', 'aria-label': 'El dado' }, svg, close, body));
        return { root, body };
      }

      function doRoll() {
        const s = On.snap;
        if (!s || s.phase !== 'roll' || s.turn !== s.you || rolled === s.turnN) return;
        const sent = send({ t: 'roll', n: s.turnN });
        if (!sent) { toast('Sin conexión. Espera un momento y vuelve a intentarlo.'); return; }
        const n = s.turnN;
        rolled = n;
        // si el envío falla más tarde (la versión de Claude lo guarda en la base de datos), se puede volver a intentar
        if (sent.then) sent.then((ok) => { if (ok === false && rolled === n) { rolled = -1; toast('No se pudo enviar la tirada. Inténtalo de nuevo.'); const cur = On.snap; if (cur) patchRoll(cur); } });
        patchRoll(s);
      }

      function buildRoll(s) {
        const me = s.turn === s.you;
        const die = Die();
        die.show(null);
        const btn = me ? h('button', { id: 'roll', class: 'btn primary big', type: 'button', onclick: doRoll }, '🎲 Tirar el dado') : null;
        const num = h('span', { class: 't-num' }, '');
        const fill = h('i');
        const timer = h('div', { class: 'timer', role: 'timer', 'aria-label': 'Tiempo para tirar' }, num, h('div', { class: 't-bar' }, fill));
        const info = h('p', { class: 'rollinfo dw-chip' });
        st = { btn, num, fill, timer, info, cta: btn };
        const title = me && !s.shared ? 'Es tu turno' : 'Turno de ' + P(s, s.turn).name;
        const W = diceWindow(s, false);
        W.body.append(
          h('div', { class: 'dw-chip dw-who' }, tokenOf(s, s.turn), h('h2', null, title)),
          die.el, info, btn, timer,
          ...(s.skipped || []).map((k) => h('p', { class: 'note-line dw-chip' }, skipText(s, k))));
        const reopen = h('button', { class: 'btn small quiet', type: 'button', onclick: showWin }, '🎲 Mostrar el dado');
        stage.replaceChildren(h('article', { class: 'leaf enter' },
          h('div', { class: 'whose' }, tokenOf(s, s.turn), h('h2', null, title)),
          h('p', { class: 'dw-hint' }, 'El dado flota sobre el tablero.'), reopen));
        setWin(W.root);
        winReopen = reopen;
        const hidden = winHidden === s.turnN;
        W.root.classList.toggle('min', hidden);
        reopen.hidden = !hidden;
        if (btn && !hidden) { try { btn.focus({ preventScroll: true }); } catch (e) { /* ignorar */ } }
      }

      function buildMove(s) {
        const d = s.die;
        const me = second(s, s.turn);
        const steps = d.to - d.from;
        const die = Die();
        const text = h('p', { class: 'mvtext dw-chip' }, me ? 'Tirando el dado…' : `${P(s, s.turn).name} tira el dado…`);
        const spare = (s.nextMs || 0) - (steps * 240 + 350);
        die.roll(d.v, clamp(spare, 0, ROLL_MS), () => { text.textContent = moveText(s); });
        st = { cta: null };
        const W = diceWindow(s, true);
        const acts = h('div', { class: 'dw-actions' });
        W.body.append(h('div', { class: 'dw-chip dw-who' }, tokenOf(s, s.turn), h('h2', null, me ? 'Tu tirada' : 'Tirada de ' + P(s, s.turn).name)), die.el, text, acts);
        stage.replaceChildren(h('article', { class: 'leaf enter' },
          h('div', { class: 'whose' }, tokenOf(s, s.turn), h('h2', null, me ? 'Tu tirada' : 'Tirada de ' + P(s, s.turn).name))));
        setWin(W.root);
        winActions = acts;
      }

      function buildEvent(s) {
        const ev = s.ev;
        const sq = SQUARES[ev.code];
        const me = second(s, s.turn);
        st = { cta: null };
        stage.replaceChildren(h('article', { class: 'leaf enter evt lm-' + (LM_CLASS[sq.kind] || 'again') },
          h('div', { class: 'evt-top' },
            h('span', { class: 'numeral sqi', 'aria-hidden': 'true' }, sq.icon),
            h('div', null,
              h('h2', { class: 'evt-name' }, sq.name),
              h('p', { class: 'evt-who' }, `${me ? 'Tu peregrino llegó' : P(s, s.turn).name + ' llegó'} a ${ref(s, ev.from)}.`))),
          h('p', { class: 'flavor' }, sq.text),
          h('p', { class: 'effect' }, effectLine(s, ev, s.turn))));
      }

      /* Línea con el sabor del nivel: «Un paso firme en el camino angosto.» */
      function lvLine(s, kind) {
        const T = theme(s);
        if (!T) return null;
        const text = kind === 'gate' ? T.gate : T.lines[(s.q || 0) % T.lines.length];
        return h('p', { class: 'lvline' }, h('span', { class: 'lvtag' }, `Nivel ${s.lv.n} · ${T.name}`), ' ', text);
      }

      function buildQuestion(s) {
        const Qd = s.Q;
        const c = s.camp;
        const me = second(s, s.turn);
        const nm = P(s, s.turn).name;
        const sq = SH.squareInfo(s.board, c.to);
        const optBtns = Qd.opts.map((t, i) => h('button', { class: 'opt', type: 'button', onclick: () => pick(i) },
          h('span', { class: 'ltr', 'aria-hidden': 'true' }, 'ABCD'[i]),
          h('span', { class: 'otxt' }, t),
          h('span', { class: 'mark', 'aria-hidden': 'true' })));
        const num = h('span', { class: 't-num' }, '');
        const fill = h('i');
        const timer = h('div', { class: 'timer', role: 'timer', 'aria-label': 'Tiempo restante' }, num, h('div', { class: 't-bar' }, fill));
        const status = h('p', { class: 'qstatus', 'aria-live': 'polite' });
        let who;
        if (c.gate) who = me ? `Estás ante ${gateRef(s)}: responde bien para ${s.lv && s.lv.n < s.lv.total ? 'pasar' : 'entrar'}.` : `${nm} está ante ${gateRef(s)}.`;
        else if (c.hard) who = me ? `${sq.name}: pregunta difícil. Si aciertas, avanzas 2 casillas más.` : `${nm} responde una pregunta difícil en ${sq.name}.`;
        else who = me ? `Respondes para quedarte en ${ref(s, c.to)}.` : `${nm} responde para quedarse en ${ref(s, c.to)}.`;
        st = { optBtns, num, fill, timer, status };
        stage.replaceChildren(h('article', { class: 'leaf enter' },
          h('div', { class: 'leaf-top' },
            h('span', { class: 'numeral sqi', 'aria-hidden': 'true' }, c.gate ? gateSq(s).icon : sq.icon),
            h('div', { class: 'qhead' },
              h('span', { class: 'chip' }, (CAT_ICONS[Qd.cat] || '') + ' ' + (CATS[Qd.cat] || '')),
              h('span', { class: 'qwho' }, who)),
            timer),
          lvLine(s, c.gate ? 'gate' : 'q'),
          h('h2', { class: 'qtext' }, Qd.text),
          h('ol', { class: 'opts' }, optBtns.map((b) => h('li', null, b))),
          status));
      }

      function buildReveal(s) {
        const Qd = s.Q;
        const res = s.res || {};
        const [vi, vt, vc] = verdict(s);
        const optEls = Qd.opts.map((t, i) => {
          const pickers = s.roster.filter((uid) => res[uid] && res[uid].c === i);
          const mine = !!(res[s.you] && res[s.you].c === i);
          const right = i === Qd.correct;
          const cls = 'opt static' + (right ? ' correct' : mine ? ' wrong' : ' faded');
          const mark = right ? (mine && !s.shared ? '✓ Acertaste' : '✓ Correcta') : mine ? (s.shared ? '✗ Elegida' : '✗ Tu respuesta') : '';
          return h('li', { class: 'opt-wrap' },
            h('div', { class: cls },
              h('span', { class: 'ltr', 'aria-hidden': 'true' }, 'ABCD'[i]), h('span', { class: 'otxt' }, t), h('span', { class: 'mark' }, mark)),
            pickers.length ? h('div', { class: 'pickers' },
              pickers.map((uid) => h('span', { class: 'pk', style: `--c:var(--seat${seatOf(s, uid)})`, 'aria-hidden': 'true' }, avatarOf(P(s, uid).av).e)),
              h('span', { class: 'sr' }, 'La eligieron: ' + pickers.map((uid) => P(s, uid).name).join(', '))) : null);
        });
        const rows = h('ul', { class: 'results' }, s.roster.filter((uid) => !s.shared || uid === s.mv.uid).map((uid) => {
          const r = res[uid];
          const detail = !r || r.c < 0 ? 'Sin respuesta' : r.ok ? `Acertó en ${(r.ms / 1000).toFixed(1)} s` : 'Falló';
          const role = uid === s.mv.uid ? (s.mv.gate ? ' · intentaba entrar' : ' · tiró') : '';
          return h('li', { style: `--c:var(--seat${seatOf(s, uid)})` },
            h('span', { class: 'pk', 'aria-hidden': 'true', style: `--c:var(--seat${seatOf(s, uid)})` }, avatarOf(P(s, uid).av).e),
            h('span', null, h('span', { class: 'rn' }, P(s, uid).name), h('br'), h('span', { class: 'rd' }, detail + role)),
            h('span', { class: 'rp' + (r && r.ok ? '' : ' zero') }, !r || r.c < 0 ? '–' : r.ok ? '✓' : '✗'));
        }));
        const c = s.camp;
        const sq = SH.squareInfo(s.board, c.to);
        stage.replaceChildren(h('article', { class: 'leaf enter' },
          h('div', { class: 'leaf-top' },
            h('span', { class: 'numeral sqi', 'aria-hidden': 'true' }, c.gate ? gateSq(s).icon : sq.icon),
            h('span', { class: 'chip' }, (CAT_ICONS[Qd.cat] || '') + ' ' + (CATS[Qd.cat] || ''))),
          h('div', { class: 'verdict ' + vc }, h('span', { class: 'vi', 'aria-hidden': 'true' }, vi), h('span', null, vt)),
          theme(s) ? h('p', { class: 'lvline' }, h('span', { class: 'lvtag' }, `Nivel ${s.lv.n}`), ' ', s.mv.gate && s.mv.ok ? theme(s).gate : s.mv.ok ? theme(s).ok : theme(s).bad) : null,
          h('h2', { class: 'qtext' }, Qd.text),
          h('ol', { class: 'opts' }, optEls),
          h('div', { class: 'reveal-grid' },
            rows,
            h('div', { class: 'explain' }, Qd.expl, Qd.ref ? h('span', { class: 'ref' }, 'Referencia: ' + Qd.ref) : null))));
      }

      /* Pausa entre niveles: quién cruzó primero, cómo van las estrellas y qué viene. */
      function buildLevel(s) {
        const up = s.up;
        const T = theme(s);
        const next = LV_THEMES[SH.themeOf(s.lv.total, up.to)];
        const win = up.uid;
        const me = second(s, win);
        const order = s.roster.slice().sort((a, b) => stars(s, b) - stars(s, a) || seatOf(s, a) - seatOf(s, b));
        const rows = h('ul', { class: 'results lvrows' }, order.map((uid) => h('li', { style: `--c:var(--seat${seatOf(s, uid)})` },
          h('span', { class: 'pk', 'aria-hidden': 'true', style: `--c:var(--seat${seatOf(s, uid)})` }, avatarOf(P(s, uid).av).e),
          h('span', null, h('span', { class: 'rn' }, P(s, uid).name), h('br'), h('span', { class: 'rd' }, `${plural((s.wins && s.wins[uid]) || 0, 'nivel ganado', 'niveles ganados')} · ${plural(s.hits[uid] || 0, 'acierto', 'aciertos')}`)),
          h('span', { class: 'rp' }, '★ ' + stars(s, uid)))));
        st = { cta: null };
        stage.replaceChildren(h('article', { class: 'leaf enter lvup' },
          h('div', { class: 'leaf-top' },
            h('span', { class: 'numeral sqi', 'aria-hidden': 'true' }, gateSq(s).icon),
            h('div', { class: 'qhead' },
              h('h2', { class: 'evt-name' }, `¡Nivel ${up.from} superado!`),
              h('p', { class: 'evt-who' }, me ? '¡Cruzaste primero la puerta! Ganas 3 ★.' : `${P(s, win).name} cruzó primero la puerta y gana 3 ★.`))),
          h('p', { class: 'flavor' }, T.gate),
          rows,
          h('div', { class: 'nextlv' },
            h('span', { class: 'lvtag' }, `Sigue · Nivel ${up.to} de ${s.lv.total}`),
            h('h3', null, next.name, ' ', h('span', { class: 'stars', 'aria-label': `Dificultad: ${next.diff}` }, starRow(next.stars))),
            h('p', { class: 'rd' }, `${next.diff}. ${next.places}.`),
            h('p', { class: 'flavor' }, next.intro))));
      }

      function buildFinal(s) {
        const order = s.order || s.roster;
        const by = (uid) => P(s, uid);
        const last = B.last;
        const top = order[0];
        let title, sub;
        if (s.lv) {
          title = second(s, top) ? '¡Ganaste el Progreso del Peregrino!' : `${by(top).name} ganó el Progreso del Peregrino`;
          sub = s.ended ? `El anfitrión terminó la partida en el nivel ${s.lv.n} de ${s.lv.total}.` : `Llegaron a la Ciudad Celestial tras ${s.lv.total} niveles. Gozo en el Señor.`;
        } else if (s.winner) {
          title = second(s, s.winner) ? '¡Llegaste a la Ciudad Celestial!' : `${by(s.winner).name} llegó a la Ciudad Celestial`;
          sub = 'Respondió bien la pregunta de la puerta y entró.';
        } else {
          title = 'Partida terminada';
          sub = order.length > 1 ? `El anfitrión terminó la partida. Va primero ${by(top).name}.` : 'Terminaste la partida.';
        }
        const at = (uid) => s.lv ? '★ ' + stars(s, uid) : (s.winner === uid ? 'Ciudad Celestial' : s.pos[uid] === 0 ? 'Salida' : s.pos[uid] >= last ? 'En la puerta' : 'Casilla ' + s.pos[uid]);
        const podium = h('div', { class: 'podium', role: 'list' }, [order[1], order[0], order[2], order[3]].filter(Boolean).map((uid) => {
          const rank = order.indexOf(uid) + 1;
          return h('div', { class: 'pod p' + Math.min(rank, 4), role: 'listitem', style: `--c:var(--seat${seatOf(s, uid)})` },
            h('span', { class: 'tok', 'aria-hidden': 'true' }, avatarOf(by(uid).av).e),
            h('span', { class: 'nm' }, by(uid).name),
            h('span', { class: 'pts' }, at(uid)),
            h('div', { class: 'step', 'aria-label': 'Puesto ' + rank }, String(rank)));
        }));
        const table = h('div', { class: 'table-wrap' }, h('table', { class: 'tbl tbl-camino' },
          h('thead', null, h('tr', null, h('th', null, '#'), h('th', null, 'Jugador'), h('th', null, s.lv ? 'Niveles ganados' : 'Llegó a'), h('th', { class: 'num' }, s.lv ? 'Estrellas · aciertos' : 'Aciertos'))),
          h('tbody', null, order.map((uid, i) => h('tr', null,
            h('td', null, String(i + 1)), h('td', null, avatarOf(by(uid).av).e + ' ' + by(uid).name),
            h('td', null, s.lv ? String((s.wins && s.wins[uid]) || 0) : at(uid)), h('td', { class: 'num' }, s.lv ? `★ ${stars(s, uid)} · ✓ ${s.hits[uid] || 0}` : String(s.hits[uid] || 0)))))));
        const maxHits = Math.max(0, ...order.map((uid) => s.hits[uid] || 0));
        const sages = maxHits > 0 ? order.filter((uid) => (s.hits[uid] || 0) === maxHits) : [];
        const v = s.lv ? JOY_VERSES[(s.verse || 0) % JOY_VERSES.length] : VERSES_CAMINO[(s.verse || 0) % VERSES_CAMINO.length];
        let scene = null;
        if (s.lv && !s.ended) {
          const C = window.CaminoArt.celebrate();
          const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
          svg.setAttribute('class', 'celebrate'); svg.setAttribute('viewBox', `0 0 ${C.W} ${C.H}`);
          svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', 'Los peregrinos celebran en la Ciudad Celestial');
          svg.innerHTML = C.art;
          scene = svg;
        }
        stage.replaceChildren(h('article', { class: 'leaf enter' },
          h('div', { class: 'final' },
            scene,
            h('h2', null, title),
            h('p', { class: 'lede' }, sub),
            podium, table,
            sages.length ? h('p', { class: 'award' }, h('strong', null, '📖 Sabio del camino: '), sages.map((uid) => by(uid).name).join(' y '), ` (${plural(maxHits, 'acierto', 'aciertos')})`) : null,
            h('blockquote', { class: 'verse', style: 'margin:0' }, '«' + v[0] + '»', h('cite', null, v[1])))));
      }

      function skipWait() {
        const s = On.snap;
        if (!s) return;
        if (s.phase === 'reveal') send({ t: 'next', q: s.q });
        else if (s.phase === 'move' || s.phase === 'event' || s.phase === 'level') send({ t: 'next', n: s.turnN });
      }

      function buildFoot(s) {
        ft = {};
        const items = [];
        if (s.phase === 'move' || s.phase === 'event' || s.phase === 'reveal' || s.phase === 'level') {
          ft.next = h('button', { id: 'next', class: 'btn primary', type: 'button', onclick: skipWait }, 'Continuar');
          ft.info = h('span', { class: 'grow' });
          st.cta = ft.next;
          if (s.phase === 'move' && winActions) winActions.replaceChildren(ft.next, ft.info);
          else items.push(ft.next, ft.info);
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
        if (s.phase !== 'final' && s.host === s.you) {
          items.push(confirmButton('endgame', 'Terminar partida', 'Toca de nuevo para terminar', () => { if (!send({ t: 'end' })) toast('Sin conexión. Espera un momento y vuelve a intentarlo.'); }));
        }
        items.push(confirmButton('exit', s.phase === 'final' ? 'Volver al inicio' : 'Salir de la partida', 'Toca de nuevo para salir', leaveRoom, 'spacer'));
        foot.replaceChildren(...items);
      }

      /* ---------- respuestas ---------- */
      const choice = (s, q) => {
        if (s.q === q && s.mine !== null && s.mine !== undefined) return s.mine;
        return On.pending && On.pending.q === q ? On.pending.c : undefined;
      };
      function pick(i) {
        const s = On.snap;
        if (!s || s.phase !== 'question' || !inGame(s) || choice(s, s.q) !== undefined || !isOpen()) return;
        if (Date.now() >= On.endsAt) return;
        if (!send({ t: 'answer', q: s.q, c: i })) { toast('Sin conexión. Tu respuesta no se envió; espera a que vuelva.'); return; }
        On.pending = { q: s.q, c: i };
        patch(s);
      }

      /* ---------- parches en vivo ---------- */
      function patchRoll(s) {
        if (!st.timer) return;
        const total = s.totalMs || 25000;
        const left = clamp(On.endsAt - Date.now(), 0, total);
        st.num.textContent = String(Math.ceil(left / 1000));
        st.fill.style.transform = `scaleX(${(left / total).toFixed(3)})`;
        st.timer.classList.toggle('low', left <= 5000);
        const me = s.turn === s.you;
        if (st.btn) st.btn.disabled = !isOpen() || rolled === s.turnN;
        let msg;
        if (me) msg = !isOpen() ? 'Sin conexión. Reconectando…' : rolled === s.turnN ? 'Tirando…' : 'Lanza el dado con el botón. Arrástralo para verlo desde otros ángulos.';
        else if ((s.players[s.turn] || {}).off) msg = `${P(s, s.turn).name} está sin conexión. Si no vuelve enseguida, se le pasa el turno.`;
        else msg = `Esperando la tirada de ${P(s, s.turn).name}…`;
        if (st.info.textContent !== msg) st.info.textContent = msg;
      }

      function patchQuestion(s) {
        if (!st.timer) return;
        const total = s.totalMs || 20000;
        const left = clamp(On.endsAt - Date.now(), 0, total);
        st.num.textContent = String(Math.ceil(left / 1000));
        st.fill.style.transform = `scaleX(${(left / total).toFixed(3)})`;
        st.timer.classList.toggle('low', left <= 5000);
        const mine = choice(s, s.q);
        const can = inGame(s) && mine === undefined && left > 0 && isOpen();
        st.optBtns.forEach((b, i) => {
          b.disabled = !can;
          b.classList.toggle('picked', mine === i);
          b.classList.toggle('dim', mine !== undefined && mine !== i);
          b.setAttribute('aria-pressed', String(mine === i));
        });
        const answered = new Set(s.answered || []);
        const active = s.roster.filter((uid) => !(s.players[uid] || {}).left).length;
        const me = s.turn === s.you;
        let msg;
        if (!inGame(s)) msg = 'Saliste de esta partida. Puedes seguir mirando.';
        else if (!isOpen() && mine === undefined) msg = 'Sin conexión. Reconectando…';
        else if (mine !== undefined) msg = `Respuesta enviada. Esperando a los demás (${answered.size} de ${active}).`;
        else if (left <= 0) msg = 'Se acabó el tiempo. Esperando el resultado…';
        else {
          msg = me ? 'Elige una respuesta para quedarte en la casilla.' : `Tu respuesta no mueve tu ficha, pero suma un acierto.`;
          if (finePointer) msg += ' Puedes usar las teclas A, B, C y D.';
        }
        if (st.status.textContent !== msg) st.status.textContent = msg;
      }

      function patchFoot(s) {
        if (ft.next) {
          const can = s.host === s.you || s.turn === s.you;
          ft.next.hidden = !can;
          const secs = Math.max(0, Math.ceil((On.nextAt - Date.now()) / 1000));
          ft.info.textContent = s.phase === 'reveal' || s.phase === 'level' ? `Sigue en ${secs} s.` : `Continúa en ${secs} s.`;
        }
        if (ft.again) {
          const can = s.host === s.you;
          if (ft.join) {
            // la revancha es otra sala: el anfitrión la crea y los demás se unen con un botón
            ft.again.hidden = !can || !!s.rematch;
            ft.join.hidden = can || !s.rematch;
            ft.info.textContent = can || s.rematch ? '' : 'El anfitrión puede crear una revancha.';
          } else {
            ft.again.hidden = !can;
            ft.info.textContent = can ? '' : 'El anfitrión puede iniciar una revancha; verás la sala de espera cuando lo haga.';
          }
        }
      }

      function patch(s) {
        renderSeals(s);
        if (s.phase === 'roll') patchRoll(s);
        else if (s.phase === 'question') patchQuestion(s);
        patchFoot(s);
      }

      /* ---------- ciclo de la vista ---------- */
      function update() {
        const s = On.snap;
        if (!s || !s.board) return;
        const bk = (s.lv ? s.lv.n + ':' : '') + s.board + '|' + s.roster.join(',');
        if (bk !== boardKey) { boardKey = bk; cardKey = ''; moveSeen = -1; rolled = -1; buildBoard(s); }
        codeTag.textContent = s.code;
        roundMark.textContent = s.phase === 'final' ? 'Fin de la partida' : s.lv ? `Nivel ${s.lv.n} de ${s.lv.total} · ${LV_THEMES[s.lv.theme].name} · Turno ${s.turnN}` : `Turno ${s.turnN}`;
        let lead = 0;
        for (const uid of s.roster) lead = Math.max(lead, s.pos[uid] || 0);
        progFill.style.width = (lead / B.last * 100).toFixed(1) + '%';
        syncLayout(s);
        syncTokens(s);
        const ck = `${s.phase}:${s.turnN}:${s.q}`;
        if (ck !== cardKey) {
          cardKey = ck;
          buildCard(s);
          say.textContent = announceText(s);
        }
        patch(s);
      }
      function tick() {
        const s = On.snap;
        if (!s || !B || cardKey !== `${s.phase}:${s.turnN}:${s.q}`) return;
        syncLayout(s);
        if (s.phase === 'roll') patchRoll(s);
        else if (s.phase === 'question') patchQuestion(s);
        patchFoot(s);
      }

      /* Teclado: A, B, C, D o 1 a 4 para responder; Enter, espacio o T para tirar o continuar. */
      function onKey(e) {
        const s = On.snap;
        if (!s) return;
        if (s.phase === 'question' && e.key.length === 1) {
          const k = e.key.toLowerCase();
          const i = 'abcd'.indexOf(k) >= 0 ? 'abcd'.indexOf(k) : '1234'.indexOf(k);
          if (i >= 0) { pick(i); return; }
        }
        const a = document.activeElement;
        const onControl = a && a !== document.body && ['BUTTON', 'A', 'SUMMARY', 'INPUT'].includes(a.tagName);
        const wants = e.key === 'Enter' || e.key === ' ' || (s.phase === 'roll' && e.key.toLowerCase() === 't');
        if (wants && !onControl && st.cta && !st.cta.disabled && !st.cta.hidden) { e.preventDefault(); st.cta.click(); }
      }

      return { el, update, tick, onKey };
    };
  };
})();
