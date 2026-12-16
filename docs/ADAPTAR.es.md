# Adapta Personal OS a tus herramientas

[Português](ADAPTAR.md) · [English](ADAPT.en.md) · **Español**

El panel se hizo para una persona, con Google, Asana, Todoist, Beeper y OpenBot. Nada de eso es obligatorio. Esta guía muestra cómo cambiar cada pieza por las herramientas que usas: otro correo, otro gestor de tareas, cualquier servidor MCP u otro sistema de agentes.

**Resumen:** la página solo conoce un formato de datos por columna. Quien habla con el mundo exterior es el servidor. Para cambiar una herramienta, escribes una función que busca los datos y entrega ese mismo formato. La página no cambia.

```mermaid
flowchart LR
  P["index.html<br/>(la página)"] -- "GET /api/all" --> S["server.mjs"]
  P -- "POST /api/&lt;acción&gt;" --> S
  S --> R["read.*<br/>buscar datos"]
  S --> A["actions.*<br/>hacer algo"]
  R & A --> M["MCP<br/>(conectores/mcp.mjs)"]
  R & A --> H["API REST<br/>(jsonFetch)"]
  R & A --> C["Programa local<br/>(execFile)"]
  A --> O["Agentes<br/>(OpenBot u otro)"]
```

## Empieza por la demostración

```sh
node demo.mjs   # http://127.0.0.1:8090/
```

`demo.mjs` sirve la página con datos inventados. Úsala para trabajar en la interfaz sin cuentas. Para probar un formato nuevo, cambia los datos ahí antes de conectar la herramienta real.

## Tres niveles de adaptación

| Nivel | Ejemplo | Dónde tocar | Esfuerzo |
|---|---|---|---|
| 1. Configurar | tus cuentas de Google, zona horaria, nombres de los agentes predeterminados | `.env` y una línea de `index.html` | minutos |
| 2. Cambiar la herramienta de una columna | Outlook en lugar de Gmail, Linear en lugar de Asana | una función en `server.mjs` | una tarde |
| 3. Crear una columna nueva | Notion, CRM, GitHub, finanzas | `server.mjs` e `index.html` | uno o dos días |

---

## 1. Configurar

Copia `exemplo.env` a `.env` y completa solo lo que vayas a usar. Una fuente sin configurar muestra el error en su propia columna, y el resto del panel funciona.

- **Cuentas:** `POS_ACCOUNTS` indica qué cuentas de Google aparecen y con qué etiqueta. Las claves (`trabalho`, `pessoal`) son lo que se envía al servidor MCP como `account`.
- **Zona horaria:** `POS_TZ` y `POS_OFFSET`.
- **Agentes predeterminados de cada columna:** en `index.html`, busca `const AG_DEF=` y cambia los nombres por los de tus agentes:

  ```js
  const AG_DEF={gmail:'Carteiro',beeper:'Mensageiro',asana:'Gestor de Projetos',todoist:'Assistente Executivo',agenda:'Assistente Executivo'};
  ```

- **Columnas que no usas:** pliégalas en el panel (se vuelven un lomo de libro) o quita la clave de `SRC` en `index.html`.

---

## 2. Cambiar la herramienta de una columna

Cada columna tiene una función en `read` (buscar) y algunas en `actions` (completar, archivar…), en `server.mjs`. Reescribe esas funciones para tu herramienta y devuelve el **mismo formato** de la tabla de abajo. La página no nota el cambio.

### El formato de cada columna

| Columna | Función | Cada elemento debe tener | Opcional |
|---|---|---|---|
| Calendario | `read.agenda({from, days})` | `id, account, title, start, end, allDay` | `location, link, organizer, mine, attendees, response` |
| Tareas A (Asana) | `read.asana()` | `id, title, due` (`AAAA-MM-DD` o `null`) | `dueTime, project, subtasks, link` |
| Tareas B (Todoist) | `read.todoist({filter})` | `id, title, due, priority` (4 = urgente) | `dueTime, project, projectId, labels, recurring, link` |
| Correo | `read.gmail({q, max})` | `{accounts, inbox: {cuenta: [{id, threadId, from, subject, snippet, date, unread}]}}` | `starred, important` |
| Mensajes | `read.beeper({q, limit})` | `id, title, network, unread, last` | `type, muted, pinned, img, preview {sender, text}` |

Las fechas con hora van en ISO con zona horaria (`2026-12-09T15:00:00-03:00`). La lista completa de rutas, con las acciones, está en `server.mjs` (objetos `read`, `detail` y `actions`).

### Tres formas de hablar con la herramienta

**Por MCP.** Si la herramienta tiene un servidor MCP por HTTP, usa `conectores/mcp.mjs`. Primero descubre el nombre de las herramientas y de sus argumentos:

```sh
node conectores/mcp.mjs https://tu-servidor-mcp/mcp TU_TOKEN
# list_events(start, end, calendar)  Lista eventos…
# send_mail(to, subject, body)       Envía un correo…
```

Después llámalo en el servidor:

```js
import {mcp} from './conectores/mcp.mjs';
const r = await mcp(process.env.MI_MCP_URL, process.env.MI_MCP_TOKEN, 'list_events', {start: timeMin, end: timeMax});
```

El cliente abre la sesión cuando el servidor la pide, lee la respuesta en JSON o en SSE y devuelve el resultado ya como objeto. Los servidores MCP que solo funcionan por stdio (el modo "comando local") necesitan un puente HTTP delante.

**Por API REST.** Es lo que hace el panel con Asana, Todoist y Habitify. Usa el `jsonFetch` que ya existe:

