# Personal OS

[Português](README.md) · [English](README.en.md) · **Español**

**Todo tu día en una sola pantalla, con agentes de IA a un clic de cada elemento.**

Calendario y Gmail (varias cuentas de Google), tareas de Asana y Todoist, mensajes de Beeper (WhatsApp, Telegram, Instagram…) y hábitos de Habitify, uno al lado del otro. Cada elemento tiene sus propias acciones, y cualquier cosa puede convertirse en un pedido a un agente de [OpenBot](https://github.com/nightly-labs/openbot) sin salir del panel.

![Personal OS: cinco columnas con calendario, Asana, Todoist, correo y mensajes](docs/img/01-painel.webp)

<sub>Todas las imágenes usan la demostración con datos inventados (`node demo.mjs`). La interfaz está en portugués de Brasil; las etiquetas citadas abajo aparecen tal como se ven en pantalla, con su traducción.</sub>

Sin framework y sin compilación: un servidor Node que usa solo módulos nativos (`server.mjs`) y una única página (`index.html`). La página no carga nada de fuera.

---

## Dentro de OpenBot

El panel vive dentro del propio OpenBot. Pide **"abrir painel"** ("abrir panel") a cualquier agente y responde con una tarjeta pequeña en el chat, con los números del día. La tarjeta abre el panel en el panel lateral, junto a la conversación, y desde ahí se puede ampliar a pantalla completa.

![Personal OS en el panel lateral de OpenBot, junto a la conversación con un agente](docs/img/07-lado.webp)

![Personal OS ampliado a pantalla completa dentro de OpenBot](docs/img/08-cheia.webp)

<sub>En estas dos imágenes la ventana de OpenBot es un marco ilustrativo. El panel y la tarjeta de dentro son los reales, ejecutando la demostración.</sub>

---

## Llamar a agentes desde el panel

Cinco formas, de la más rápida a la más completa. Todas llegan al chat del agente en OpenBot con la marca `[Personal OS]`, y la respuesta vuelve a la pantalla **Agentes** del panel.

### 1. Barra de comandos de la columna

Cada columna tiene un campo como **"Peça algo à Agenda…"** ("Pide algo al Calendario…"). Mientras escribes, una línea avisa qué va a pasar:

- **"o painel faz e mostra o plano antes"** ("el panel lo hace y muestra el plan antes"): los pedidos simples los resuelve el propio panel al instante, sin agente;
- **"vai para Carteiro"** ("va a Carteiro"): lo demás va directo al agente predeterminado de esa columna, solo con el pedido, la plataforma y la fecha.

![Barra de comandos de la columna Correo: el pedido va al agente Carteiro](docs/img/06-barra.webp)

Lo que el panel hace por sí solo siempre muestra el plan antes. Desmarcas lo que no quieres, haces clic en **Aplicar** y todavía tienes **Desfazer** (Deshacer):

![Plan para pasar los eventos de hoy a mañana, con Aplicar y Cancelar](docs/img/05-plano.webp)

| Columna | El panel lo hace solo | Ejemplo que va al agente |
|---|---|---|
| Calendario | eventos de hoy a mañana (solo los tuyos; las invitaciones se quedan) | "reorganiza mi tarde para que quepa 1 h de concentración" |
| Todoist y Asana | vencidas a hoy, hoy a mañana (las recurrentes quedan fuera; se mantiene la hora) | "lista lo atrasado por proyecto" |
| Correo | marcar todos como leídos, archivar los correos de un remitente | "filtra los correos inútiles y archívalos" |
| Mensajes | marcar todas como leídas | "resume las conversaciones sin respuesta" |

### 2. Clic derecho en cualquier elemento

Correo, tarea, evento o mensaje: el clic derecho abre un menú con el agente responsable arriba. **Mayús + clic derecho** devuelve el menú normal del navegador.

![Clic derecho en un correo: pedir a Carteiro, a otro agente o a un canal](docs/img/04-menu.webp)

### 3. "Pedir a…" con el elemento citado

El elemento va adjunto, citado, y escribes lo que quieres. Se puede cambiar de agente o enviarlo a un canal de OpenBot.

![Ventana Pedir a, con el correo citado y el pedido a Carteiro](docs/img/11-pedir.webp)

### 4. Agentes predeterminados por columna

El icono de agente arriba de cada columna muestra quién atiende ahí. Pasa el ratón sobre un agente: **Pedir** envía un pedido sobre toda la plataforma, y **Marcar** lo deja como predeterminado. El panel también aprende con el uso: el agente que más usas en un espacio sube en la lista.

| Columna | Agente predeterminado |
|---|---|
| Correo | Carteiro |
| Mensajes | Mensageiro |
| Asana | Gestor de Projetos |
| Todoist y Calendario | Assistente Executivo |

### 5. Conversación con agentes

El botón ✦ de arriba (o **Ctrl+K → Falar com um agente**, "hablar con un agente") abre la pantalla **Agentes**: cada agente con la misma figura y el mismo color que en OpenBot, el historial de conversaciones y un campo para pedir más. Las respuestas admiten negrita y listas.

![Pantalla Agentes: conversación con Carteiro dentro del panel](docs/img/03-agentes.webp)

> **Cómo llega el pedido:** el servidor usa la API local de automatización de OpenBot. Solo reciben pedidos los agentes con **Permisos → Local scripts** activado en OpenBot; los demás aparecen atenuados en la lista.

---

## Más que un panel personal

Lo que mueve a Personal OS es un patrón: **cualquier fuente se vuelve una columna, y cualquier elemento se vuelve un pedido a un agente**. Calendario, correo y tareas son solo el primer uso. El mismo esqueleto sirve para otras cosas:

| Posibilidad | Lo que ya existe | Situación |
|---|---|---|
| **Panel de control de los agentes** | La pantalla **Automações** (Automatizaciones): las rutinas de todos los agentes de OpenBot, con su programación, la última y la próxima ejecución y los fallos destacados, con filtro por agente. También muestra los timers del servidor y las vigilancias. La pantalla **Agentes** lista todos los agentes, con figura, color, quién acepta pedidos y el historial de conversaciones. | ✓ Listo, solo lectura |
| **Una pantalla para lo que está conectado a OpenBot** | El servidor ya habla MCP: el Calendario y Gmail vienen de un servidor MCP, y `conectores/mcp.mjs` habla con cualquier servidor MCP por HTTP. Cada MCP se vuelve una columna con un adaptador pequeño, como muestra la [guía](docs/ADAPTAR.es.md). | Parcial: el adaptador se escribe a mano |
| Columna que se arma sola a partir de las herramientas de un MCP | — | Idea |
| Vista general de la operación: qué hace cada agente ahora, qué está en cola y el último error, en una sola pantalla | La pantalla Agentes ya muestra el estado de cada pedido hecho desde el panel (en cola, trabajando, respondido) | Idea, con la base lista |
| Agente de guardia que vigila una columna y deja el plan listo para que hagas clic en Aplicar | La barra de comandos ya arma el plan con Aplicar y Deshacer | Idea |
| Mesas listas por área (ventas, soporte, escuela, finanzas), armadas con otras fuentes | El formato de columna y la guía de adaptación | Idea |

![Pantalla Automatizaciones: rutinas de cada agente, con el fallo de la clasificación destacado](docs/img/12-automacoes.webp)

<sub>Datos de la demostración. Las rutinas vienen de un archivo JSON (`POS_ROTINAS`), escrito por una rutina de OpenBot que lista las rutinas de los agentes. El panel nunca muestra sus instrucciones, URLs ni cabeceras.</sub>

---

## El resto del panel

<table>
<tr>
<td width="62%"><img src="docs/img/02-escuro.webp" alt="Tema oscuro"></td>
<td><img src="docs/img/09-celular.webp" alt="En el móvil, con pestañas abajo"></td>
</tr>
<tr>
<td>Tema claro y oscuro</td>
<td>En el móvil: pestañas abajo, botón + y deslizar para actualizar. Se instala como app (PWA).</td>
</tr>
</table>

![Correo abierto en el cajón lateral, con Responder, Reenviar y Enviar a un agente](docs/img/10-email.webp)

- **Calendario** por día, semana y mes, con arrastrar y redimensionar eventos, y aceptar o rechazar invitaciones.
- **Tareas** de Asana y Todoist agrupadas por fecha o por proyecto. Asana abre con subtareas, campos, comentarios con sus imágenes adjuntas y fotos de las personas. Todoist abre en una tarjeta del mismo estilo, con la prioridad en colores de urgencia (rojo, amarillo, verde).
- **Correo** en su versión original (colores, botones, imágenes a través del propio servidor) o solo texto. Se puede responder, reenviar, archivar y enviar a la papelera.
- **Mensajes** de Beeper con fotos, audios transcritos, respuestas y menciones, sin marcar la conversación como leída al abrirla. Se pueden reenviar uno o varios mensajes a la vez a hasta 5 conversaciones, poner el recordatorio nativo de Beeper y, en conversaciones fusionadas (la misma persona en WhatsApp e Instagram, por ejemplo), ver de qué red vino cada mensaje y elegir por cuál enviar.
- **Deshacer** en casi todas las acciones, **Ctrl+K** para buscar en todo, **Meu dia** ("Mi día": foco, hábitos y notas), pomodoro y una pantalla de automatizaciones de solo lectura.
- **Mini base de datos local** (`pos.db`, SQLite nativo de Node): búsqueda instantánea que también encuentra completados y elementos antiguos, sin acentos; bloque **Relacionados** que vincula correos, tareas, eventos, conversaciones y pedidos a agentes; **O que fiz hoje** (Lo que hice hoy), con Deshacer que sobrevive a recargar la página. Guarda solo títulos y fragmentos cortos y borra todo lo que tenga más de 90 días.
- Las columnas se pliegan como lomos de libro, se reordenan y se maximizan.

---

## Estilo visual

Todo el estilo está en el propio `index.html`, sin framework, fuentes web ni biblioteca de iconos.

- **Vidrio claro:** tarjetas translúcidas, con desenfoque, sobre un fondo de degradados suaves en azul, lila y verde. Si el sistema pide menos transparencia, las tarjetas se vuelven sólidas.
- **Un color por columna:** Agenda azul, Asana rosa, Todoist naranja, Correo ámbar y Mensajes verde. El color aparece como un tono en la parte superior de la tarjeta, en el lomo cuando la columna está plegada y, en el móvil, en el fondo de la pantalla, el botón + y la pestaña activa.
- **Tema claro y oscuro**, con las mismas variables de color.
- **Fuente del sistema:** SF Pro en Mac, Segoe UI en Windows. El texto crece con la pantalla, de 14 a 22 px, para seguir legible en 4K.
- **Cada columna se adapta a su propio ancho**, no solo al de la pantalla. En una columna estrecha, por ejemplo, los botones de una invitación bajan debajo del título.
- **Sin animaciones** cuando el sistema pide menos movimiento.

Para cambiar los colores, edita las variables al principio de `<style>` (`:root` para el claro y `[data-theme=dark]` para el oscuro). El color de cada columna está en `.panel[data-p=agenda]{--c:…}` y en las líneas de al lado.

---

## Pruébalo sin ninguna cuenta

```sh
node demo.mjs        # http://127.0.0.1:8090/
```

La demostración sirve el mismo `index.html` con datos inventados que siguen la fecha de hoy. Las acciones responden "ok" sin guardar nada, y los pedidos a agentes reciben una respuesta fija después de unos segundos.

## Adáptalo a tus herramientas

¿No usas Gmail, Asana o Beeper? Cada columna es una función del servidor que entrega un formato simple, así que puedes cambiar la herramienta de detrás sin tocar la página: Outlook en lugar de Gmail, Linear o Notion en lugar de Asana, cualquier servidor MCP u otro sistema de agentes en lugar de OpenBot.

- **[Guía de adaptación](docs/ADAPTAR.es.md):** el formato de cada columna, recetas con MCP, API y programas locales, cómo crear una columna nueva y cómo conectar otros agentes.
- **`conectores/mcp.mjs`:** cliente MCP mínimo. `node conectores/mcp.mjs URL TOKEN` lista las herramientas de cualquier servidor MCP por HTTP.

## Cómo ejecutarlo con tus cuentas

Requisitos: Node 22.13 o más reciente (usa `node:sqlite`), más las integraciones que quieras usar. Lo que quede sin configurar muestra el error solo en su propia columna.

| Integración | Qué necesita |
|---|---|
| Calendario y Gmail | un servidor MCP de Google Workspace (`POS_GOOGLE_MCP`) y su token |
| Todoist | token de la API en un archivo (`TODOIST_TOKEN_FILE`) |
| Asana | token personal (`ASANA_ACCESS_TOKEN`) |
| Mensajes | el CLI `beeper-agent` en el PATH |
| Hábitos | clave de la API de Habitify en un archivo (`HABITIFY_KEY_FILE`) |
| Agentes | OpenBot instalado en la misma máquina (`OPENBOT_DIR`) |
| Audio | un comando `transcrever` (transcripción local) en el PATH |

```sh
npm install          # solo el generador de QR del login público
cp exemplo.env .env  # complétalo
set -a; . ./.env; set +a; node server.mjs
```

El panel abre en `http://127.0.0.1:8091/`. Déjalo solo en la red privada (por ejemplo, Tailscale). Para abrirlo por internet, pon delante un proxy (Caddy, nginx) que marque el pedido con `X-POS-Public: 1`. Entonces el panel exige contraseña y código del autenticador (`auth.mjs`), registrados desde la red privada en `/auth/setup`.

Para la tarjeta del chat, ejecuta `node cartao.mjs` y muestra el HTML que imprime en una tarjeta de página de OpenBot.

## Organización

| Archivo | Función |
|---|---|
| `server.mjs` | API (`/api/...`), integraciones, caché y entrega de la página |
| `banco.mjs` | mini base de datos (`node:sqlite`): búsqueda, vínculos, diario con Deshacer y preferencias |
| `index.html` | la página entera: estilos, estructura y scripts en un solo archivo |
| `demo.mjs` y `demo/` | demostración con datos inventados y las figuras de los agentes |
| `conectores/mcp.mjs` | cliente MCP por HTTP, para conectar otras herramientas |
| `docs/ADAPTAR.md` | guía de adaptación (también en [inglés](docs/ADAPT.en.md) y [español](docs/ADAPTAR.es.md)) |
| `auth.mjs` | login de la dirección pública (contraseña + TOTP) y clave de la tarjeta |
| `cartao.mjs` | tarjeta del chat de OpenBot (`node cartao.mjs`, `novo`, `desligar`) |
| `avatares.mjs` | dibuja las figuras de los agentes con el código del propio OpenBot |
| `pwa/` | manifiesto de la app; coloca ahí los iconos PNG (192, 512, 512 con máscara y apple-touch-icon) |
| `dashboard/resumo.mjs` | resumen en texto para una tarjeta de dashboard |
| `shot.mjs` | capturas de pantalla para revisar (Chrome sin ventana) |

## Seguridad

- Ningún secreto está en el código. Tokens y claves vienen de variables de entorno o de archivos fuera de Git (ver `.gitignore`).
- La página no carga nada de fuera, y el contenido externo entra solo como texto. Los correos se abren en un marco sin scripts, y las imágenes pasan por el propio servidor.
- Las acciones de escritura exigen la cabecera `X-POS`, contra pedidos que vienen de otros sitios. Los mensajes a personas solo salen con un clic explícito, con el texto a la vista.
- Los pedidos que cambian varios elementos a la vez siempre muestran la lista antes, lo haga el panel o un agente.

Hecho en portugués de Brasil, para uso personal.
