# Adapt Personal OS to your tools

[Português](ADAPTAR.md) · **English** · [Español](ADAPTAR.es.md)

The panel was built for one person, with Google, Asana, Todoist, Beeper and OpenBot. None of that is required. This guide shows how to swap each piece for the tools you use: another email provider, another task manager, any MCP server or another agent system.

**Summary:** the page only knows one data format per column. The server is what talks to the outside world. To swap a tool, you write a function that fetches the data and returns that same format. The page does not change.

```mermaid
flowchart LR
  P["index.html<br/>(the page)"] -- "GET /api/all" --> S["server.mjs"]
  P -- "POST /api/&lt;action&gt;" --> S
  S --> R["read.*<br/>fetch data"]
  S --> A["actions.*<br/>do something"]
  R & A --> M["MCP<br/>(conectores/mcp.mjs)"]
  R & A --> H["REST API<br/>(jsonFetch)"]
  R & A --> C["Local program<br/>(execFile)"]
  A --> O["Agents<br/>(OpenBot or other)"]
```

## Start with the demo

```sh
node demo.mjs   # http://127.0.0.1:8090/
```

`demo.mjs` serves the page with made-up data. Use it to work on the interface without accounts. To try a new format, change the data there before plugging in the real tool.

## Three levels of adaptation

| Level | Example | Where to change | Effort |
|---|---|---|---|
| 1. Configure | your Google accounts, time zone, default agent names | `.env` and one line of `index.html` | minutes |
| 2. Swap the tool behind a column | Outlook instead of Gmail, Linear instead of Asana | one function in `server.mjs` | an afternoon |
| 3. Create a new column | Notion, CRM, GitHub, finances | `server.mjs` and `index.html` | one or two days |

---

## 1. Configure

Copy `exemplo.env` to `.env` and fill in only what you will use. A source without configuration shows an error in its own column, and the rest of the panel keeps working.

- **Accounts:** `POS_ACCOUNTS` says which Google accounts appear and with which label. The keys (`trabalho`, `pessoal`) are what goes to the MCP server as `account`.
- **Time zone:** `POS_TZ` and `POS_OFFSET`.
- **Default agents per column:** in `index.html`, look for `const AG_DEF=` and replace the names with your agents' names:

  ```js
  const AG_DEF={gmail:'Carteiro',beeper:'Mensageiro',asana:'Gestor de Projetos',todoist:'Assistente Executivo',agenda:'Assistente Executivo'};
  ```

- **Columns you don't use:** collapse them in the panel (they become a book spine) or remove the key from `SRC` in `index.html`.

---

## 2. Swap the tool behind a column

Each column has one function in `read` (fetch) and a few in `actions` (complete, archive…), in `server.mjs`. Rewrite those functions for your tool and return the **same format** as in the table below. The page won't notice the swap.

### The format of each column

| Column | Function | Each item must have | Optional |
|---|---|---|---|
| Calendar | `read.agenda({from, days})` | `id, account, title, start, end, allDay` | `location, link, organizer, mine, attendees, response` |
| Tasks A (Asana) | `read.asana()` | `id, title, due` (`YYYY-MM-DD` or `null`) | `dueTime, project, subtasks, link` |
| Tasks B (Todoist) | `read.todoist({filter})` | `id, title, due, priority` (4 = urgent) | `dueTime, project, projectId, labels, recurring, link` |
| Email | `read.gmail({q, max})` | `{accounts, inbox: {account: [{id, threadId, from, subject, snippet, date, unread}]}}` | `starred, important` |
| Messages | `read.beeper({q, limit})` | `id, title, network, unread, last` | `type, muted, pinned, img, preview {sender, text}` |

Dates with a time go in ISO format with a time zone (`2026-12-09T15:00:00-03:00`). The full list of routes, including actions, is in `server.mjs` (the `read`, `detail` and `actions` objects).

### Three ways to talk to the tool

**Through MCP.** If the tool has an MCP server over HTTP, use `conectores/mcp.mjs`. First find out the names of the tools and their arguments:

```sh
node conectores/mcp.mjs https://your-mcp-server/mcp YOUR_TOKEN
# list_events(start, end, calendar)  Lists events…
# send_mail(to, subject, body)       Sends an email…
```

Then call it on the server:

```js
import {mcp} from './conectores/mcp.mjs';
const r = await mcp(process.env.MY_MCP_URL, process.env.MY_MCP_TOKEN, 'list_events', {start: timeMin, end: timeMax});
```

The client opens a session when the server asks for one, reads the reply as JSON or SSE, and returns the result as an object. MCP servers that only run over stdio (the "local command" mode) need an HTTP bridge in front.

**Through a REST API.** This is what the panel does with Asana, Todoist and Habitify. Use the existing `jsonFetch`:

```js
const linear = body => jsonFetch('https://api.linear.app/graphql', {method: 'POST', body: JSON.stringify(body),
  headers: {Authorization: process.env.LINEAR_API_KEY, 'Content-Type': 'application/json'}});
```