```js
const linear = body => jsonFetch('https://api.linear.app/graphql', {method: 'POST', body: JSON.stringify(body),
  headers: {Authorization: process.env.LINEAR_API_KEY, 'Content-Type': 'application/json'}});
```

**Por un programa local.** Es lo que hace el panel con Beeper (`beeper-agent`). Ejecuta el programa con `execFile` y lee la salida en JSON. Nunca armes el comando juntando texto: pasa los argumentos en una lista.

### Ejemplo: Outlook en lugar de Gmail, por MCP

El nombre `list_messages` y los campos de abajo son **ilustrativos**. Cada servidor MCP usa los suyos; revísalos con `node conectores/mcp.mjs URL`.

```js
async gmail(p) {
  const lista = await mcp(process.env.OUTLOOK_MCP_URL, process.env.OUTLOOK_MCP_TOKEN, 'list_messages', {folder: 'inbox', top: 30});
  return {accounts: ACCOUNTS, inbox: {trabajo: lista.value.map(m => ({
    id: m.id, threadId: m.conversationId, from: `"${m.from.emailAddress.name}" <${m.from.emailAddress.address}>`,
    subject: m.subject, snippet: m.bodyPreview, date: Date.parse(m.receivedDateTime), unread: !m.isRead,
  }))}};
},
```

Haz lo mismo con las acciones de la columna (`gmail/archive`, `gmail/read`…) en `actions`, y con `detail.thread`, que abre el correo completo.

### Ideas de cambio

| Columna | Cambia por | Cómo suele ser |
|---|---|---|
| Calendario | Outlook, iCloud, Cal.com | MCP o API (CalDAV en iCloud) |
| Correo | Outlook, Fastmail, IMAP | MCP, API (JMAP en Fastmail) o un programa local de IMAP |
| Tareas | Linear, ClickUp, Notion, Trello, Jira, Google Tasks, TickTick | API REST; varios tienen servidor MCP |
| Mensajes | Slack, Discord, Telegram, Matrix | API del bot o de la cuenta |
| Hábitos | Streaks, Loop, una hoja de cálculo | exportación o API |

---

## 3. Crear una columna nueva

Ejemplo: una columna **GitHub** con los pull requests que esperan tu revisión.

1. **Servidor: buscar los datos.** Crea `read.github` en `server.mjs`. La ruta `/api/all` ya incluye sola toda función de `read`, y la caché también vale para ella (ajusta el tiempo en `TTL`).

   ```js
   async github() {
     const r = await jsonFetch('https://api.github.com/search/issues?q=is:pr+is:open+review-requested:@me',
       {headers: {Authorization: 'Bearer ' + process.env.GITHUB_TOKEN, Accept: 'application/vnd.github+json'}});
     return r.items.map(i => ({id: String(i.id), title: i.title, repo: i.repository_url.split('/').slice(-1)[0], link: i.html_url, updated: i.updated_at}));
   },
   ```

2. **Servidor: las acciones (si las hay).** Cada acción es una entrada en `actions`, llamada con `POST /api/<nombre>`, que ya exige la cabecera `X-POS`.

3. **Página: registrar la columna.** En `index.html`:
   - añade `'github'` a `SRC` y `github:{t:'GitHub',ico:'star'}` a `META` (`ico` es uno de los iconos de la función `ico`, como `star`, `spark` o `archive`);
   - escribe `RENDER.github=()=>{…}`, que dibuja la columna (copia `RENDER.asana` u otra parecida y cambia los campos). El tablero, el orden de las columnas y el lomo se ajustan solos;
   - para el menú de agentes y la barra de comandos, añade la columna a `AG_DEF`, `CMD_A` y `PLAT`.

4. **Pruébala en la demostración**, con una lista inventada en `demo.mjs`, antes de conectar el token real.

---

## Agentes: OpenBot u otro sistema

El panel habla con los agentes por tres puntos de `server.mjs`:

| Punto | Qué hace | Con OpenBot |
|---|---|---|
| `read.agentes()` | lista quién puede recibir pedidos: `id, name, title, hue, auto` | lee la lista del OpenBot instalado en la máquina |
| `actions['agente/enviar']` `{agentId, text}` | entrega el pedido y devuelve un `id` | API local de automatización de OpenBot |
| `detail.agente({agent, id})` | dice si terminó y cuál fue la respuesta: `status, answer` | la misma API |

Para usar otro sistema (un flujo de n8n, un webhook tuyo, un modelo de IA llamado directamente por su API), reescribe solo esos tres. La barra de comandos, el clic derecho, el "Pedir a…" y la pantalla Agentes siguen iguales.

Ejemplo con un webhook que responde al instante:

```js
// const respuestas = new Map();  (al inicio de server.mjs)
'agente/enviar': async ({agentId, text}) => {
  const r = await jsonFetch(process.env.MI_WEBHOOK, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({agentId, text})});
  respuestas.set(r.id, r.respuesta);  // guarda la respuesta para que detail.agente la devuelva
  return {id: r.id, status: 'completed'};
},
```

---

## Antes de publicarlo

- **Secretos fuera del código.** Los tokens van en variables de entorno o en archivos listados en `.gitignore`, nunca en `index.html`.
- **Los datos de fuera entran como texto.** La página arma todo con `textContent`. No uses `innerHTML` con lo que venga de una herramienta.
- **Nada de fuera en la página.** Sin CDN, sin fuentes web. Las imágenes de terceros pasan por el servidor, como hace `/api/img`.
- **Las acciones en lote muestran el plan antes**, y una acción que envía algo a una persona solo sale con un clic, con el texto a la vista.
- **Deja el panel en la red privada.** Para abrirlo por internet, usa el login con contraseña y código (`auth.mjs`) detrás de un proxy.
