# Sabios del Libro · versión abierta

Juego bíblico para **1 a 4 jugadores**. Uno crea una sala, comparte un enlace (por WhatsApp, por ejemplo) y los demás
entran desde su navegador: **sin cuentas, sin descargas y sin instalar nada**. Tiene tres modos de juego:

- **Trivia clásica:** todos responden la misma pregunta a la vez; gana quien suma más puntos por acertar y por responder
  rápido. También se puede jugar por turnos en un solo dispositivo.
- **Progreso del Peregrino:** un tablero inspirado en *El Progreso del Peregrino*, de John Bunyan. Cada jugador mueve su
  ficha **tirando el dado**, como en el parchís; las casillas son preguntas bíblicas y cristianas, y los lugares del camino
  (el Pantano del Desaliento, la Feria de la Vanidad, la Cruz…) traen premios y estorbos. Se juega **por niveles**:
  cinco tableros de 35 casillas, cada uno con su paisaje y su dificultad (1 Los primeros pasos, muy fácil → 5 El río, muy
  difícil). Quien cruza primero la puerta de un nivel gana 3 estrellas; cada acierto suma 1. El sexto nivel es el
  **premio: gozo en el Señor**, con el podio por estrellas. También hay «Jornada corta» (3 niveles) y «Un solo tablero»
  (24, 36, 48 o 100 casillas, gana quien llega primero a la Ciudad Celestial). Solo se juega en línea.
- **Memoria bíblica:** un juego de parejas con cartas que se voltean en 3D, con tres dificultades: **Fácil** (12 cartas,
  solo imágenes: dos cartas con el mismo dibujo), **Medio** (16 cartas, imagen y texto: cada dibujo con su nombre) y
  **Difícil** (24 cartas, los tres temas: escenas bíblicas, El Progreso del Peregrino y versículos con su cita). Por
  turnos destapas dos cartas; si son pareja te las quedas, ves su nota o su versículo y sigues jugando. Cada pareja
  seguida vale una estrella más que la anterior (1, 2, 3…), así que una racha larga decide la partida. La pantalla es compacta: la mesa, los jugadores y la barra de turno caben en una sola vista, sin desplazarse, en móvil
  y en computadora. Es dinámica: reparto animado de cartas, volteo 3D, destellos y estrellas que suben al emparejar,
  sacudida al fallar, reloj que se acelera al final y confeti en el podio. Hay reloj por
  turno, sonidos (con botón para silenciarlos) y «Continuar» para no esperar la pausa. Se juega en línea con 1 a 4
  jugadores.

- 264 preguntas en 5 temas (Antiguo Testamento, Vida de Jesús, Hechos y cartas, Versículos, Cultura cristiana), entre ellas
  8 sobre el libro de Bunyan.
- Trivia: partidas de 10, 15 o 20 preguntas. Camino: por niveles (5 de 35 casillas), jornada corta (3 niveles) o un solo tablero corto (24), normal (36), largo (48) o épico (100). En ambos, 15, 20 o
  30 segundos por pregunta y nivel fácil, difícil o mixto.
- Funciona en teléfono, tableta y computadora, en modo claro y oscuro.

Esta carpeta contiene el juego **y el pequeño servidor** que necesita para que varias personas jueguen juntas
(Node.js + WebSocket). Para jugar en línea hay que tener ese servidor funcionando en algún sitio; abajo se explica cómo.

---

## 1. Publicarlo en Internet, gratis (paso a paso, sin programar)