**Through a local program.** This is what the panel does with Beeper (`beeper-agent`). Run the program with `execFile` and read its JSON output. Never build the command by joining text: pass the arguments as a list.

### Example: Outlook instead of Gmail, through MCP

The name `list_messages` and the fields below are **illustrative**. Each MCP server uses its own; check with `node conectores/mcp.mjs URL`.

```js
async gmail(p) {
  const list = await mcp(process.env.OUTLOOK_MCP_URL, process.env.OUTLOOK_MCP_TOKEN, 'list_messages', {folder: 'inbox', top: 30});
  return {accounts: ACCOUNTS, inbox: {work: list.value.map(m => ({
    id: m.id, threadId: m.conversationId, from: `"${m.from.emailAddress.name}" <${m.from.emailAddress.address}>`,
    subject: m.subject, snippet: m.bodyPreview, date: Date.parse(m.receivedDateTime), unread: !m.isRead,
  }))}};
},
```

Do the same with the column's actions (`gmail/archive`, `gmail/read`…) in `actions`, and with `detail.thread`, which opens the full email.

### Ideas for swaps

| Column | Swap for | Usually through |
|---|---|---|
| Calendar | Outlook, iCloud, Cal.com | MCP or API (CalDAV for iCloud) |
| Email | Outlook, Fastmail, IMAP | MCP, API (JMAP for Fastmail) or a local IMAP program |
| Tasks | Linear, ClickUp, Notion, Trello, Jira, Google Tasks, TickTick | REST API; several have an MCP server |
| Messages | Slack, Discord, Telegram, Matrix | bot or account API |
| Habits | Streaks, Loop, a spreadsheet | export or API |

---

## 3. Create a new column

Example: a **GitHub** column with the pull requests waiting for your review.

1. **Server: fetch the data.** Create `read.github` in `server.mjs`. The `/api/all` route automatically includes every `read` function, and the cache applies to it too (adjust the time in `TTL`).

   ```js
   async github() {
     const r = await jsonFetch('https://api.github.com/search/issues?q=is:pr+is:open+review-requested:@me',
       {headers: {Authorization: 'Bearer ' + process.env.GITHUB_TOKEN, Accept: 'application/vnd.github+json'}});
     return r.items.map(i => ({id: String(i.id), title: i.title, repo: i.repository_url.split('/').slice(-1)[0], link: i.html_url, updated: i.updated_at}));
   },
   ```

2. **Server: the actions (if any).** Each action is an entry in `actions`, called through `POST /api/<name>`, which already requires the `X-POS` header.

3. **Page: register the column.** In `index.html`:
   - add `'github'` to `SRC` and `github:{t:'GitHub',ico:'star'}` to `META` (`ico` is one of the icons of the `ico` function, such as `star`, `spark` or `archive`);
   - write `RENDER.github=()=>{…}`, which draws the column (copy `RENDER.asana` or a similar one and change the fields). The board, the column order and the book spine adjust on their own;
   - for the agents menu and the command bar, add the column to `AG_DEF`, `CMD_A` and `PLAT`.

4. **Test it in the demo**, with a made-up list in `demo.mjs`, before plugging in the real token.

---

## Agents: OpenBot or another system

The panel talks to agents through three points in `server.mjs`:

| Point | What it does | With OpenBot |
|---|---|---|
| `read.agentes()` | lists who can receive requests: `id, name, title, hue, auto` | reads the list from the OpenBot installed on the machine |
| `actions['agente/enviar']` `{agentId, text}` | delivers the request and returns an `id` | OpenBot's local automation API |
| `detail.agente({agent, id})` | tells whether it finished and what the reply was: `status, answer` | same API |

To use another system (an n8n flow, your own webhook, an AI model called directly through its API), rewrite only those three. The command bar, right-click, "Pedir a…" and the Agents screen stay the same.

Example with a webhook that replies right away:

```js
// const replies = new Map();  (at the top of server.mjs)
'agente/enviar': async ({agentId, text}) => {
  const r = await jsonFetch(process.env.MY_WEBHOOK, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({agentId, text})});
  replies.set(r.id, r.reply);  // keep the reply so detail.agente can return it
  return {id: r.id, status: 'completed'};
},
```

---

## Before going live

- **Secrets out of the code.** Tokens go in environment variables or in files listed in `.gitignore`, never in `index.html`.
- **Outside data enters as text.** The page builds everything with `textContent`. Don't use `innerHTML` with anything that came from a tool.
- **Nothing from outside on the page.** No CDN, no web fonts. Third-party images go through the server, as `/api/img` does.
- **Batch actions show the plan first**, and an action that sends something to a person only goes out with a click, with the text in view.
- **Keep the panel on a private network.** To open it over the internet, use the password-and-code login (`auth.mjs`) behind a proxy.
