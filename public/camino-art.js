/*
 * Sabios del Libro · el mapa ilustrado del Progreso del Peregrino.
 *
 * Calcula dónde va cada casilla (un camino que serpentea de abajo hacia arriba, como en un juego de
 * mesa de recorrido) y dibuja el paisaje de fondo con los lugares del libro «El Progreso del Peregrino»
 * de John Bunyan: la Ciudad de Destrucción, el Pantano del Desaliento, la Puerta Estrecha, la Colina de
 * la Dificultad, el Castillo de la Duda, los Montes Deleitosos, el río y la Ciudad Celestial.
 * Todo el dibujo es propio (formas SVG sencillas); no usa imágenes de ninguna película.
 *
 *   CaminoArt.build(board, wide, theme) → { W, H, cell, cells: [{x, y}], art: '<svg interior>' }
 *     board  texto del camino (una letra por casilla)    wide  true = pantalla ancha (apaisado)
 *     theme  0 = camino de un solo tablero; 1 a 5 = el paisaje de ese nivel (amanecer, tarde, valles, tormenta, alba)
 *   Las medidas van en unidades del dibujo (W × H); quien lo pinta las pasa a porcentajes.
 */
(function () {
  'use strict';

  /* ---------- números al azar repetibles: todos los dispositivos dibujan lo mismo ---------- */
  function seeded(str) {
    let a = 2166136261;
    for (let i = 0; i < str.length; i++) { a ^= str.charCodeAt(i); a = Math.imul(a, 16777619); }
    return function () {
      a += 0x6d2b79f5;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const f1 = (n) => Math.round(n * 10) / 10;
  const INK = '#3b2a1a';

  /* ---------- piezas pequeñas ---------- */
  const tree = (x, y, s, c) => `<g transform="translate(${f1(x)} ${f1(y)}) scale(${s})"><ellipse cx="0" cy="8" rx="9" ry="3" fill="#2f5d2a" opacity=".25"/><rect x="-2.5" y="-4" width="5" height="12" rx="1.5" fill="#7a4b2a"/><circle cx="0" cy="-12" r="11" fill="${c}" stroke="#2f6b3a" stroke-width="1"/><circle cx="-6" cy="-6" r="7" fill="${c}" stroke="#2f6b3a" stroke-width="1"/><circle cx="6" cy="-6" r="7" fill="${c}" stroke="#2f6b3a" stroke-width="1"/><circle cx="-3" cy="-15" r="4" fill="#fff" opacity=".16"/></g>`;
  const pine = (x, y, s) => `<g transform="translate(${f1(x)} ${f1(y)}) scale(${s})"><ellipse cx="0" cy="8" rx="8" ry="2.6" fill="#2f5d2a" opacity=".25"/><rect x="-2" y="0" width="4" height="9" fill="#6b4226"/><path d="M0 -26 L10 -8 H-10Z" fill="#2f7d46" stroke="#1f5a30" stroke-width="1"/><path d="M0 -17 L13 3 H-13Z" fill="#37914f" stroke="#1f5a30" stroke-width="1"/></g>`;
  const bush = (x, y, s) => `<g transform="translate(${f1(x)} ${f1(y)}) scale(${s})"><ellipse cx="0" cy="4" rx="11" ry="3" fill="#2f5d2a" opacity=".22"/><circle cx="-6" cy="-1" r="6.5" fill="#4aa55a" stroke="#2f6b3a" stroke-width="1"/><circle cx="4" cy="-3" r="8" fill="#56b565" stroke="#2f6b3a" stroke-width="1"/><circle cx="10" cy="1" r="5" fill="#4aa55a" stroke="#2f6b3a" stroke-width="1"/></g>`;
  const flowers = (x, y, s, c) => `<g transform="translate(${f1(x)} ${f1(y)}) scale(${s})"><g fill="${c}"><circle cx="-8" cy="0" r="2.6"/><circle cx="0" cy="-4" r="2.6"/><circle cx="8" cy="1" r="2.6"/><circle cx="3" cy="5" r="2.2"/></g><g fill="#ffe27a"><circle cx="-8" cy="0" r="1"/><circle cx="0" cy="-4" r="1"/><circle cx="8" cy="1" r="1"/></g></g>`;
  const cloud = (x, y, s) => `<g transform="translate(${f1(x)} ${f1(y)}) scale(${s})" fill="#fff" opacity=".92"><ellipse cx="0" cy="4" rx="26" ry="7"/><circle cx="-10" cy="-2" r="9"/><circle cx="4" cy="-6" r="11"/><circle cx="16" cy="0" r="8"/></g>`;
  const sheep = (x, y, s) => `<g transform="translate(${f1(x)} ${f1(y)}) scale(${s})"><rect x="-6" y="3" width="2.4" height="6" fill="${INK}"/><rect x="3" y="3" width="2.4" height="6" fill="${INK}"/><ellipse cx="0" cy="0" rx="9" ry="6.5" fill="#fff" stroke="#9aa" stroke-width="1"/><circle cx="-5" cy="-3" r="3.5" fill="#fff"/><circle cx="4" cy="-4" r="3.5" fill="#fff"/><ellipse cx="10" cy="-1" rx="3.6" ry="3.2" fill="${INK}"/></g>`;
  const pilgrim = (x, y, s) => `<g transform="translate(${f1(x)} ${f1(y)}) scale(${s})"><ellipse cx="2" cy="9" rx="10" ry="2.6" fill="#000" opacity=".2"/><rect x="-11" y="-28" width="14" height="17" rx="6" fill="#8a5a2b" stroke="${INK}" stroke-width="1.2"/><path d="M-5 -22 q4 -2 8 0" stroke="${INK}" stroke-width="1.2" fill="none"/><rect x="-2" y="-27" width="11" height="20" rx="4" fill="#c9503a" stroke="${INK}" stroke-width="1.2"/><rect x="-1" y="-8" width="4" height="15" rx="1.5" fill="#3a4a7a"/><rect x="4.5" y="-8" width="4" height="15" rx="1.5" fill="#3a4a7a"/><circle cx="4" cy="-33" r="6" fill="#f2c9a0" stroke="${INK}" stroke-width="1.2"/><path d="M-3 -35 q7 -9 14 0z" fill="#5b3b1c" stroke="${INK}" stroke-width="1"/><line x1="14" y1="-34" x2="14" y2="8" stroke="#7a4b2a" stroke-width="2.2" stroke-linecap="round"/></g>`;
  const house = (x, y, w, h2, wall, roof, lit) => `<g transform="translate(${f1(x)} ${f1(y)})"><rect x="${-w / 2}" y="${-h2}" width="${w}" height="${h2}" fill="${wall}" stroke="${INK}" stroke-width="1.2"/><path d="M${-w / 2 - 3} ${-h2} L0 ${-h2 - w * 0.5} L${w / 2 + 3} ${-h2}Z" fill="${roof}" stroke="${INK}" stroke-width="1.2"/><rect x="${-w * 0.14}" y="${-h2 * 0.62}" width="${w * 0.28}" height="${h2 * 0.36}" rx="1" fill="${lit ? '#ffd45a' : '#2b2a33'}"/></g>`;
  const rays = (n, r, c, o) => {
    let d = '';
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2, b = a + (Math.PI * 2) / n / 2.2;
      d += `M0 0L${f1(Math.cos(a) * r)} ${f1(Math.sin(a) * r)}L${f1(Math.cos(b) * r)} ${f1(Math.sin(b) * r)}Z`;
    }
    return `<path d="${d}" fill="${c}" opacity="${o}"/>`;
  };

  /* ---------- los lugares del libro: cada uno cabe en una caja de 110 × 84 centrada en (0, 0) ---------- */
  const PIECES = {
    // Ciudad de Destrucción: casas oscuras, humo y el peregrino con su carga
    S: () => `<g><ellipse cx="0" cy="34" rx="58" ry="9" fill="#5a5a50" opacity=".55"/>${house(-34, 34, 30, 22, '#8a8176', '#5a3b3b', true)}${house(-2, 34, 26, 30, '#756d66', '#463434', false)}${house(26, 34, 22, 18, '#8a8176', '#5a3b3b', true)}<g fill="#6b6870" opacity=".75"><circle cx="-4" cy="-10" r="6"/><circle cx="2" cy="-20" r="8"/><circle cx="10" cy="-32" r="9"/></g><path d="M-44 20 l4 -7 l4 7z M36 14 l3 -6 l3 6z" fill="#e8742c"/>${pilgrim(48, 38, 0.95)}</g>`,
    // Pantano del Desaliento
    p: () => `<g><ellipse cx="0" cy="22" rx="48" ry="22" fill="#6e5236" stroke="${INK}" stroke-width="1.2"/><ellipse cx="0" cy="22" rx="38" ry="15" fill="#8b6a46"/><ellipse cx="-8" cy="22" rx="14" ry="5" fill="#a9855c"/><g fill="#b99a70"><circle cx="14" cy="18" r="3"/><circle cx="20" cy="26" r="2"/><circle cx="-22" cy="26" r="2.4"/></g><g stroke="#4a7a3a" stroke-width="2" stroke-linecap="round"><path d="M-44 14 v-22 M-39 15 v-17 M42 12 v-20 M47 14 v-14"/></g><g fill="#7a4b2a"><ellipse cx="-44" cy="-9" rx="2.2" ry="4"/><ellipse cx="42" cy="-9" rx="2.2" ry="4"/></g></g>`,
    // Puerta Estrecha: muro de piedra con una puerta angosta que brilla
    g: () => `<g>${rays(14, 52, '#fff3b0', 0.28)}<rect x="-40" y="-8" width="80" height="42" rx="3" fill="#c9c0b2" stroke="${INK}" stroke-width="1.2"/><path d="M-40 6 H40 M-40 20 H40 M-18 -8 V6 M10 6 V20 M-6 20 V34 M24 -8 V6" stroke="#9a9184" stroke-width="1.2"/><path d="M-9 34 V12 a9 9 0 0 1 18 0 V34Z" fill="#fff3b0" stroke="${INK}" stroke-width="1.4"/><path d="M0 4 V34" stroke="#e1b94a" stroke-width="1.4"/><rect x="-44" y="-14" width="10" height="48" fill="#b3a998" stroke="${INK}" stroke-width="1.2"/><rect x="34" y="-14" width="10" height="48" fill="#b3a998" stroke="${INK}" stroke-width="1.2"/></g>`,
    // Casa del Intérprete: casa acogedora con una lámpara encendida
    i: () => `<g><ellipse cx="0" cy="36" rx="46" ry="7" fill="#2f5d2a" opacity=".22"/>${house(0, 36, 56, 34, '#f1dfba', '#b5523b', true)}<rect x="12" y="-26" width="8" height="16" fill="#9a8a78" stroke="${INK}" stroke-width="1"/><circle cx="16" cy="-33" r="5" fill="#fff" opacity=".7"/><g transform="translate(-34 18)"><line x1="0" y1="-14" x2="0" y2="14" stroke="#7a4b2a" stroke-width="2"/><circle cx="0" cy="-17" r="9" fill="#ffe27a" opacity=".35"/><circle cx="0" cy="-17" r="4.4" fill="#ffd13d" stroke="#c88a00" stroke-width="1"/></g></g>`,
    // La Cruz: loma con una cruz y la carga caída
    x: () => `<g>${rays(16, 56, '#fff6c2', 0.3)}<path d="M-52 36 Q-30 4 0 4 Q30 4 52 36Z" fill="#7cc65e" stroke="#3d8a3f" stroke-width="1.2"/><rect x="-3" y="-30" width="6" height="40" rx="1.5" fill="#8a5a2b" stroke="${INK}" stroke-width="1.2"/><rect x="-14" y="-20" width="28" height="6" rx="1.5" fill="#8a5a2b" stroke="${INK}" stroke-width="1.2"/><g transform="translate(26 30) rotate(-18)"><rect x="-9" y="-8" width="18" height="14" rx="6" fill="#8a5a2b" stroke="${INK}" stroke-width="1.2"/><path d="M-4 -8 q4 -5 8 0" fill="none" stroke="${INK}" stroke-width="1.2"/></g></g>`,
    // Colina de la Dificultad: montaña empinada con un senderito
    h: () => `<g><path d="M-56 38 L-6 -34 L14 -6 L28 -22 L58 38Z" fill="#9b8f7c" stroke="${INK}" stroke-width="1.2"/><path d="M-6 -34 L-18 -12 L-8 -16 L-1 -8 L6 -18 L14 -6Z" fill="#f4f1ea" stroke="${INK}" stroke-width="1"/><path d="M-30 38 q22 -12 8 -26 q-14 -12 4 -22" fill="none" stroke="#f1e3b8" stroke-width="5" stroke-linecap="round"/><path d="M28 -22 L40 -2 L22 -4Z" fill="#8a7e6b"/><g transform="translate(-20 6) scale(.5)">${pilgrim(0, 0, 1)}</g></g>`,
    // Palacio Hermoso: palacio claro con torres y banderas
    l: () => `<g><ellipse cx="0" cy="38" rx="50" ry="6" fill="#2f5d2a" opacity=".22"/><rect x="-30" y="-6" width="60" height="44" fill="#f4ecd8" stroke="${INK}" stroke-width="1.2"/><rect x="-44" y="-18" width="16" height="56" fill="#efe3c4" stroke="${INK}" stroke-width="1.2"/><rect x="28" y="-18" width="16" height="56" fill="#efe3c4" stroke="${INK}" stroke-width="1.2"/><path d="M-47 -18 L-36 -38 L-25 -18Z M25 -18 L36 -38 L47 -18Z" fill="#b5523b" stroke="${INK}" stroke-width="1.2"/><path d="M-36 -38 V-48 M36 -38 V-48" stroke="${INK}" stroke-width="1.4"/><path d="M-36 -48 l10 3 l-10 3z M36 -48 l10 3 l-10 3z" fill="#e8b93a"/><path d="M-9 38 V18 a9 9 0 0 1 18 0 V38Z" fill="#a8762f" stroke="${INK}" stroke-width="1.2"/><g fill="#ffd45a"><rect x="-22" y="2" width="8" height="12" rx="4"/><rect x="14" y="2" width="8" height="12" rx="4"/></g></g>`,
    // Feria de la Vanidad: carpas de rayas y banderines
    r: () => `<g><ellipse cx="0" cy="38" rx="52" ry="6" fill="#2f5d2a" opacity=".22"/><g stroke="${INK}" stroke-width="1.2"><path d="M-48 38 V12 L-28 -12 L-8 12 V38Z" fill="#e6465a"/><path d="M-28 -12 L-18 12 V38 H-38 V12Z" fill="#fff" opacity=".9"/><path d="M-4 38 V8 L16 -22 L36 8 V38Z" fill="#f2b83a"/><path d="M16 -22 L26 8 V38 H6 V8Z" fill="#fff" opacity=".9"/><path d="M26 38 V16 L40 -4 L54 16 V38Z" fill="#4aa0d8"/></g><path d="M-28 -12 V-24 M16 -22 V-36 M40 -4 V-14" stroke="${INK}" stroke-width="1.4"/><path d="M-28 -24 l9 3 l-9 3z M16 -36 l9 3 l-9 3z M40 -14 l8 3 l-8 3z" fill="#e6465a"/><path d="M-50 -6 Q-20 6 4 -8 T54 -2" fill="none" stroke="${INK}" stroke-width="1"/><g><circle cx="-34" cy="0" r="2.6" fill="#ffd13d"/><circle cx="-12" cy="-1" r="2.6" fill="#e6465a"/><circle cx="14" cy="-4" r="2.6" fill="#4aa0d8"/><circle cx="36" cy="-4" r="2.6" fill="#7bc65e"/></g></g>`,
    // Castillo de la Duda: castillo sombrío bajo una nube de tormenta
    d: () => `<g><ellipse cx="0" cy="38" rx="50" ry="6" fill="#222" opacity=".3"/><rect x="-34" y="-4" width="68" height="42" fill="#5d5a6e" stroke="${INK}" stroke-width="1.2"/><rect x="-46" y="-18" width="20" height="56" fill="#4b4860" stroke="${INK}" stroke-width="1.2"/><rect x="26" y="-18" width="20" height="56" fill="#4b4860" stroke="${INK}" stroke-width="1.2"/><path d="M-48 -18 h4 v-6 h5 v6 h5 v-6 h5 v6 h4 M24 -18 h4 v-6 h5 v6 h5 v-6 h5 v6 h4" fill="#4b4860" stroke="${INK}" stroke-width="1.2"/><path d="M-12 38 V16 a12 12 0 0 1 24 0 V38Z" fill="#1d1b26" stroke="${INK}" stroke-width="1.2"/><path d="M-6 14 V38 M0 12 V38 M6 14 V38" stroke="#6d6a80" stroke-width="1.6"/><rect x="-39" y="-6" width="6" height="11" rx="3" fill="#ffcf5a" opacity=".85"/><rect x="33" y="-6" width="6" height="11" rx="3" fill="#2b2a33"/><g fill="#6b6a7a"><ellipse cx="0" cy="-32" rx="30" ry="8"/><circle cx="-14" cy="-36" r="9"/><circle cx="6" cy="-40" r="11"/><circle cx="20" cy="-34" r="8"/></g><path d="M2 -28 l-6 10 h6 l-5 10" fill="none" stroke="#ffe27a" stroke-width="2"/></g>`,
    // Montes Deleitosos: colinas verdes con ovejas
    m: () => `<g><path d="M-56 38 Q-34 -22 -8 38Z" fill="#79c05a" stroke="#3d8a3f" stroke-width="1.2"/><path d="M-22 38 Q8 -34 36 38Z" fill="#8fd16a" stroke="#3d8a3f" stroke-width="1.2"/><path d="M18 38 Q38 -8 58 38Z" fill="#79c05a" stroke="#3d8a3f" stroke-width="1.2"/>${sheep(-4, 26, 0.9)}${sheep(20, 32, 0.8)}${sheep(-34, 33, 0.8)}<g transform="translate(34 14)"><path d="M0 -4 l3 6 h-6z" fill="#fff" opacity="0"/></g><path d="M12 -2 q4 -16 8 -4" fill="none" stroke="#7a4b2a" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="-6" r="0" fill="none"/></g>`,
    // Valle de la Sombra de Muerte: riscos oscuros y luna pálida
    u: () => `<g><path d="M-56 38 L-40 -20 L-24 6 L-8 -34 L6 38Z" fill="#4a4660" stroke="${INK}" stroke-width="1.2"/><path d="M0 38 L18 -14 L32 10 L46 -26 L58 38Z" fill="#3d3a52" stroke="${INK}" stroke-width="1.2"/><circle cx="2" cy="-22" r="10" fill="#e8e4d0"/><circle cx="6" cy="-24" r="9" fill="#5e5878"/><g fill="#2c2a3c" opacity=".9"><ellipse cx="-24" cy="-30" rx="18" ry="6"/><ellipse cx="30" cy="-34" rx="16" ry="5"/></g><path d="M-4 38 q4 -18 8 0" fill="#1a1824"/></g>`,
    // Tierra de Beulah: jardín luminoso de lirios bajo el sol
    b: () => `<g><circle cx="26" cy="-18" r="15" fill="#ffd54a" opacity=".5"/><circle cx="26" cy="-18" r="9" fill="#ffd54a" stroke="#e0a800" stroke-width="1"/>${rays(12, 30, '#fff3b0', 0.35).replace('<path', '<path transform="translate(26 -18)"')}<ellipse cx="0" cy="34" rx="52" ry="9" fill="#7cc65e" stroke="#3d8a3f" stroke-width="1"/><g stroke="#3d8a3f" stroke-width="2" stroke-linecap="round"><path d="M-34 36 V14 M-20 37 V8 M-4 37 V12 M12 37 V6 M28 36 V14 M42 35 V18"/></g><g fill="#fff" stroke="#c9a0d8" stroke-width="1"><circle cx="-34" cy="12" r="5.6"/><circle cx="-20" cy="6" r="6.4"/><circle cx="-4" cy="10" r="5.6"/><circle cx="12" cy="4" r="6.4"/><circle cx="28" cy="12" r="5.6"/><circle cx="42" cy="16" r="5"/></g><g fill="#ffd45a"><circle cx="-34" cy="12" r="1.8"/><circle cx="-20" cy="6" r="2"/><circle cx="-4" cy="10" r="1.8"/><circle cx="12" cy="4" r="2"/><circle cx="28" cy="12" r="1.8"/><circle cx="42" cy="16" r="1.6"/></g></g>`,
    // Señor Sabio Mundano: un caballero de sombrero de copa junto a un cartel con atajos
    w: () => `<g><ellipse cx="0" cy="36" rx="46" ry="6" fill="#2f5d2a" opacity=".22"/><rect x="-26" y="-22" width="5" height="58" fill="#7a4b2a" stroke="${INK}" stroke-width="1.1"/><path d="M-21 -20 H8 L16 -13 L8 -6 H-21Z" fill="#f2d48a" stroke="${INK}" stroke-width="1.1"/><path d="M-21 -2 H-8 L-16 5 L-8 12 H-21Z" fill="#f2d48a" stroke="${INK}" stroke-width="1.1"/><g transform="translate(24 4)"><rect x="-9" y="-6" width="18" height="34" rx="6" fill="#3a3a48" stroke="${INK}" stroke-width="1.2"/><path d="M-3 -6 L0 6 L3 -6Z" fill="#fff"/><circle cx="0" cy="-14" r="7" fill="#f2c9a0" stroke="${INK}" stroke-width="1.2"/><rect x="-9" y="-19" width="18" height="3" rx="1.5" fill="#222" stroke="${INK}" stroke-width="1"/><rect x="-6" y="-34" width="12" height="16" rx="2" fill="#2b2b36" stroke="${INK}" stroke-width="1.2"/><rect x="-6" y="-23" width="12" height="3" fill="#c9503a"/><rect x="9" y="4" width="3" height="22" fill="#7a4b2a"/></g></g>`,
    // Valle de la Humillación: un escudo y una espada entre dos riscos
    a: () => `<g><path d="M-56 38 L-34 -18 L-14 38Z" fill="#9b7a5a" stroke="${INK}" stroke-width="1.2"/><path d="M14 38 L36 -22 L58 38Z" fill="#8a6a4c" stroke="${INK}" stroke-width="1.2"/><path d="M-14 38 Q0 26 14 38Z" fill="#79c05a"/><g transform="translate(0 4)"><path d="M-14 -24 H14 V-4 Q14 10 0 18 Q-14 10 -14 -4Z" fill="#4a63a8" stroke="${INK}" stroke-width="1.4"/><path d="M0 -22 V16 M-12 -8 H12" stroke="#f2d48a" stroke-width="3"/></g><path d="M22 -30 L30 -22 L-24 30 L-30 24Z" fill="#d9dde6" stroke="${INK}" stroke-width="1.1" opacity=".95"/><g fill="#8a2a2a" opacity=".9"><path d="M-48 -26 q6 -10 12 0 q-6 4 -12 0z"/><path d="M40 -34 q6 -8 12 0 q-6 3 -12 0z"/></g></g>`,
    // Prado del Camino Fácil: una valla con peldaños, flores y una nube de lluvia
    c: () => `<g><ellipse cx="0" cy="36" rx="50" ry="7" fill="#7cc65e" stroke="#3d8a3f" stroke-width="1"/><g stroke="${INK}" stroke-width="1.1" fill="#c79a5a"><rect x="-38" y="6" width="5" height="30"/><rect x="-14" y="6" width="5" height="30"/><rect x="10" y="6" width="5" height="30"/><rect x="34" y="6" width="5" height="30"/><rect x="-40" y="12" width="82" height="5"/><rect x="-40" y="24" width="82" height="5"/></g><g transform="translate(-2 -14)"><ellipse cx="0" cy="0" rx="26" ry="8" fill="#7d8798"/><circle cx="-12" cy="-4" r="9" fill="#8b95a6"/><circle cx="6" cy="-8" r="11" fill="#7d8798"/><circle cx="18" cy="-2" r="8" fill="#8b95a6"/></g><g stroke="#4aa0d8" stroke-width="2" stroke-linecap="round"><path d="M-18 0 l-3 8 M-6 2 l-3 8 M6 0 l-3 8 M18 2 l-3 8 M-12 12 l-3 7 M12 12 l-3 7"/></g><g fill="#ee6f8f"><circle cx="-30" cy="40" r="2.4"/><circle cx="26" cy="41" r="2.4"/></g></g>`,
    // Tierra Encantada: colina violeta con flores que dan sueño
    e: () => `<g><path d="M-58 38 Q-20 -8 0 6 Q26 -14 58 38Z" fill="#9a7fd0" stroke="#5a4690" stroke-width="1.2"/><g fill="#d9c8ff" opacity=".85"><ellipse cx="-30" cy="-6" rx="22" ry="6"/><ellipse cx="26" cy="-14" rx="18" ry="5"/></g><g stroke="#4a7a3a" stroke-width="2"><path d="M-30 38 V22 M-12 38 V18 M14 38 V20 M32 38 V24"/></g><g fill="#fff" stroke="#8a6fc0" stroke-width="1"><circle cx="-30" cy="21" r="5.5"/><circle cx="-12" cy="17" r="5.5"/><circle cx="14" cy="19" r="5.5"/><circle cx="32" cy="23" r="5.5"/></g><g fill="#fff" font-family="sans-serif" font-weight="800"><text x="-6" y="-14" font-size="16">Z</text><text x="6" y="-26" font-size="12">z</text><text x="15" y="-34" font-size="9">z</text></g></g>`,
    // Río del Agua de Vida: arroyo claro entre árboles frutales
    f: () => `<g><path d="M-58 22 Q-30 10 0 22 T58 20 V40 Q30 52 0 40 T-58 42Z" fill="#6cc3ee" stroke="#2f86bd" stroke-width="1.2"/><path d="M-44 30 q8 -4 16 0 t16 0 M10 33 q8 -4 16 0 t16 0" fill="none" stroke="#fff" stroke-width="2" opacity=".8"/>${tree(-40, 10, 1.1, '#46a257')}${tree(40, 8, 1.1, '#46a257')}<g fill="#f08a3c"><circle cx="-44" cy="-14" r="2.4"/><circle cx="-34" cy="-10" r="2.4"/><circle cx="36" cy="-16" r="2.4"/><circle cx="46" cy="-10" r="2.4"/></g><path d="M0 -28 q8 14 0 20 q-8 -6 0 -20z" fill="#bfeaff" stroke="#2f86bd" stroke-width="1.2"/></g>`,
    // Ciudad Celestial: murallas y torres doradas con rayos de luz
    F: () => `<g>${rays(20, 96, '#fff2a8', 0.34).replace('<path', '<path transform="translate(0 4)"')}<ellipse cx="0" cy="30" rx="70" ry="9" fill="#ffffff" opacity=".7"/><rect x="-52" y="-2" width="104" height="38" fill="#f3d27a" stroke="#a97a10" stroke-width="1.3"/><g fill="#f0c24a" stroke="#a97a10" stroke-width="1.3"><rect x="-48" y="-22" width="18" height="58"/><rect x="30" y="-22" width="18" height="58"/><rect x="-14" y="-34" width="28" height="70"/></g><g fill="#ffe58a" stroke="#a97a10" stroke-width="1.2"><path d="M-50 -22 q11 -26 22 0z"/><path d="M28 -22 q11 -26 22 0z"/><path d="M-16 -34 q16 -34 32 0z"/></g><path d="M0 -62 V-76 M-3 -73 h6" stroke="#a97a10" stroke-width="2"/><path d="M-9 36 V16 a9 9 0 0 1 18 0 V36Z" fill="#fffbe0" stroke="#a97a10" stroke-width="1.3"/><g fill="#fffbe0"><rect x="-43" y="-8" width="6" height="11" rx="3"/><rect x="37" y="-8" width="6" height="11" rx="3"/><rect x="-4" y="-18" width="8" height="12" rx="4"/></g><g fill="#fff"><circle cx="-62" cy="-22" r="3"/><circle cx="64" cy="-30" r="2.4"/><circle cx="-38" cy="-44" r="2"/><circle cx="46" cy="-50" r="2.6"/></g></g>`,
  };
  const BOX = { S: [118, 84], F: [150, 130] };

  /* ---------- el paisaje de cada nivel: colores del cielo, la hierba y el agua, y una capa encima ---------- */
  const THEMES = {
    1: { sky: ['#9fdcf7', '#f3fbff'], grass: ['#a6e07f', '#86cc62'], water: ['#5fb8e8', '#3b92cf'], hills: ['#b4e68c', '#94d46e'], over: () => '' },
    2: { sky: ['#ffd9a0', '#fff3dc'], grass: ['#c0dc6a', '#9cc653'], water: ['#6cc3ee', '#3b92cf'], hills: ['#d3e27e', '#b4cf62'],
      over: (W, H) => `<rect width="${W}" height="${H}" fill="#ffcf7a" opacity=".13"/>` },
    3: { sky: ['#6b5b95', '#f0a6a0'], grass: ['#6aa66a', '#4e8856'], water: ['#6a86c8', '#4a62a8'], hills: ['#5c9462', '#4a8054'],
      over: (W, H, top) => `<rect width="${W}" height="${H}" fill="#4a2f6e" opacity=".26"/><defs><radialGradient id="cm-sunset"><stop offset="0" stop-color="#ffb15a" stop-opacity=".95"/><stop offset="1" stop-color="#ffb15a" stop-opacity="0"/></radialGradient></defs><circle cx="${W * 0.8}" cy="${top - 40}" r="120" fill="url(#cm-sunset)"/><rect y="${H - 150}" width="${W}" height="150" fill="#d9d2ee" opacity=".14"/>` },
    4: { sky: ['#1b2142', '#4b4f78'], grass: ['#47775a', '#355a45'], water: ['#3a5a9a', '#27407c'], hills: ['#3f6b4e', '#32573f'],
      over: (W, H, top) => {
        let t = `<rect width="${W}" height="${H}" fill="#070b24" opacity=".42"/>`;
        for (let i = 0; i < 34; i++) t += `<circle cx="${(i * 97 + 31) % W}" cy="${(i * 53) % (top - 70) + 8}" r="${i % 3 ? 1.2 : 2}" fill="#fff" opacity=".85"/>`;
        t += `<circle cx="${W * 0.14}" cy="46" r="20" fill="#f3efd2"/><circle cx="${W * 0.14 + 8}" cy="42" r="18" fill="#2a3158"/>`;
        t += `<path d="M${W * 0.62} 0 L${W * 0.58} 70 L${W * 0.62} 66 L${W * 0.56} 140" fill="none" stroke="#fff6a8" stroke-width="5" stroke-linejoin="round"/>`;
        t += '<g stroke="#bcd0ff" stroke-width="1.6" opacity=".4">';
        for (let i = 0; i < Math.round(H / 7); i++) { const x = (i * 83) % W, y = (i * 61) % H; t += `<path d="M${x} ${y} l-6 16"/>`; }
        return t + '</g>';
      } },
    5: { sky: ['#ff9a6a', '#ffe9b8'], grass: ['#a6d47c', '#86bd5f'], water: ['#59b4e6', '#2f86bd'], hills: ['#b9dc8a', '#9ccb6d'],
      over: (W, H, top) => `<defs><radialGradient id="cm-dawn"><stop offset="0" stop-color="#fff2a8" stop-opacity="1"/><stop offset="1" stop-color="#ffd67a" stop-opacity="0"/></radialGradient></defs><rect width="${W}" height="${H}" fill="#ffb36b" opacity=".12"/><circle cx="${W * 0.5}" cy="${top - 52}" r="190" fill="url(#cm-dawn)" opacity=".8"/>` },
  };
  /* Qué dibujo lleva la salida y la puerta de cada nivel (la puerta de uno es la salida del siguiente). */
  const START_PIECE = { S: 'S', T: 'x', U: 'a', W: 'r', Y: 'd' };
  const GATE_PIECE = { F: 'F', G: 'x', H: 'a', I: 'r', J: 'd' };

  /* ---------- geometría: dónde va cada casilla ---------- */
  function geometry(len, wide) {
    const W = wide ? 1000 : 600;
    const big = len > 48;                 // el camino épico (100 casillas) lleva más casillas por fila
    const per = wide ? (len <= 24 ? 8 : len <= 36 ? 9 : len <= 48 ? 12 : 15) : (big ? 7 : 6);
    const rows = Math.ceil(len / per);
    const out = wide ? 30 : 24;           // cuánto sobresale la curva en las vueltas
    const cell = wide ? (per >= 15 ? 52 : per >= 12 ? 62 : per >= 9 ? 70 : 76) : (big ? 62 : 70);
    const mx = cell / 2 + out + 8;
    const pitch = (W - 2 * mx) / (per - 1);
    const rowH = wide ? (big ? 128 : 142) : (big ? 104 : 112);
    const amp = wide ? 15 : 9;
    const top = wide ? 164 : 150;         // espacio para el río y la ciudad
    const bottom = wide ? 104 : 100;      // espacio para la Ciudad de Destrucción
    const H = top + (rows - 1) * rowH + bottom;
    const cells = [], way = [];
    for (let i = 0; i < len; i++) {
      const r = Math.floor(i / per), j = i % per;
      const x = r % 2 === 0 ? mx + j * pitch : W - mx - j * pitch;
      const base = H - bottom - r * rowH;
      const wob = (r % 2 ? -1 : 1) * amp * Math.sin((2 * Math.PI * j) / (per - 1));
      const p = { x: f1(x), y: f1(base + wob) };
      cells.push(p);
      way.push(p);
      // la vuelta: un punto fuera del borde, a mitad de camino entre esta fila y la siguiente
      if (j === per - 1 && i < len - 1) {
        const nb = H - bottom - (r + 1) * rowH;
        way.push({ x: f1(r % 2 === 0 ? W - mx + out : mx - out), y: f1((base + nb) / 2), turn: true });
      }
    }
    return { W, H, per, rows, cell, mx, out, rowH, top, bottom, cells, way, wide };
  }

  /* Curva suave (Catmull-Rom) por los puntos; devuelve el trazo SVG y puntos de muestra para evitar chocar. */
  function smooth(pts) {
    let d = `M${pts[0].x} ${pts[0].y}`;
    const samples = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
      const c1 = { x: p1.x + (p2.x - p0.x) / 6, y: p1.y + (p2.y - p0.y) / 6 };
      const c2 = { x: p2.x - (p3.x - p1.x) / 6, y: p2.y - (p3.y - p1.y) / 6 };
      d += ` C${f1(c1.x)} ${f1(c1.y)} ${f1(c2.x)} ${f1(c2.y)} ${p2.x} ${p2.y}`;
      for (let t = 0; t < 1; t += 0.125) {
        const u = 1 - t;
        samples.push({
          x: u * u * u * p1.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * p2.x,
          y: u * u * u * p1.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * p2.y,
        });
      }
    }
    return { d, samples };
  }

  const overlap = (a, b) => !(a.x2 <= b.x1 || b.x2 <= a.x1 || a.y2 <= b.y1 || b.y2 <= a.y1);

  /* ---------- el dibujo ---------- */
  function build(board, wide, theme) {
    const len = board.length;
    const G = geometry(len, wide);
    const { W, H, cells, cell } = G;
    const rnd = seeded(board + (wide ? 'w' : 'n'));
    const sc = wide ? 1 : 0.82;
    const pathInfo = smooth(G.way);
    const keep = (x, y, r) => pathInfo.samples.every((p) => Math.hypot(p.x - x, p.y - y) > r) && cells.every((c) => Math.hypot(c.x - x, c.y - y) > cell * 0.7);

    /* lugares: cada uno cerca de su casilla, en el hueco entre filas que menos estorbe */
    const placed = [];     // cajas ya ocupadas
    const things = [];     // { code, x, y, s }
    const fit = (code, i, w, h2, s) => {
      const c = cells[i];
      const cands = [];
      for (const dy of [G.rowH * 0.5, -G.rowH * 0.5, G.rowH * 0.62, -G.rowH * 0.62]) {
        for (const dx of [0, -48 * sc, 48 * sc, -96 * sc, 96 * sc]) cands.push({ x: c.x + dx, y: c.y + dy });
      }
      let best = null, bestScore = Infinity;
      cands.forEach((q, k) => {
        const bw = w * s / 2, bh = h2 * s / 2;
        const box = { x1: q.x - bw, x2: q.x + bw, y1: q.y - bh, y2: q.y + bh };
        if (box.x1 < 4 || box.x2 > W - 4 || box.y1 < G.top * 0.5 || box.y2 > H - 4) return;
        let score = k * 2;
        for (const o of placed) if (overlap(box, o)) score += 400;
        for (const p of pathInfo.samples) if (p.x > box.x1 && p.x < box.x2 && p.y > box.y1 && p.y < box.y2) score += 6;
        for (const c2 of cells) if (c2.x > box.x1 - cell * 0.4 && c2.x < box.x2 + cell * 0.4 && c2.y > box.y1 - cell * 0.4 && c2.y < box.y2 + cell * 0.4) score += 12;
        if (score < bestScore) { bestScore = score; best = { q, box }; }
      });
      if (!best) return;
      placed.push(best.box);
      things.push({ code, x: best.q.x, y: best.q.y, s });
    };
    for (let i = 1; i < len - 1; i++) if (PIECES[board[i]]) fit(board[i], i, 110, 84, sc * 0.98);

    // salida y llegada tienen sitio reservado
    const first = cells[0], last = cells[len - 1];
    const sS = sc, sF = wide ? 1 : 0.82;
    const fx = Math.min(W - 80 * sF, Math.max(80 * sF, last.x));
    const fy = wide ? 62 : 56;
    const sx = Math.min(W - 70 * sS, Math.max(70 * sS, first.x + 10));
    const sy = H - 40 * sS - 4;
    const fixed = [
      { code: START_PIECE[board[0]] || 'S', x: sx, y: sy, s: sS * 1.02 },
      { code: GATE_PIECE[board[len - 1]] || 'F', x: fx, y: fy, s: sF },
    ];
    placed.push({ x1: sx - 59 * sS, x2: sx + 59 * sS, y1: sy - 42 * sS, y2: sy + 42 * sS });

    /* adornos sueltos: árboles, arbustos y flores donde no estorban */
    const deco = [];
    const total = Math.round((W * H) / (wide ? 4200 : 3000));
    for (let n = 0, tries = 0; n < total && tries < total * 12; tries++) {
      const x = 14 + rnd() * (W - 28), y = G.top - 14 + rnd() * (H - G.top - 10);
      if (!keep(x, y, cell * 0.62)) continue;
      if (placed.some((b) => x > b.x1 - 10 && x < b.x2 + 10 && y > b.y1 - 6 && y < b.y2 + 14)) continue;
      if (deco.some((d) => Math.hypot(d.x - x, d.y - y) < 30 * sc)) continue;
      const k = rnd();
      deco.push({ x, y, k, s: (0.8 + rnd() * 0.45) * sc, c: ['#ee6f8f', '#fff', '#ffd13d', '#b58be0'][Math.floor(rnd() * 4)] });
      n++;
    }
    deco.sort((a, b) => a.y - b.y);
    const decoSvg = deco.map((d) => (d.k < 0.38 ? tree(d.x, d.y, d.s, d.k < 0.2 ? '#46a257' : '#58b062') : d.k < 0.58 ? pine(d.x, d.y, d.s) : d.k < 0.78 ? bush(d.x, d.y, d.s) : flowers(d.x, d.y, d.s * 1.1, d.c))).join('');
    const thingSvg = things.concat(fixed).sort((a, b) => a.y - b.y).map((t) => `<g transform="translate(${f1(t.x)} ${f1(t.y)}) scale(${f1(t.s * 100) / 100})">${PIECES[t.code]()}</g>`).join('');

    /* cielo, río y colinas */
    const riverY = G.top - (wide ? 52 : 50), riverH = wide ? 28 : 24;
    let waves = '';
    for (let x = 18; x < W; x += 54) waves += `<path d="M${x} ${riverY + riverH * 0.5} q8 -5 16 0 t16 0" fill="none" stroke="#fff" stroke-width="2" opacity=".7"/>`;
    let clouds = '';
    for (let k = 0; k < (wide ? 5 : 3); k++) clouds += cloud(40 + rnd() * (W - 80), 14 + rnd() * 28, (0.7 + rnd() * 0.5) * sc);
    let hills = '';
    for (let k = 0; k < Math.round(H / 130); k++) {
      const y = G.top + 30 + k * ((H - G.top - 20) / Math.max(1, Math.round(H / 130)));
      hills += `<ellipse cx="${f1(rnd() * W)}" cy="${f1(y)}" rx="${f1(W * (0.22 + rnd() * 0.2))}" ry="${f1(34 + rnd() * 24)}" fill="${k % 2 ? '#a5dc80' : '#86c862'}" opacity=".55"/>`;
    }

    // el camino: borde oscuro, camino blanco y una raya discontinua al centro
    const pw = cell * 0.46;
    const road = `<path d="${pathInfo.d}" fill="none" stroke="#7a5a32" stroke-width="${f1(pw + 8)}" stroke-linecap="round" stroke-linejoin="round" opacity=".9"/>` +
      `<path d="${pathInfo.d}" fill="none" stroke="#fffdf4" stroke-width="${f1(pw)}" stroke-linecap="round" stroke-linejoin="round"/>` +
      `<path d="${pathInfo.d}" fill="none" stroke="#d9cfb8" stroke-width="2" stroke-dasharray="7 9" stroke-linecap="round"/>`;

    const art =
      `<defs><linearGradient id="cm-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8fd3f4"/><stop offset="1" stop-color="#e8f7ff"/></linearGradient>` +
      `<linearGradient id="cm-grass" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#9bd978"/><stop offset="1" stop-color="#7cc15a"/></linearGradient>` +
      `<linearGradient id="cm-water" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5fb8e8"/><stop offset="1" stop-color="#3b92cf"/></linearGradient></defs>` +
      `<rect width="${W}" height="${H}" fill="url(#cm-grass)"/>` +
      `<rect width="${W}" height="${f1(riverY + 2)}" fill="url(#cm-sky)"/>` +
      `<path d="M0 ${f1(riverY)} Q${W * 0.2} ${f1(riverY - 26)} ${W * 0.4} ${f1(riverY - 8)} T${W * 0.8} ${f1(riverY - 14)} T${W} ${f1(riverY - 4)} V${f1(riverY + 4)} H0Z" fill="#b8e49a"/>` +
      clouds +
      `<rect y="${f1(riverY)}" width="${W}" height="${riverH}" fill="url(#cm-water)"/>${waves}` +
      `<rect y="${f1(riverY + riverH)}" width="${W}" height="5" fill="#d8c48a" opacity=".85"/>` +
      hills + decoSvg + thingSvg + road;
    const T = THEMES[theme];
    let svg = art;
    if (T) {
      [['#8fd3f4', T.sky[0]], ['#e8f7ff', T.sky[1]], ['#9bd978', T.grass[0]], ['#7cc15a', T.grass[1]], ['#5fb8e8', T.water[0]], ['#3b92cf', T.water[1]], ['#a5dc80', T.hills[0]], ['#86c862', T.hills[1]]]
        .forEach(([from, to]) => { svg = svg.split(from).join(to); });
      svg += T.over(W, H, G.top);
    }
    return { W, H, cell, cells, art: svg, per: G.per, rows: G.rows };
  }

  /* ---------- el premio (nivel 6): la Ciudad Celestial en fiesta, con fuegos artificiales y un banquete ---------- */
  function celebrate() {
    const W = 1000, H = 560;
    let s = '<defs><linearGradient id="cm-g6" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffe58a"/><stop offset=".55" stop-color="#ffd0e0"/><stop offset="1" stop-color="#b9e8ff"/></linearGradient>' +
      '<radialGradient id="cm-glow6"><stop offset="0" stop-color="#fff9c4"/><stop offset="1" stop-color="#fff9c4" stop-opacity="0"/></radialGradient></defs>' +
      `<rect width="${W}" height="${H}" fill="url(#cm-g6)"/><circle cx="500" cy="190" r="260" fill="url(#cm-glow6)"/>`;
    let rr = '';
    for (let i = 0; i < 26; i++) { const a = (i / 26) * Math.PI * 2, b = a + 0.1; rr += `M500 190L${f1(500 + Math.cos(a) * 520)} ${f1(190 + Math.sin(a) * 520)}L${f1(500 + Math.cos(b) * 520)} ${f1(190 + Math.sin(b) * 520)}Z`; }
    s += `<path d="${rr}" fill="#fff6b8" opacity=".35"/>`;
    s += '<ellipse cx="500" cy="470" rx="620" ry="120" fill="#8fd16a"/><ellipse cx="200" cy="500" rx="300" ry="70" fill="#7cc15a"/><ellipse cx="820" cy="505" rx="300" ry="70" fill="#7cc15a"/>';
    s += `<g transform="translate(500 268) scale(2.2)">${PIECES.F()}</g>`;
    const col = ['#e6465a', '#3f8fd6', '#f2b83a', '#4aa55a', '#b58be0', '#ee8a3c'];
    for (let i = 0; i < 80; i++) { const x = (i * 131) % W, y = ((i * 71) % 400) + 10; s += `<rect x="${x}" y="${y}" width="9" height="5" rx="1.5" fill="${col[i % 6]}" transform="rotate(${(i * 37) % 180} ${x} ${y})" opacity=".9"/>`; }
    [[170, 120, '#e6465a'], [830, 100, '#3f8fd6'], [330, 70, '#f2b83a'], [690, 60, '#4aa55a']].forEach(([x, y, c]) => {
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2;
        s += `<line x1="${f1(x + Math.cos(a) * 14)}" y1="${f1(y + Math.sin(a) * 14)}" x2="${f1(x + Math.cos(a) * 46)}" y2="${f1(y + Math.sin(a) * 46)}" stroke="${c}" stroke-width="3.4" stroke-linecap="round"/><circle cx="${f1(x + Math.cos(a) * 54)}" cy="${f1(y + Math.sin(a) * 54)}" r="3" fill="${c}"/>`;
      }
    });
    s += `<rect x="220" y="450" width="560" height="26" rx="6" fill="#fff" stroke="${INK}" stroke-width="1.6"/><rect x="236" y="476" width="14" height="50" fill="#a8762f"/><rect x="750" y="476" width="14" height="50" fill="#a8762f"/>`;
    [['#e6465a', 270], ['#f2b83a', 340], ['#4aa55a', 410], ['#3f8fd6', 480], ['#ee8a3c', 550], ['#b58be0', 620], ['#e6465a', 690]].forEach(([c, x]) => { s += `<circle cx="${x}" cy="440" r="15" fill="${c}" stroke="${INK}" stroke-width="1.3"/><circle cx="${x - 5}" cy="435" r="4" fill="#fff" opacity=".45"/>`; });
    [[150, '#8a5cc4'], [330, '#d9534f'], [670, '#3f8fd6'], [850, '#c98f00']].forEach(([x, c]) => {
      s += `<g transform="translate(${x} 500)"><ellipse cx="0" cy="40" rx="24" ry="6" fill="#000" opacity=".18"/><rect x="-14" y="-24" width="28" height="48" rx="12" fill="${c}" stroke="${INK}" stroke-width="1.4"/><circle cx="0" cy="-36" r="14" fill="#f2c9a0" stroke="${INK}" stroke-width="1.4"/><path d="M-12 -34 q12 -20 24 0z" fill="#5b3b1c"/><path d="M-14 -14 L-30 -42 M14 -14 L30 -42" stroke="${c}" stroke-width="9" stroke-linecap="round"/><circle cx="-31" cy="-45" r="5.5" fill="#f2c9a0" stroke="${INK}" stroke-width="1.1"/><circle cx="31" cy="-45" r="5.5" fill="#f2c9a0" stroke="${INK}" stroke-width="1.1"/><path d="M-6 -33 q6 6 12 0" fill="none" stroke="${INK}" stroke-width="1.5"/></g>`;
    });
    s += '<text x="500" y="72" text-anchor="middle" font-size="52" fill="#fff" stroke="#9a6f00" stroke-width="9" paint-order="stroke" style="font-family:\'Uncial Antiqua\',Georgia,serif">¡Gozo en el Señor!</text>';
    return { W, H, art: s };
  }

  /* Fondo de la ventana flotante del dado: el peregrino con su carga camina hacia la Ciudad Celestial. */
  function diceScene(theme) {
    const W = 400, H = 340, T = THEMES[theme] || THEMES[1], top = 190;
    let s = `<defs><linearGradient id="cm-dsky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${T.sky[0]}"/><stop offset="1" stop-color="${T.sky[1]}"/></linearGradient></defs>`;
    s += `<rect width="${W}" height="${H}" fill="url(#cm-dsky)"/>`;
    s += T.over(W, H, top);
    s += cloud(70, 44, 0.9) + cloud(300, 28, 0.7);
    // colinas lejanas y la Ciudad Celestial
    s += `<ellipse cx="320" cy="214" rx="150" ry="52" fill="${T.hills[0]}"/><ellipse cx="70" cy="226" rx="140" ry="44" fill="${T.hills[1]}"/>`;
    s += `<g transform="translate(322 170) scale(0.78)">${PIECES.F()}</g>`;
    // la Cruz, en su colina
    s += `<g transform="translate(62 176) scale(0.8)">${PIECES.x()}</g>`;
    // primer plano y el camino angosto
    s += `<ellipse cx="200" cy="${H + 10}" rx="320" ry="96" fill="${T.grass[0]}"/><ellipse cx="60" cy="${H + 16}" rx="190" ry="60" fill="${T.grass[1]}"/>`;
    s += `<path d="M-20 330 C90 292 70 262 190 252 S300 236 322 206" fill="none" stroke="#7a5a33" stroke-width="22" stroke-linecap="round" opacity=".55"/>`;
    s += `<path d="M-20 330 C90 292 70 262 190 252 S300 236 322 206" fill="none" stroke="#f3e2b3" stroke-width="16" stroke-linecap="round"/>`;
    s += `<path d="M-20 330 C90 292 70 262 190 252 S300 236 322 206" fill="none" stroke="#fff6dc" stroke-width="3" stroke-dasharray="2 14" stroke-linecap="round"/>`;
    s += bush(30, 300, 1.1) + bush(372, 280, 0.9) + flowers(120, 322, 1, '#ff7aa8') + flowers(330, 306, 0.9, '#ffd04a') + tree(366, 236, 1.1, '#4aa55a');
    s += pilgrim(84, 300, 1.35);
    return { W, H, art: s };
  }

  window.CaminoArt = { build, geometry, celebrate, diceScene };
})();
