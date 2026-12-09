# Personal OS

[Português](README.md) · **English** · [Español](README.es.md)

**Your whole day on one screen, with AI agents one click away from every item.**

Calendar and Gmail (several Google accounts), Asana and Todoist tasks, Beeper messages (WhatsApp, Telegram, Instagram…) and Habitify habits, side by side. Every item has its own actions, and anything can become a request to an [OpenBot](https://github.com/nightly-labs/openbot) agent without leaving the panel.

![Personal OS: five columns with calendar, Asana, Todoist, email and messages](docs/img/01-painel.webp)

<sub>All images come from the demo with made-up data (`node demo.mjs`). The interface is in Brazilian Portuguese; labels quoted below are shown as they appear on screen, with a translation.</sub>

No framework and no build step: a Node server that uses only built-in modules (`server.mjs`) and a single page (`index.html`). The page loads nothing from outside.

---

## Inside OpenBot

The panel lives inside OpenBot itself. Ask any agent to **"abrir painel"** ("open panel") and it replies with a small card in the chat showing the day's numbers. The card opens the panel in the side panel, next to the conversation, and from there you can expand it to full screen.

![Personal OS in the OpenBot side panel, next to a conversation with an agent](docs/img/07-lado.webp)

![Personal OS expanded to full screen inside OpenBot](docs/img/08-cheia.webp)

<sub>In these two images the OpenBot window is an illustrative frame. The panel and the card inside it are the real ones, running the demo.</sub>

---

## Calling agents from the panel

Five ways, from fastest to most complete. They all reach the agent's chat in OpenBot tagged `[Personal OS]`, and the reply comes back to the panel's **Agentes** (Agents) screen.

### 1. Column command bar

Every column has a field such as **"Peça algo à Agenda…"** ("Ask the Calendar something…"). As you type, a line tells you what will happen:

- **"o painel faz e mostra o plano antes"** ("the panel does it and shows the plan first"): simple requests are handled right away by the panel itself, with no agent;
- **"vai para Carteiro"** ("goes to Carteiro"): everything else goes straight to that column's default agent, with only the request, the platform and the date.

![Command bar of the Email column: the request goes to the Carteiro agent](docs/img/06-barra.webp)

Whatever the panel does on its own always shows the plan first. You untick what you don't want, click **Aplicar** (Apply) and you still have **Desfazer** (Undo):

![Plan to move today's events to tomorrow, with Apply and Cancel](docs/img/05-plano.webp)

| Column | The panel does it on its own | Example that goes to the agent |
|---|---|---|
| Calendar | today's events to tomorrow (only yours; invitations stay) | "rearrange my afternoon to fit 1 h of focus" |
| Todoist and Asana | overdue to today, today to tomorrow (recurring tasks are left out; the time of day is kept) | "list what is overdue by project" |
| Email | mark all as read, archive emails from a sender | "filter out the useless emails and archive them" |
| Messages | mark all as read | "summarize the conversations waiting for a reply" |

### 2. Right-click any item

Email, task, event or message: right-click opens a menu with the responsible agent at the top. **Shift + right-click** brings back the browser's normal menu.

![Right-click on an email: ask Carteiro, another agent or a channel](docs/img/04-menu.webp)

### 3. "Pedir a…" ("Ask…") with the item quoted

The item goes along, quoted, and you write what you want. You can switch agents or send it to an OpenBot channel.

![The Ask window, with the email quoted and the request to Carteiro](docs/img/11-pedir.webp)

### 4. Default agents per column

The agent icon at the top of each column shows who handles it. Hover over an agent: **Pedir** (Ask) sends a request about the whole platform, and **Marcar** (Set) makes it the default. The panel also learns from use: the agent you use most in a space moves up the list.

| Column | Default agent |
|---|---|
| Email | Carteiro |
| Messages | Mensageiro |
| Asana | Gestor de Projetos |
| Todoist and Calendar | Assistente Executivo |

### 5. Conversations with agents

The ✦ button at the top (or **Ctrl+K → Falar com um agente**, "talk to an agent") opens the **Agentes** screen: each agent with the same figure and color as in OpenBot, the conversation history and a field to ask for more. Replies support bold and lists.

![Agents screen: a conversation with Carteiro inside the panel](docs/img/03-agentes.webp)

> **How a request arrives:** the server uses OpenBot's local automation API. Only agents with **Permissions → Local scripts** turned on in OpenBot receive requests; the others appear greyed out in the list.

---

## More than a personal panel

What drives Personal OS is a pattern: **any source becomes a column, and any item becomes a request to an agent**. Calendar, email and tasks are just the first use. The same skeleton works for other things:

| Possibility | What already exists | Status |
|---|---|---|
| **Control panel for the agents** | The **Automações** (Automations) screen: the routines of every OpenBot agent, with their schedule, last and next run and failures highlighted, filterable by agent. It also shows the server's timers and watchdogs. The **Agentes** screen lists every agent, with figure, color, who accepts requests and the conversation history. | ✓ Ready, read-only |
| **A screen for what is connected to OpenBot** | The server already speaks MCP: Calendar and Gmail come from an MCP server, and `conectores/mcp.mjs` talks to any MCP server over HTTP. Each MCP becomes a column with a small adapter, as the [guide](docs/ADAPT.en.md) shows. | Partial: the adapter is written by hand |
| A column that builds itself from an MCP server's tools | — | Idea |
| Operations overview: what each agent is doing right now, what is queued and the last error, on one screen | The Agents screen already shows the state of each request made from the panel (queued, working, answered) | Idea, with the base in place |
| An on-call agent that watches a column and leaves the plan ready for you to click Apply | The command bar already builds the plan with Apply and Undo | Idea |
| Ready-made desks per area (sales, support, school, finance), built from other sources | The column format and the adaptation guide | Idea |

![Automations screen: each agent's routines, with the triage failure highlighted](docs/img/12-automacoes.webp)

<sub>Demo data. Routines come from a JSON file (`POS_ROTINAS`), written by an OpenBot routine that lists the agents' routines. The panel never shows their instructions, URLs or headers.</sub>

---

## The rest of the panel

<table>
<tr>
<td width="62%"><img src="docs/img/02-escuro.webp" alt="Dark theme"></td>
<td><img src="docs/img/09-celular.webp" alt="On a phone, with tabs at the bottom"></td>
</tr>
<tr>
<td>Light and dark themes</td>
<td>On a phone: tabs at the bottom, a + button and pull to refresh. Installs as an app (PWA).</td>
</tr>
</table>

![Email open in the side drawer, with Reply, Forward and Send to an agent](docs/img/10-email.webp)

- **Calendar** by day, week and month, with drag and resize for events, and accept or decline for invitations.
- **Tasks** from Asana and Todoist grouped by due date or project. Asana tasks open with subtasks, fields, comments with their attached images, and people's photos. Todoist tasks open in a card with the same style, with priority colored by urgency (red, yellow, green).
- **Email** in its original version (colors, buttons, images through the panel's own server) or plain text. You can reply, forward, archive and move to trash.
- **Messages** from Beeper with photos, transcribed audio, replies and mentions, without marking the conversation as read when you open it. You can forward one or several messages at once to up to 5 conversations, set Beeper's native reminder and, in merged conversations (the same person on WhatsApp and Instagram, for example), see which network each message came from and choose which one to send through.
- **Undo** on almost every action, **Ctrl+K** to search everything, **Meu dia** ("My day": focus, habits and notes), a pomodoro timer and a read-only automations screen.
- **Small local database** (`pos.db`, Node's built-in SQLite): instant search that also finds completed and older items, accent-insensitive; a **Relacionados** (Related) block that links emails, tasks, events, chats and agent requests; **O que fiz hoje** (What I did today), with Undo that survives a page reload. It keeps only titles and short snippets and deletes anything older than 90 days.
- Columns collapse into book spines, reorder and maximize.

---

## Visual style

All of the styling lives in `index.html` itself, with no framework, web fonts or icon library.

- **Light glass:** translucent, blurred cards over a soft gradient background in blue, lilac and green. When the system asks for reduced transparency, the cards turn solid.
- **One color per column:** Calendar blue, Asana pink, Todoist orange, Email amber and Messages green. The color shows as a tint at the top of the card, on the spine when the column is collapsed and, on the phone, in the screen background, the + button and the active tab.
- **Light and dark themes**, built on the same color variables.
- **System font:** SF Pro on Mac, Segoe UI on Windows. Text scales with the screen, from 14 to 22 px, so it stays readable on 4K.
- **Each column adapts to its own width**, not only to the screen's. In a narrow column, for example, an invite's buttons move below its title.
- **No animations** when the system asks for reduced motion.

To change the colors, edit the variables at the top of `<style>` (`:root` for light and `[data-theme=dark]` for dark). Each column's color is in `.panel[data-p=agenda]{--c:…}` and the lines next to it.

---

## Try it without any account

```sh
node demo.mjs        # http://127.0.0.1:8090/
```

The demo serves the same `index.html` with made-up data that follows today's date. Actions answer "ok" without saving anything, and requests to agents get a fixed reply after a few seconds.

## Adapt it to your tools

Not using Gmail, Asana or Beeper? Each column is one function on the server that returns a simple format, so you can swap the tool behind it without touching the page: Outlook instead of Gmail, Linear or Notion instead of Asana, any MCP server, or another agent system instead of OpenBot.

- **[Adaptation guide](docs/ADAPT.en.md):** the format of each column, recipes with MCP, APIs and local programs, how to create a new column and how to plug in other agents.
- **`conectores/mcp.mjs`:** minimal MCP client. `node conectores/mcp.mjs URL TOKEN` lists the tools of any MCP server over HTTP.

## Running it with your accounts

Requirements: Node 22.13 or newer (it uses `node:sqlite`), plus the integrations you want. Anything left unconfigured shows its error only in its own column.

| Integration | What it needs |
|---|---|
| Calendar and Gmail | a Google Workspace MCP server (`POS_GOOGLE_MCP`) and its token |
| Todoist | API token in a file (`TODOIST_TOKEN_FILE`) |
| Asana | personal access token (`ASANA_ACCESS_TOKEN`) |
| Messages | the `beeper-agent` CLI in the PATH |
| Habits | Habitify API key in a file (`HABITIFY_KEY_FILE`) |
| Agents | OpenBot installed on the same machine (`OPENBOT_DIR`) |
| Audio | a `transcrever` command (local transcription) in the PATH |

```sh
npm install          # only the QR code generator for the public login
cp exemplo.env .env  # fill it in
set -a; . ./.env; set +a; node server.mjs
```

The panel opens at `http://127.0.0.1:8091/`. Keep it on a private network only (for example, Tailscale). To open it over the internet, put a proxy in front (Caddy, nginx) that tags requests with `X-POS-Public: 1`. The panel then requires a password and an authenticator code (`auth.mjs`), set up from the private network at `/auth/setup`.

For the chat card, run `node cartao.mjs` and show the HTML it prints in an OpenBot page card.

## Layout

| File | Role |
|---|---|
| `server.mjs` | API (`/api/...`), integrations, cache and page delivery |
| `banco.mjs` | small database (`node:sqlite`): search, links, undoable activity log and preferences |
| `index.html` | the whole page: styles, markup and scripts in one file |
| `demo.mjs` and `demo/` | demo with made-up data and the agents' figures |
| `conectores/mcp.mjs` | MCP client over HTTP, to plug in other tools |
| `docs/ADAPTAR.md` | adaptation guide (also in [English](docs/ADAPT.en.md) and [Spanish](docs/ADAPTAR.es.md)) |
| `auth.mjs` | login for the public address (password + TOTP) and the card key |
| `cartao.mjs` | OpenBot chat card (`node cartao.mjs`, `novo`, `desligar`) |
| `avatares.mjs` | draws the agents' figures with OpenBot's own code |
| `pwa/` | app manifest; put the PNG icons there (192, 512, 512 maskable and apple-touch-icon) |
| `dashboard/resumo.mjs` | text summary for a dashboard card |
| `shot.mjs` | screenshots for checking (headless Chrome) |

## Security

- No secret lives in the code. Tokens and keys come from environment variables or from files kept out of Git (see `.gitignore`).
- The page loads nothing from outside, and outside content only enters as text. Emails open in a frame without scripts, and images go through the panel's own server.
- Write actions require the `X-POS` header, against requests coming from other sites. Messages to people are only sent with an explicit click, with the text in view.
- Requests that change several items at once always show the list first, whether the panel or an agent is doing it.

Made in Brazilian Portuguese, for personal use.