La forma más sencilla es **Render**, que ofrece un plan gratuito. Necesitas una cuenta gratuita en
[GitHub](https://github.com) y otra en [Render](https://render.com).

1. **Sube esta carpeta a GitHub.** En GitHub pulsa **New** (nuevo repositorio), ponle un nombre (por ejemplo
   `sabios-del-libro`) y créalo. Luego usa **uploading an existing file** y arrastra todo lo que hay *dentro* de esta carpeta
   (`server.js`, `camino.js`, `package.json`, `package-lock.json`, `render.yaml`, la carpeta `public`…), excepto `node_modules`
   (si existe) y el archivo `.zip`. Confirma con **Commit changes**.
2. **Conéctalo a Render.** En Render pulsa **New +** → **Blueprint**, autoriza tu cuenta de GitHub, elige el
   repositorio y pulsa **Apply**. Render lee el archivo `render.yaml` y lo instala solo.
3. **Espera unos minutos.** Cuando termine, Render te da una dirección parecida a
   `https://sabios-del-libro-xxxx.onrender.com`. **Esa es la dirección del juego.** Ábrela, toca **Crear sala** y envía
   el enlace a tus amigos.

> **Qué esperar del plan gratuito.** Según la documentación de Render (revisa las condiciones vigentes), un servicio
> gratuito se duerme tras 15 minutos sin visitas ni mensajes entrantes, y despertarlo tarda alrededor de un minuto: la
> primera persona que entre verá «El servidor está despertando». Mientras haya alguien con el juego abierto, la página
> envía un latido cada 15 segundos, así que no debería dormirse en plena partida.
> Las salas viven **en la memoria** del servidor: si el servicio se reinicia o se duerme, las partidas en curso se pierden
> (basta con crear una sala nueva).

También funciona en cualquier otro alojamiento que ejecute Node.js y permita WebSockets (Railway, Fly.io, Koyeb, un VPS…).
Solo necesita **una única copia** del servidor funcionando (las salas están en su memoria, no se pueden repartir entre
varias copias).

## 2. Probarlo en tu computadora

Necesitas [Node.js](https://nodejs.org) 18 o más reciente.

```bash
npm install
npm start
```

Abre `http://localhost:3000`. La consola también muestra la dirección **de tu red local**
(`http://192.168.x.x:3000`): ábrela en otros teléfonos o computadoras conectados al mismo Wi-Fi y podrán jugar contigo
sin salir de casa. Si no abre, revisa que el firewall permita el puerto 3000.

> **Cada pestaña es un jugador.** Para probarlo tú solo, abre dos o más pestañas (o ventanas) del navegador y entra a la
> misma sala desde cada una. Si duplicas una pestaña, comparte identidad con la original; el juego te avisa y puedes
> elegir cuál sigue jugando.

## 3. Docker

```bash
docker build -t sabios-del-libro .
docker run -p 3000:3000 sabios-del-libro
```

La imagen incluye una comprobación de salud en `/healthz`. Nota: el entorno donde se preparó este proyecto no tenía
Docker en marcha, así que el `Dockerfile` no se llegó a construir allí (sí se comprobó que `server.js`, `camino.js`,
`public/` y las dependencias instaladas con `npm ci --omit=dev` bastan para arrancar). Si algo fallara, el servidor funciona igual con
`npm start`.

### Detrás de un proxy (nginx, Caddy…)

El servidor habla HTTP y WebSocket en el mismo puerto. Con **Caddy** basta `reverse_proxy 127.0.0.1:3000`. Con **nginx**:

```nginx
location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_read_timeout 3600s;
}
```

## Variables de entorno (todas opcionales)

| Variable          | Valor por defecto | Para qué sirve                                                                                  |
| ----------------- | ----------------- | ----------------------------------------------------------------------------------------------- |
| `PORT`            | `3000`            | Puerto en el que escucha (las plataformas como Render lo fijan solas).                          |
| `HOST`            | `0.0.0.0`         | Dirección en la que escucha. Usa `127.0.0.1` para aceptar solo conexiones locales.              |
| `MAX_ROOMS`       | `300`             | Máximo de salas a la vez (cada una admite 4 jugadores).                                         |
| `ALLOWED_ORIGINS` | *(vacío)*         | Lista separada por comas, p. ej. `https://juego.ejemplo.com`. Si se define, solo esas páginas pueden abrir el WebSocket. |

---

## Cómo se juega

El **anfitrión** (quien crea la sala) elige en la sala de espera el *Modo de juego* y los ajustes, puede quitar a alguien y
comienza la partida. Si se va o pierde la conexión, el mando pasa a otro jugador. Al final, el anfitrión puede pedir una
**revancha** en la misma sala (conserva el modo y los ajustes).

### Trivia clásica

- **Puntos:** cada acierto vale 100. Sumas hasta 50 más por responder rápido y 10 extra por cada acierto seguido
  (hasta 30). Fallar o no responder da 0 y corta la racha.
- La ronda termina cuando todos los conectados respondieron o cuando se acaba el tiempo. Luego se muestra la respuesta
  correcta con una explicación y su cita bíblica; a los 9 segundos pasa sola a la siguiente (el anfitrión puede saltar la
  espera).

### Progreso del Peregrino

Cada jugador es un peregrino que sale de la **Ciudad de Destrucción** y quiere llegar a la **Ciudad Celestial**. El camino
se genera al azar en cada partida (los lugares cambian de sitio) y se ve entero en pantalla, con una ficha por jugador.

1. **Tira el dado** en tu turno y tu ficha avanza esas casillas. El dado lo tira el servidor, así nadie puede escoger su
   número. Si no tiras en 25 segundos, el servidor lo hace por ti.
2. **Casillas de pregunta** (un color por tema): todos pueden responder, pero solo cuenta la respuesta de quien tiró.
   Si acierta, **se queda en la casilla**; si falla o no responde, **vuelve a la casilla de donde salió**. Si sacó un 6 y
   acertó, **tira otra vez**. Las respuestas acertadas de los demás no mueven su ficha, pero suman un acierto en su
   marcador: al final se premia con el título «Sabio del camino» a quien más aciertos reunió.
3. **Lugares del camino** (sin pregunta; el efecto se aplica al llegar y no se encadena con otros):

   | Lugar                              | Efecto                                                    | Caminos          |
   | ---------------------------------- | --------------------------------------------------------- | ---------------- |
   | 🕳️ Pantano del Desaliento          | Pierdes tu próximo turno                                  | todos            |
   | 🚪 Puerta Estrecha                 | Avanzas 3 casillas                                        | todos            |
   | ⛰️ Colina de la Dificultad         | Pregunta difícil: si aciertas, avanzas 2 más              | todos            |
   | 🎪 Feria de la Vanidad             | Retrocedes 3 casillas                                     | todos            |
   | 🌄 Montes Deleitosos               | Tiras otra vez                                            | todos            |
   | 🕯️ Casa del Intérprete             | Tiras otra vez                                            | normal y largo   |
   | ✝️ La Cruz                         | Avanzas 4 casillas                                        | normal y largo   |
   | ⛓️ Castillo de la Duda             | Pierdes tu próximo turno                                  | normal y largo   |
   | 🏛️ Palacio Hermoso                 | Tiras otra vez                                            | largo            |
   | 🌑 Valle de la Sombra de Muerte    | Pregunta difícil: si aciertas, avanzas 2 más              | largo            |
   | 🌷 Tierra de Beulah                | Avanzas 2 casillas                                        | largo            |

   Los avances de estos lugares nunca te dejan en la puerta: a la Ciudad solo se entra con el dado y la pregunta.
4. **La puerta de la Ciudad Celestial** es la última casilla. No hace falta sacar el número exacto: si el dado te lleva
   hasta ella o más allá, quedas en la puerta. Para entrar tienes que **responder bien una pregunta difícil**; si fallas,
   te quedas en la puerta y lo vuelves a intentar en tu siguiente turno, sin tirar el dado. Las respuestas de los demás no
   cuentan para entrar. **Gana quien entra primero.**
5. Quien pierde la conexión no frena la partida: se le salta el turno hasta que vuelva. Si deja pasar dos tiradas seguidas
   (el servidor tira por él), se le sigue saltando hasta que responda o tire. Quien sale de la partida ya no juega.
6. El anfitrión (o quien acaba de tirar) puede tocar **Continuar** para saltar la espera de un lugar o de un resultado, y
   el anfitrión puede **terminar la partida** en cualquier momento: se ordena a los jugadores por casilla alcanzada.
   Si hay empate, desempatan los aciertos y después el orden de asiento.

Las preguntas de las casillas salen del mismo banco y respetan los ajustes de *Nivel* y *Temas*; las de la Colina, el Valle
y la puerta se escogen entre las más difíciles que permitan esos filtros. No se repiten hasta agotar el mazo de cada tema.

### Memoria bíblica

El anfitrión elige la dificultad y el tiempo por turno. La dificultad cambia el tamaño de la mesa y lo que hay en las cartas:

| Dificultad | Cartas | Qué hay en ellas |
| ---------- | ------ | ---------------- |
| Fácil      | 12     | Solo imágenes: cada pareja son dos cartas con el mismo dibujo (escenas bíblicas y lugares del Peregrino). |
| Medio      | 16     | Imagen y texto: cada dibujo con su nombre (escenas bíblicas y lugares del Peregrino). |
| Difícil    | 24     | Los tres temas: dibujo con su nombre y versículo con su cita. |

Al emparejar, en todas las dificultades se muestra el nombre y su nota.

1. Quien tiene el turno destapa dos cartas. Si el reloj se acaba, el servidor destapa las que falten al azar; quien deja
   pasar dos turnos seguidos pierde los siguientes.
2. **Pareja:** se las queda, ve la nota o el versículo y **vuelve a jugar**. **Fallo:** las dos cartas se quedan a la vista
   unos segundos para que todos las memoricen y pasa el turno.
3. Cada pareja vale tantas estrellas como parejas seguidas lleva ese jugador en su racha (1, 2, 3…); un fallo la corta.
4. Gana quien suma más estrellas; desempatan las parejas y después el orden de asiento.

Las caras de las cartas ocultas **nunca salen del servidor**: el navegador solo recibe lo que ya está a la vista.

### Común a los tres modos

- Si a alguien se le cae la conexión, el juego lo reintenta solo y esa persona vuelve a su lugar; mientras tanto la
  partida no la espera. Recargar la página también devuelve a la partida.
- Salas de **hasta 4 jugadores**; quien llegue con la partida ya empezada no puede entrar (la próxima revancha sí).
- Con teclado puedes responder pulsando **A, B, C, D** (o **1, 2, 3, 4**); en el celular se toca la respuesta. En el
  Camino, **Enter**, **Espacio** o **T** tiran el dado en tu turno, y Enter o Espacio pulsan «Continuar».

## Cómo está hecho

```
server.js          Servidor: sirve la página y arbitra las partidas por WebSocket (ruta /ws)
camino.js          Reglas del Progreso del Peregrino en el servidor: dado, casillas, turnos, puerta, final
memoria.js         Reglas de la Memoria bíblica en el servidor: mazo, turnos, rachas, reloj, final
public/
  index.html       Página
  style.css        Estilos (azul lapislázuli y oro, modo claro y oscuro)
  app.js           Cliente: pantallas, conexión con reconexión automática, modo local
  camino-art.js    Mapa ilustrado del Camino: dónde va cada casilla y el paisaje del Peregrino (SVG propio)
  camino-view.js   Pantalla del tablero: casillas, fichas, dado y tarjetas de cada fase
  memoria-view.js  Pantalla de la Memoria: mesa de cartas con volteo 3D, sellos, sonidos
  shared.js        Reglas compartidas con el servidor: puntos, barajado, selección de preguntas, generador del camino
  questions.js     Banco de preguntas
  fonts/           Tipografías incluidas (licencia SIL OFL, ver fonts/LICENCIAS.txt)
test/              Pruebas automáticas
testlib/           Utilidades de las pruebas (servidor de prueba y clientes WebSocket)
```

- **El servidor manda.** El navegador solo pide cosas («responder la opción 2», «tirar el dado») y dibuja lo que el
  servidor cuenta. El tiempo de cada respuesta lo mide el servidor, los puntos y el dado los decide el servidor y la
  respuesta correcta no viaja a los navegadores hasta que termina la ronda.
- **Protocolo (versión 2):** mensajes JSON por WebSocket. El cliente envía `hello`, `create`, `join`, `leave`, `settings`,
  `start`, `answer`, `next`, `kick`, `rematch` y `ping`, y en el Camino también `roll` (tirar el dado), en la Memoria `flip` (destapar una carta) y en ambos `end` (el
  anfitrión termina la partida); el servidor responde con el estado completo de la sala (`room`) cada vez que algo cambia.
  El texto de cada mensaje está documentado en la cabecera de `server.js`. Si el servidor se actualiza con una página
  abierta, la página avisa de que hay que recargar.
- **Seguridad básica:** política de contenido estricta (sin scripts ni estilos incrustados), límites de tamaño y de
  ritmo por conexión, validación de todos los datos que llegan, nombres sin caracteres de control, tope de salas y de
  conexiones, y el identificador secreto de cada jugador nunca se envía a los demás.

## Añadir o cambiar preguntas

Edita `public/questions.js`. Cada pregunta tiene esta forma:

```js
{id:'at01', c:'at', d:1, q:'¿Cuántos días y noches llovió sobre la tierra durante el diluvio?',
 o:['Cuarenta','Siete','Cien','Ciento cincuenta'], r:'Génesis 7:12', e:'Llovió cuarenta días y cuarenta noches.'}
```

- `c` es el tema: `at` (Antiguo Testamento), `ev` (Vida de Jesús), `nt` (Hechos y cartas), `vs` (Versículos) o `cu`
  (Cultura cristiana). `d` es la dificultad: 1 fácil, 2 media, 3 difícil.
- **La primera opción de `o` es siempre la correcta**; el juego las baraja al mostrarlas.
- `r` es la cita bíblica y `e` la explicación que se ve tras cada ronda. Cada `id` debe ser único.
- Después ejecuta `npm test`: revisa que no haya ids repetidos, que cada pregunta tenga 4 opciones distintas, etc.

## Pruebas

```bash
npm test
```

Ejecuta 84 pruebas, con los relojes acelerados:

- **Trivia y servidor** (23 + 11): el banco de preguntas, las reglas de puntos y el servidor completo con clientes
  WebSocket reales (partida de 4 jugadores con puntos exactos, reconexión, anfitrión que se va, expulsión, sala llena,
  mensajes malformados, límites de ritmo, páginas estáticas…).
- **Progreso del Peregrino** (28): el generador de caminos (miles de caminos comprobados), cada lugar y cada regla (dado,
  aciertos y fallos, 6 que repite, turnos perdidos, puerta, quien se desconecta o se va, «Terminar partida», revancha) y una
  simulación de partidas de 4 jugadores que revisa la coherencia de cada estado que recibe cada cliente.

- **Memoria bíblica** (18): el mazo y sus tres tamaños, que las cartas ocultas no viajan al navegador, parejas, rachas,
  fallos, reloj y destapado automático, jugadores desconectados, final, desempates y la partida completa por WebSocket.

Para fijar el azar, `createApp` acepta estas opciones solo para pruebas: `rollDie` (el dado), `firstPlayer` (quién abre),
`board` (un camino fijo en vez del generado) y `seed` (la semilla de la partida).

## Límites y cosas a tener en cuenta

- **No es a prueba de tramposos.** La respuesta correcta no se envía hasta que acaba la ronda, pero el banco de preguntas
  viaja con la página (lo necesita el modo local), así que una persona con conocimientos técnicos podría consultarlo. Es un
  juego para familia y amigos, no para torneos con premio. Para endurecerlo habría que quitar el modo local del navegador y
  dejar el banco solo en el servidor.
- **Las salas están en memoria.** Un reinicio del servidor las borra. No hay base de datos ni archivos que guardar.
- **Un solo proceso.** Una instancia modesta aguanta cómodamente decenas de salas a la vez (el tope por defecto es 300).
- **Privacidad:** no hay cuentas, cookies ni analítica. El navegador guarda tu nombre y personaje (`localStorage`) y un
  identificador aleatorio por pestaña (`sessionStorage`) para poder reconectarte. El servidor conserva el nombre y el
  personaje solo en memoria mientras existe la sala.
- **Moderación:** los nombres son libres (16 caracteres como máximo) y no hay chat. El anfitrión puede quitar a una persona
  de la sala de espera y esa persona no puede volver a esa sala.
- Los versículos de la pantalla final son citas breves de la traducción Reina-Valera; si publicas el juego para mucha
  gente, comprueba que su uso encaje con la licencia de la traducción que prefieras.

## Solución de problemas

| Síntoma                                                      | Qué hacer                                                                                                                                  |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| «El servidor está despertando…»                              | Es el plan gratuito de Render despertando. Espera hasta un minuto.                                                                         |
| «Abre el juego desde la dirección del servidor»              | Abriste `index.html` como archivo. Entra por `http://localhost:3000` (o la dirección pública) con el servidor encendido.                    |
| «Tu partida se abrió en otra pestaña»                        | Tienes la misma partida en dos pestañas. Toca **Jugar aquí** en la que quieras conservar.                                                  |
| No abre desde otro dispositivo de mi red                     | Usa la dirección `192.168…` que muestra la consola y permite el puerto 3000 en el firewall.                                                 |
| «Copiar enlace» no copia                                     | Algunos navegadores bloquean el portapapeles en páginas sin HTTPS. La dirección también aparece escrita bajo los botones para copiarla a mano. |
| «La sala ya no existe»                                       | El servidor se reinició o todos salieron. Crea una sala nueva.                                                                             |

## Licencias

Las tipografías (Uncial Antiqua, Alegreya y Alegreya Sans) se distribuyen con licencia SIL Open Font License 1.1; el texto
completo está en `public/fonts/LICENCIAS.txt`. El servidor usa la biblioteca [`ws`](https://github.com/websockets/ws)
(licencia MIT).
