import http from 'node:http';
import {readFileSync, writeFileSync, renameSync, existsSync, mkdtempSync, mkdirSync, chmodSync, rmSync, createWriteStream, statSync} from 'node:fs';
import {execFile, spawn} from 'node:child_process';
import {promisify} from 'node:util';
import {gzipSync, brotliCompressSync, constants as Z} from 'node:zlib';
import {lookup} from 'node:dns/promises';
import {isIP} from 'node:net';
import {randomUUID, createHash} from 'node:crypto';
import * as auth from './auth.mjs';

const run = promisify(execFile);
const HOST = process.env.POS_HOST || '127.0.0.1';
const PORT = Number(process.env.POS_PORT || 8091);
const HOSTS = new Set([`${HOST}:${PORT}`, ...(process.env.POS_HOSTS || '').split(',').filter(Boolean)]);
const TZ = process.env.POS_TZ || 'America/Sao_Paulo', OFFSET = process.env.POS_OFFSET || '-03:00';
// Contas Google: chave → rótulo e e-mail. Ex.: POS_ACCOUNTS='{"colegio":{"label":"Trabalho","email":"voce@empresa.com"},"andre":{"label":"Pessoal","email":"voce@gmail.com"}}'
const ACCOUNTS = JSON.parse(process.env.POS_ACCOUNTS || '{"colegio":{"label":"Trabalho","email":""},"andre":{"label":"Pessoal","email":""}}');

// Sem o arquivo, o servidor sobe igual: só aquela coluna mostra o erro.
const ler = (f, fn) => { try { return fn(readFileSync(f, 'utf8')); } catch { return ''; } };
const GOOGLE_TOKEN = ler(process.env.GOOGLE_KEYS_FILE, s => JSON.parse(s)[process.env.GOOGLE_PROFILE || 'total'].token);
const TODOIST_TOKEN = ler(process.env.TODOIST_TOKEN_FILE, s => s.trim());
const ASANA_TOKEN = process.env.ASANA_ACCESS_TOKEN;
const INDEX = process.env.POS_INDEX || new URL('./index.html', import.meta.url);
const STATE = process.env.POS_STATE || new URL('./state.json', import.meta.url).pathname;
const READONLY = process.env.POS_READONLY === '1';

const day = (d = new Date(), plus = 0) => new Intl.DateTimeFormat('en-CA', {timeZone: TZ}).format(new Date(d.getTime() + plus * 864e5));
const isDay = s => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
const clamp = (n, lo, hi, dflt) => Math.min(hi, Math.max(lo, Number(n) || dflt));
const pick = (o, keys) => Object.fromEntries(keys.filter(k => o[k] !== undefined).map(k => [k, o[k]]));

async function jsonFetch(url, opts = {}) {
  const r = await fetch(url, {...opts, signal: AbortSignal.timeout(30000)});
  const text = await r.text();
  if (!r.ok) throw new Error(`${new URL(url).host} ${r.status}: ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}

// Google (via MCP local, que guarda o OAuth das duas contas)
async function google(name, args) {
  const d = await jsonFetch(process.env.POS_GOOGLE_MCP || 'http://127.0.0.1:8799/mcp', {
    method: 'POST',
    headers: {Authorization: 'Bearer ' + GOOGLE_TOKEN, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream'},
    body: JSON.stringify({jsonrpc: '2.0', id: 1, method: 'tools/call', params: {name, arguments: args}}),
  });
  if (d.error) throw new Error(d.error.message);
  const text = d.result?.content?.[0]?.text ?? '';
  if (d.result?.isError) throw new Error(text.slice(0, 300));
  try { return JSON.parse(text); } catch { return text; }
}
const account = a => { if (!ACCOUNTS[a]) throw new Error('conta inválida'); return a; };

// Asana
const asana = (path, opts = {}) => jsonFetch('https://app.asana.com/api/1.0' + path, {
  ...opts, headers: {Authorization: 'Bearer ' + ASANA_TOKEN, 'Content-Type': 'application/json'},
}).then(d => d.data);
let asanaWorkspace;
const workspace = async () => asanaWorkspace ??= (await asana('/users/me?opt_fields=workspaces')).workspaces[0].gid;
const asanaPut = (id, data) => asana(`/tasks/${id}`, {method: 'PUT', body: JSON.stringify({data})});

// Todoist
const todoist = (path, opts = {}) => jsonFetch('https://api.todoist.com/api/v1' + path, {
  ...opts, headers: {Authorization: 'Bearer ' + TODOIST_TOKEN, 'Content-Type': 'application/json'},
});
async function todoistAll(path) {
  const out = [];
  let cursor = null;
  do {
    const r = await todoist(path + (path.includes('?') ? '&' : '?') + 'limit=200' + (cursor ? '&cursor=' + cursor : ''));
    out.push(...r.results);
    cursor = r.next_cursor;
  } while (cursor);
  return out;
}

// Beeper (CLI oficial via wrapper; o token fica com o usuário beeper)
async function beeper(...args) {
  const {stdout} = await run('beeper-agent', [...args, '--json', '-q'], {cwd: '/tmp', timeout: 45000, maxBuffer: 20e6});
  const d = JSON.parse(stdout);
  if (d.success === false) throw new Error(d.error?.message || 'Beeper falhou');
  return d.data;
}
// Foto da conversa: mxc:// direto ou o arquivo que o Beeper já guardou (…/media/<servidor>/<id>)
const mxc = u => /^mxc:\/\/[\w.-]+\/[\w-]+$/.test(u || '') ? u : (m => m ? `mxc://${m[1]}/${m[2]}` : null)(String(u || '').match(/\/media\/([\w.-]+)\/([\w-]+)$/));
// Conversa individual sem foto própria: usa a foto da outra pessoa.
const fotoChat = c => mxc(c.imgURL) || (c.type === 'single' ? mxc(c.participants?.items?.find(p => !p.isSelf && p.imgURL)?.imgURL) : null);
const chatOut = c => ({id: c.id, title: c.title, network: c.network, type: c.type, unread: c.unreadCount, muted: c.isMuted, pinned: c.isPinned,
  archived: c.isArchived, last: c.lastActivity, img: fotoChat(c), preview: c.preview && {sender: c.preview.isSender ? 'Você' : c.preview.senderName, text: c.preview.text}});

// Cache em memória: responde na hora com o último dado e atualiza por trás quando ficou velho.
const TTL = {canais: 60e3, agenda: 120e3, asana: 60e3, todoist: 60e3, gmail: 60e3, beeper: 30e3, projects: 600e3, automacoes: 60e3, agentes: 60e3, habitos: 60e3};
const cache = new Map();
function cached(source, key, fn, fresh) {
  const k = source + '|' + key, hit = cache.get(k), now = Date.now();
  const load = () => {
    const p = fn().then(data => { cache.set(k, {data, at: Date.now()}); return data; })
      .finally(() => { const c = cache.get(k); if (c?.pending === p) delete c.pending; });
    cache.set(k, {...(cache.get(k) || {}), pending: p});
    return p;
  };
  if (hit?.data !== undefined && !fresh) {
    if (now - hit.at > (TTL[source] || 60e3) && !hit.pending) load().catch(e => console.error(`cache ${k}: ${e.message}`));
    return Promise.resolve(hit.data);
  }
  return hit?.pending || load();
}
const forget = source => { for (const k of cache.keys()) if (k.startsWith(source + '|')) cache.delete(k); };
const age = source => Math.max(0, ...[...cache].filter(([k]) => k.startsWith(source + '|')).map(([, v]) => v.at ? Math.round((Date.now() - v.at) / 1000) : 0));

// Agentes do OpenBot pela API local de automação (só os que aceitam scripts locais respondem).
const AUTO = (process.env.OPENBOT_DIR || process.env.HOME + '/.config/OpenBot') + '/automation';
async function openbot(path, opts = {}) {
  const headers = Object.fromEntries(readFileSync(AUTO + '/headers', 'utf8').split('\n').filter(l => l.includes(':')).map(l => [l.slice(0, l.indexOf(':')).trim(), l.slice(l.indexOf(':') + 1).trim()]));
  const r = await fetch(readFileSync(AUTO + '/url', 'utf8').trim() + path, {...opts, headers: {...headers, 'Content-Type': 'application/json'}, signal: AbortSignal.timeout(15000)});
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(r.status === 403 ? 'este agente não aceita pedidos de fora (ligue nas configurações dele)' : d.error || 'OpenBot ' + r.status);
  return d;
}
// Figuras dos agentes (as mesmas do OpenBot), geradas por avatares.mjs em avatares.json; refaz sozinho quando algo muda.
const AVF = process.env.POS_AVATARES || new URL('./avatares.json', import.meta.url).pathname;
let AV = {}, avMtime = 0, avRodando = false;
const avLer = () => { try { const m = statSync(AVF).mtimeMs; if (m !== avMtime) { AV = JSON.parse(readFileSync(AVF, 'utf8')); avMtime = m; } } catch {} return AV; };
const avVer = k => createHash('sha1').update(k).digest('hex').slice(0, 10);
function avAtualizar(lista) {
  let app = ''; try { const st = statSync((process.env.OPENBOT_ASAR || '/opt/OpenBot/app/resources/app.asar')); app = `${st.size}-${Math.round(st.mtimeMs)}`; } catch { return; }
  if (avRodando || lista.every(a => AV[a.id]?.k === `${app}|${a.seed}|${a.hue}`)) return;
  avRodando = true;
  const p = spawn(process.execPath, [new URL('./avatares.mjs', import.meta.url).pathname, AVF], {stdio: 'ignore'});
  p.on('exit', c => { avRodando = false; if (c) console.error('avatares: falhou (' + c + ')'); });
}
// Lista do OpenBot (nome, cargo, cor) lida só para leitura do banco local; "auto" = aceita pedidos de scripts locais.
async function agentes() {
  const liberados = new Set((await openbot('/v1/agents')).map(a => a.id));
  try {
    const {DatabaseSync} = await import('node:sqlite');
    const db = new DatabaseSync((process.env.OPENBOT_DIR || process.env.HOME + '/.config/OpenBot') + '/openbot.db', {readOnly: true});
    try {
      const lista = db.prepare('select agent_json from projection_agents order by sort_order desc').all().map(r => JSON.parse(r.agent_json));
      avLer(); avAtualizar(lista.map(a => ({id: a.id, seed: a.avatarSeed || a.id, hue: a.avatarHue ?? null})));
      return lista.map(a => ({id: a.id, name: a.name, title: a.title || '', hue: a.avatarHue ?? null, auto: liberados.has(a.id), av: AV[a.id] ? avVer(AV[a.id].k) : null}));
    } finally { db.close(); }
  } catch (e) {
    console.error('agentes: ' + e.message);
    return (await openbot('/v1/agents')).map(a => ({id: a.id, name: a.name, title: '', hue: null, auto: true}));
  }
}
// Canais do OpenBot (só leitura). Não há API local de canais: o pedido vai a um agente liberado, que o posta no canal.
function canais() {
  return import('node:sqlite').then(({DatabaseSync}) => {
    const db = new DatabaseSync((process.env.OPENBOT_DIR || process.env.HOME + '/.config/OpenBot') + '/openbot.db', {readOnly: true});
    try { return db.prepare('select channel_json from projection_channels').all().map(r => JSON.parse(r.channel_json)).filter(c => !c.archived && !c.deletedAt)
      .map(c => ({id: c.id, name: c.name, title: c.title || '', lead: c.leadAgentId, members: (c.members || []).length})); } finally { db.close(); }
  });
}
const DEV_ID = process.env.POS_RELAY_ID || '';
const agenteId = id => /^agent-[0-9a-f-]{36}$/.test(id || '') ? id : (() => { throw new Error('agente inválido'); })();

// Habitify (API v2; chave HABITIFY_API_KEY num arquivo, lida a cada chamada; gerar outra no app revoga a anterior)
const HABITIFY_KEY = process.env.HABITIFY_KEY_FILE || '';
function habitify(path, opts = {}) {
  let key; try { key = readFileSync(HABITIFY_KEY, 'utf8').trim(); } catch { throw new Error('Habitify sem chave de API'); }
  return jsonFetch('https://api.habitify.me/v2' + path, {...opts, headers: {'X-API-Key': key, 'Content-Type': 'application/json'}}).then(d => d?.data ?? d);
}
const habDate = d => isDay(d) ? d : day();

const read = {
  agentes,
  canais,
  async habitos(p) {
    const l = await habitify('/habits/journal?date=' + habDate(p.date));
    return (l || []).map(x => ({id: x.id, name: x.name, status: x.status, color: x.color || null, type: x.type, streak: x.currentStreak?.length || 0,
      cur: x.progress?.current ?? null, target: x.progress?.target ?? null, unit: x.progress?.unit ?? null, period: x.progress?.periodicity ?? null}));
  },
  async agenda(p) {
    const from = isDay(p.from) ? p.from : day(), days = clamp(p.days, 1, 62, 8);
    const timeMin = `${from}T00:00:00${OFFSET}`, timeMax = `${day(new Date(`${from}T12:00:00${OFFSET}`), days)}T00:00:00${OFFSET}`;
    const lists = await Promise.all(Object.keys(ACCOUNTS).map(async account => {
      const r = await google('calendar_listEvents', {account, timeMin, timeMax, singleEvents: true, orderBy: 'startTime', maxResults: 250});
      return r.events.filter(e => e.status !== 'cancelled').map(e => ({
        id: e.id, account, title: e.summary || '(sem título)', start: e.start.dateTime || e.start.date, end: e.end.dateTime || e.end.date,
        allDay: !e.start.dateTime, link: e.htmlLink, location: e.location || null,
        organizer: e.organizer?.self ? 'Você' : e.organizer?.displayName || e.organizer?.email || null, mine: !!e.organizer?.self,
        attendees: e.attendees?.length || 0,
        response: e.attendees?.find(a => a.self)?.responseStatus,
      }));
    }));
    return lists.flat().sort((a, b) => a.start.localeCompare(b.start));
  },

  async asana() {
    const ws = await workspace();
    const tasks = [];
    let offset = '';
    do {
      const r = await jsonFetch(`https://app.asana.com/api/1.0/tasks?assignee=me&workspace=${ws}&completed_since=now&limit=100&opt_fields=name,due_on,due_at,permalink_url,projects.name,num_subtasks,modified_at${offset && '&offset=' + offset}`,
        {headers: {Authorization: 'Bearer ' + ASANA_TOKEN}});
      tasks.push(...r.data);
      offset = r.next_page?.offset || '';
    } while (offset);
    return tasks.map(t => ({id: t.gid, title: t.name, due: t.due_on || (t.due_at && day(new Date(t.due_at))), dueTime: t.due_at,
      project: t.projects?.map(p => p.name).join(', '), subtasks: t.num_subtasks || 0, modified: t.modified_at, link: t.permalink_url}));
  },

  async todoist(p) {
    const filter = (p.filter || 'overdue | today | 7 days').slice(0, 200);
    const [projects, tasks] = await Promise.all([read.projects(), todoistAll('/tasks/filter?query=' + encodeURIComponent(filter))]);
    const names = Object.fromEntries(projects.map(p => [p.id, p.name]));
    return tasks.map(t => ({id: t.id, title: t.content, description: t.description || '', due: t.due?.date?.slice(0, 10),
      dueTime: t.due?.date?.length > 10 ? t.due.date : null, dueString: t.due?.string || null,
      recurring: !!t.due?.is_recurring, priority: t.priority, labels: t.labels || [], projectId: t.project_id, project: names[t.project_id],
      order: t.child_order, link: `https://app.todoist.com/app/task/${t.id}`}));
  },

  async projects() {
    return cached('projects', '', async () => (await todoistAll('/projects')).map(p => ({id: p.id, name: p.name, color: p.color, inbox: !!p.inbox_project})));
  },

  async gmail(p) {
    const q = (p.q || '').slice(0, 300), max = clamp(p.max, 1, 50, 30);
    const lists = await Promise.all(Object.keys(ACCOUNTS).map(async account => {
      const r = await google('gmail_listMessages', q ? {account, query: q, maxResults: max} : {account, labelIds: ['INBOX'], maxResults: max});
      return [account, (r.messages || []).map(m => ({id: m.id, threadId: m.threadId, from: m.from, to: m.to, subject: m.subject, snippet: m.snippet,
        date: Number(m.internalDate), unread: !!m.labelIds?.includes('UNREAD'), starred: !!m.labelIds?.includes('STARRED'),
        important: !!m.labelIds?.includes('IMPORTANT'), inbox: !!m.labelIds?.includes('INBOX')}))];
    }));
    return {accounts: ACCOUNTS, inbox: Object.fromEntries(lists)};
  },

  async beeper(p) {
    const limit = String(clamp(p.limit, 1, 100, 40));
    const chats = p.q ? await beeper('chats', 'search', String(p.q).slice(0, 100), '--limit', limit)
      : await beeper('chats', 'list', '--limit', limit, p.archived === '1' ? '--archived' : '--no-archived', '--no-low-priority');
    return chats.map(chatOut);
  },
};

const detail = {
  agente: async ({agent, id}) => {
    if (!/^[0-9a-f-]{36}$/.test(id || '')) throw new Error('id');
    const d = await openbot(`/v1/agents/${agenteId(agent)}/deliveries/${id}`);
    return {status: d.status, answer: d.answer ?? null, error: d.error ?? null};
  },
  thread: ({account: a, id}) => google('gmail_getThread', {account: account(a), threadId: id, maxBodyCharsPerMessage: 60000, includeHtml: true}),
  async chat({id, limit}) {
    const [msgs, info] = await Promise.all([beeper('messages', 'list', '--chat', id, '--limit', String(clamp(limit, 1, 200, 40))),
      beeper('chats', 'show', '--chat', id).catch(() => null)]);
    const foto = new Map((info?.participants?.items || []).map(p => [p.id, mxc(p.imgURL)]));
    const anexo = a => ({kind: a.type === 'img' || /^image\//.test(a.mimeType || '') ? (a.isSticker ? 'sticker' : 'img') : a.type === 'video' || /^video\//.test(a.mimeType || '') ? 'video'
      : a.type === 'audio' || /^audio\//.test(a.mimeType || '') ? 'audio' : 'file', name: a.fileName || '', mime: a.mimeType || '', size: a.fileSize || 0,
      w: a.size?.width, h: a.size?.height, u: [a.srcURL, a.id].find(midiaOk) || null, voice: !!a.isVoiceNote,
      tr: a.transcription?.transcription || trCache[[a.srcURL, a.id].find(midiaOk)] || null}); // srcURL vira file:// depois que o Beeper guarda a mídia; aí vale o id (mxc)
    const people = (info?.participants?.items || []).filter(p => !p.isSelf && !p.isNetworkBot && p.fullName)
      .map(p => ({id: p.id, name: p.fullName, img: mxc(p.imgURL)}));
    return {people, msgs: msgs.filter(m => m.type !== 'REACTION' && !m.isDeleted)
      .map(m => ({id: m.id, sender: m.isSender ? 'Você' : m.senderName, senderId: m.senderID, img: foto.get(m.senderID) || null, mine: m.isSender, text: m.text, type: m.type,
        time: m.timestamp, key: m.sortKey, reply: m.linkedMessageID || null, att: (m.attachments || []).map(anexo)}))
      .sort((a, b) => a.time.localeCompare(b.time))};
  },
  event: ({account: a, id}) => google('calendar_getEvent', {account: account(a), eventId: id}),
  async asana({id}) {
    const F = 'name,notes,due_on,due_at,start_on,permalink_url,created_at,modified_at,created_by.name,assignee.name,followers.name,parent.name,tags.name,'
      + 'memberships.project.name,memberships.section.name,custom_fields.name,custom_fields.display_value,dependencies.name,dependents.name,num_likes';
    const [t, subs, stories, files] = await Promise.all([
      asana(`/tasks/${id}?opt_fields=${F}`),
      asana(`/tasks/${id}/subtasks?opt_fields=name,completed,due_on`),
      asana(`/tasks/${id}/stories?opt_fields=type,text,created_by.name,created_at&limit=100`).catch(() => []),
      asana(`/attachments?parent=${id}&opt_fields=name,host,size,view_url,created_at`).catch(() => [])]);
    const nm = l => (l || []).map(x => ({id: x.gid, title: x.name}));
    const story = x => ({id: x.gid, author: x.created_by?.name || 'Asana', at: x.created_at, text: x.text});
    return {id: t.gid, title: t.name, notes: t.notes, due: t.due_on, dueTime: t.due_at, start: t.start_on,
      created: t.created_at, modified: t.modified_at, link: t.permalink_url, createdBy: t.created_by?.name, assignee: t.assignee?.name,
      followers: (t.followers || []).map(f => f.name), tags: (t.tags || []).map(x => x.name), likes: t.num_likes,
      parent: t.parent && {id: t.parent.gid, title: t.parent.name},
      projects: (t.memberships || []).filter(m => m.project).map(m => ({name: m.project.name, section: m.section?.name})),
      fields: (t.custom_fields || []).filter(f => f.display_value).map(f => ({name: f.name, value: f.display_value})),
      deps: nm(t.dependencies), blocks: nm(t.dependents),
      subtasks: subs.map(s => ({id: s.gid, title: s.name, done: s.completed, due: s.due_on})),
      comments: stories.filter(x => x.type === 'comment').map(story),
      history: stories.filter(x => x.type !== 'comment').map(story),
      files: files.map(f => ({id: f.gid, name: f.name, size: f.size, at: f.created_at, asana: f.host === 'asana', url: f.host === 'asana' ? null : f.view_url}))};
  },
  async todoist({id}) {
    const [t, comments] = await Promise.all([todoist(`/tasks/${id}`), todoist(`/comments?task_id=${id}`).then(r => r.results).catch(() => [])]);
    return {id: t.id, title: t.content, description: t.description, due: t.due, priority: t.priority, labels: t.labels, projectId: t.project_id,
      comments: comments.map(c => ({text: c.content, at: c.posted_at}))};
  },
  async search({q}) {
    // Busca única em tudo: tarefas, eventos dos próximos 60 dias, e-mails e conversas.
    q = String(q || '').trim().slice(0, 100);
    if (!q) return {};
    const low = q.toLowerCase(), has = s => (s || '').toLowerCase().includes(low);
    const safe = p => p.then(data => ({ok: true, data}), e => ({ok: false, error: e.message}));
    const [asanaR, todoistR, agendaR, gmailR, beeperR] = await Promise.all([
      safe(cached('asana', '{}', () => read.asana({})).then(l => l.filter(t => has(t.title) || has(t.project)))),
      safe(todoistAll('/tasks/filter?query=' + encodeURIComponent('search: ' + q)).then(l => l.map(t => ({id: t.id, title: t.content, due: t.due?.date?.slice(0, 10)})))),
      safe(cached('agenda', JSON.stringify({days: 60}), () => read.agenda({days: 60})).then(l => l.filter(e => has(e.title) || has(e.location)))),
      safe(read.gmail({q, max: 15})),
      safe(beeper('messages', 'search', q, '--limit', '20').then(l => l.map(m => ({id: m.id, chatId: m.chatID, sender: m.isSender ? 'Você' : m.senderName, text: m.text, time: m.timestamp}))))]);
    return {asana: asanaR, todoist: todoistR, agenda: agendaR, gmail: gmailR, beeper: beeperR};
  },
};

// Estado local do painel (notas, foco do dia, hábitos, preferências). Fica só no servidor.
const loadState = () => { try { return existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : {}; } catch { return {}; } };
function setState({key, value}) {
  if (!/^[a-z][a-z0-9_.-]{0,40}$/i.test(key || '')) throw new Error('chave inválida');
  const s = loadState();
  if (value === null) delete s[key]; else s[key] = value;
  if (JSON.stringify(value ?? null).length > 200e3 || Object.keys(s).length > 100) throw new Error('estado grande demais');
  writeFileSync(STATE + '.tmp', JSON.stringify(s), {mode: 0o600});
  renameSync(STATE + '.tmp', STATE);
  return s[key] ?? null;
}

const tomorrow = () => day(new Date(), 1);
// Adiar mantém a hora: troca só o dia. Hora local sem fuso (Todoist) troca a data; hora com fuso anda os dias inteiros.
const moveDay = (at, date) => !/[zZ]|[+-]\d\d:?\d\d$/.test(at) ? date + at.slice(10)
  : new Date(Date.parse(at) + Math.round((Date.parse(date) - Date.parse(day(new Date(at)))) / 864e5) * 864e5).toISOString();
const ev = ({title, start, end, allDay, location, description}) => {
  const out = pick({summary: title, location, description}, ['summary', 'location', 'description']);
  if (start) out.start = allDay ? start.slice(0, 10) : start;
  if (end) out.end = allDay ? end.slice(0, 10) : end;
  return out;
};
async function eachMessage(a, threadId, fn) {
  const t = await google('gmail_getThread', {account: account(a), threadId, maxBodyCharsPerMessage: 1});
  for (const m of t.messages) await fn(m.id);
  return {messages: t.messages.length};
}
const thread = (add, remove) => ({account: a, threadId}) =>
  google('gmail_modifyThread', {account: account(a), threadId, ...(add && {addLabelIds: [add]}), ...(remove && {removeLabelIds: [remove]})});
const chat = (...cmd) => ({id}) => beeper('chats', ...cmd, '--chat', id);

const actions = {
  async 'habito/status'({id, status, date}) {
    const path = {completed: 'complete', skipped: 'skipped', failed: 'failed', none: 'undo'}[status];
    if (!path || !/^[\w-]+$/.test(id || '')) throw new Error('status');
    const body = JSON.stringify({targetDate: habDate(date)});
    if (status !== 'none') await habitify(`/habits/${id}/logs/undo`, {method: 'POST', body}).catch(() => {});
    return habitify(`/habits/${id}/logs/${path}`, {method: 'POST', body});
  },
  'habito/log': ({id, value, unit, date}) => {
    if (!/^[\w-]+$/.test(id || '') || !(Number(value) > 0)) throw new Error('valor');
    return habitify(`/habits/${id}/logs`, {method: 'POST', body: JSON.stringify({unitSymbol: unit, value: Number(value), targetDate: habDate(date)})});
  },
  'agente/enviar': async ({agentId, text}) => {
    if (!String(text || '').trim()) throw new Error('mensagem vazia');
    const d = await openbot(`/v1/agents/${agenteId(agentId)}/messages`, {method: 'POST', body: JSON.stringify({text: '[Personal OS] ' + String(text).slice(0, 20000), clientMessageId: randomUUID()})});
    return {id: d.deliveries?.[0]?.id, status: d.deliveries?.[0]?.status, position: d.deliveries?.[0]?.position};
  },
  'canal/enviar': async ({channelId, text}) => {
    if (!String(text || '').trim()) throw new Error('mensagem vazia');
    const c = (await canais()).find(x => x.id === channelId);
    if (!c) throw new Error('canal não encontrado');
    const lib = await openbot('/v1/agents');
    const relay = lib.find(a => a.name === (process.env.POS_RELAY || 'Maestro')) || lib.find(a => a.id === DEV_ID);
    if (!relay) throw new Error('nenhum agente liberado para levar ao canal');
    const brief = `[Personal OS] O usuário pediu, pelo Personal OS, para levar o pedido abaixo ao canal "${c.name}" (channelId ${c.id}). `
      + 'Poste no canal com openbot.send_to_channel, com o texto dele como está, sem fazer o trabalho você mesmo. Responda só "Enviado ao canal".\n\n---\n' + String(text).slice(0, 20000);
    const d = await openbot(`/v1/agents/${relay.id}/messages`, {method: 'POST', body: JSON.stringify({text: brief, clientMessageId: randomUUID()})});
    return {id: d.deliveries?.[0]?.id, status: d.deliveries?.[0]?.status, position: d.deliveries?.[0]?.position, relay: {id: relay.id, name: relay.name}, channel: c.name};
  },
  'asana/complete': ({id}) => asanaPut(id, {completed: true}),
  'asana/reopen': ({id}) => asanaPut(id, {completed: false}),
  'asana/postpone': async ({id, date = tomorrow()}) => {
    const {due_at} = await asana(`/tasks/${id}?opt_fields=due_at`);
    return asanaPut(id, due_at ? {due_at: moveDay(due_at, date)} : {due_at: null, due_on: date});
  },
  'asana/update': ({id, title, due, notes}) => asanaPut(id, {...(title && {name: title}), ...(due !== undefined && {due_at: null, due_on: due || null}), ...(notes !== undefined && {notes})}),
  'asana/create': async ({title, due, notes}) => asana('/tasks', {method: 'POST', body: JSON.stringify({data: {
    name: title, assignee: 'me', workspace: await workspace(), ...(due && {due_on: due}), ...(notes && {notes})}})}),
  'asana/comment': ({id, text}) => asana(`/tasks/${id}/stories`, {method: 'POST', body: JSON.stringify({data: {text}})}),
  'asana/subtask': ({id, done}) => asanaPut(id, {completed: !!done}),

  'todoist/complete': ({id}) => todoist(`/tasks/${id}/close`, {method: 'POST'}),
  'todoist/reopen': ({id}) => todoist(`/tasks/${id}/reopen`, {method: 'POST'}),
  'todoist/postpone': async ({id, date = tomorrow()}) => {
    const due = (await todoist(`/tasks/${id}`)).due, at = !due?.is_recurring && due?.date?.length > 10 ? due.date : null;
    return todoist(`/tasks/${id}`, {method: 'POST', body: JSON.stringify(at ? {due_datetime: moveDay(at, date)} : {due_date: date})});
  },
  'todoist/update': ({id, title, description, priority, due, dueString, labels}) => todoist(`/tasks/${id}`, {method: 'POST', body: JSON.stringify({
    ...(title && {content: title}), ...(description !== undefined && {description}), ...(priority && {priority: clamp(priority, 1, 4, 1)}),
    ...(due && {due_date: due}), ...(dueString && {due_string: dueString}), ...(due === null && {due_string: 'no date'}), ...(labels && {labels})})}),
  'todoist/move': ({id, projectId}) => todoist(`/tasks/${id}/move`, {method: 'POST', body: JSON.stringify({project_id: projectId})}),
  'todoist/add': ({text}) => todoist('/tasks/quick', {method: 'POST', body: JSON.stringify({text})}),
  'todoist/create': ({title, description, due, dueString, priority, projectId, labels}) => todoist('/tasks', {method: 'POST', body: JSON.stringify({
    content: title, ...(description && {description}), ...(due && {due_date: due}), ...(dueString && {due_string: dueString}),
    ...(priority && {priority: clamp(priority, 1, 4, 1)}), ...(projectId && {project_id: projectId}), ...(labels && {labels})})}),
  'todoist/comment': ({id, text}) => todoist('/comments', {method: 'POST', body: JSON.stringify({task_id: id, content: text})}),

  'agenda/respond': ({account: a, id, response}) => google('calendar_respondEvent', {account: account(a), eventId: id, response}),
  'agenda/create': ({account: a, ...e}) => google('calendar_createEvent', {account: account(a), timeZone: TZ, sendUpdates: 'none', ...ev(e)}),
  'agenda/update': ({account: a, id, ...e}) => google('calendar_updateEvent', {account: account(a), eventId: id, timeZone: TZ, sendUpdates: 'none', ...ev(e)}),
  'agenda/delete': ({account: a, id}) => google('calendar_deleteEvent', {account: account(a), eventId: id, sendUpdates: 'none'}),

  'gmail/archive': thread(null, 'INBOX'),
  'gmail/unarchive': thread('INBOX', null),
  'gmail/read': thread(null, 'UNREAD'),
  'gmail/unread': thread('UNREAD', null),
  'gmail/star': thread('STARRED', null),
  'gmail/unstar': thread(null, 'STARRED'),
  'gmail/trash': ({account: a, threadId}) => eachMessage(a, threadId, messageId => google('gmail_trashMessage', {account: a, messageId})),
  'gmail/untrash': ({account: a, threadId}) => eachMessage(a, threadId, messageId => google('gmail_trashMessage', {account: a, messageId, untrash: true})),
  'gmail/reply': ({account: a, threadId, messageId, to, subject, body}) => google('gmail_sendMessage', {
    account: account(a), threadId, replyToMessageId: messageId, to: [to], subject: /^re:/i.test(subject) ? subject : 'Re: ' + subject, body}),
  'gmail/draft': ({account: a, threadId, messageId, to, subject, body}) => google('gmail_createDraft', {account: account(a), to: [].concat(to), subject, body,
    ...(threadId && {threadId}), ...(messageId && {replyToMessageId: messageId})}),
  'gmail/send': ({account: a, to, cc, subject, body}) => google('gmail_sendMessage', {account: account(a), to: [].concat(to), ...(cc && {cc: [].concat(cc)}), subject, body}),

  // Menção: o texto leva [Nome](https://matrix.to/#/<id>) (o Beeper vira menção de verdade) e o id vai em --mention
  'beeper/send': ({id, text, replyTo, mentions = []}) => {
    if (replyTo && !/^[\w.:!@$-]+$/.test(String(replyTo))) throw new Error('resposta inválida');
    if (!Array.isArray(mentions) || mentions.length > 50 || mentions.some(m => !/^@[\w.=\/+-]+:[\w.-]+$/.test(String(m)))) throw new Error('menção inválida');
    return beeper('send', 'text', '--to', id, '--message=' + text, ...(replyTo ? ['--reply-to', String(replyTo)] : []), ...mentions.flatMap(m => ['--mention=' + m]));
  },
  'beeper/read': chat('mark-read'),
  'beeper/unread': chat('mark-unread'),
  'beeper/archive': chat('archive'),
  'beeper/unarchive': chat('unarchive'),
  'beeper/pin': chat('pin'),
  'beeper/unpin': chat('unpin'),
  'beeper/mute': chat('mute'),
  'beeper/unmute': chat('unmute'),

  'state/set': setState,
};
const SOURCE = {habito: 'habitos', asana: 'asana', todoist: 'todoist', agenda: 'agenda', gmail: 'gmail', beeper: 'beeper'};

// Automações (só leitura): rotinas do OpenBot (arquivo gravado por uma rotina de coleta),
// timers do servidor e vigias. Nunca devolve instruções, payloads, URLs nem cabeçalhos.
const ROTINAS = process.env.POS_ROTINAS || new URL('./automacoes.json', import.meta.url).pathname;
const VIGIAS = process.env.POS_VIGIAS || '';
const SISTEMA = /^(apt-|logrotate|fstrim|man-db|sysstat|e2scrub|systemd-tmpfiles|update-notifier|dpkg)/;
const usec = n => Number(n) > 0 ? new Date(Number(n) / 1000).toISOString() : null;
const unixTs = s => /^@\d+$/.test(s || '') ? new Date(Number(s.slice(1)) * 1000).toISOString() : null;
async function unitProps(units) {
  if (!units.length) return {};
  const {stdout} = await run('systemctl', ['show', '--timestamp=unix', '-p', 'Id,Description,Result,ExecMainStatus,ExecMainExitTimestamp,ActiveState', ...units], {timeout: 10e3});
  return Object.fromEntries(stdout.split('\n\n').map(b => Object.fromEntries(b.split('\n').filter(Boolean).map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]))).filter(o => o.Id).map(o => [o.Id, o]));
}
async function timers() {
  const {stdout} = await run('systemctl', ['list-timers', '--all', '--output=json', '--no-pager'], {timeout: 10e3});
  const list = JSON.parse(stdout).filter(t => !SISTEMA.test(t.unit));
  const props = await unitProps(list.flatMap(t => [t.unit, t.activates]));
  return list.map(t => {
    const tm = props[t.unit] || {}, sv = props[t.activates] || {};
    return {unit: t.unit.replace(/\.timer$/, ''), servico: t.activates, oQueFaz: sv.Description || null, agenda: tm.Description || null,
      proxima: usec(t.next), ultima: usec(t.last), fim: unixTs(sv.ExecMainExitTimestamp), resultado: sv.Result || null,
      codigo: sv.ExecMainStatus != null ? Number(sv.ExecMainStatus) : null, estado: sv.ActiveState || null, timerAtivo: tm.ActiveState === 'active'};
  }).sort((a, b) => a.unit.localeCompare(b.unit));
}
async function vigias(rotinas) {
  const files = (await run('ls', [VIGIAS])).stdout.split('\n').filter(f => /^[\w-]+\.mjs$/.test(f) && f !== 'lib.mjs');
  return Promise.all(files.map(async f => {
    const src = readFileSync(`${VIGIAS}/${f}`, 'utf8'), nome = f.replace(/\.mjs$/, '');
    const konst = Object.fromEntries([...src.matchAll(/^const\s+([A-Z_]+)\s*=\s*'([^']*)'/gm)].map(m => [m[1], m[2]]));
    const call = src.match(/acordar\(\s*\w+\s*,\s*([A-Z_]+)\s*,\s*([A-Z_]+)/);
    const agenteId = call ? konst[call[1]] : null, rotinaId = call ? konst[call[2]] : null;
    const r = rotinas.find(x => x.id === rotinaId);
    const v = {nome, descricao: (src.match(/^\/\/\s*(.+)/) || [])[1]?.slice(0, 200) || null, agenteId, rotinaId,
      agente: r?.agente || null, rotina: r?.nome || null, rotinaAtiva: r ? r.ativa : null, ultimaTentativa: null, ultimaVerificacao: null, falhas7d: 0, tentativas7d: 0};
    try {
      const {stdout} = await run('sudo', ['-n', 'journalctl', '-u', `vigia@${nome}`, '-o', 'cat', '--no-pager', '--since', '-7d'], {timeout: 10e3, maxBuffer: 8e6});
      for (const l of stdout.split('\n')) {
        if (!l.startsWith('{')) continue;
        let j; try { j = JSON.parse(l); } catch { continue; }
        const quando = {data: String(j.data || ''), hora: String(j.hora || '')};
        v.ultimaVerificacao = {...quando, acao: String(j.acao || '')};
        if (j.acao === 'acionou') {
          const ok = j.status >= 200 && j.status < 300;
          v.tentativas7d++; if (!ok) v.falhas7d++;
          v.ultimaTentativa = {...quando, status: Number(j.status) || null, ok};
        }
      }
    } catch (e) { v.erroLog = 'registro indisponível'; }
    return v;
  }));
}
async function automacoes() {
  let rotinas = {ok: false, error: 'coleta ainda não feita'};
  try { rotinas = {ok: true, data: JSON.parse(readFileSync(ROTINAS, 'utf8'))}; } catch (e) { if (existsSync(ROTINAS)) rotinas = {ok: false, error: 'arquivo de rotinas ilegível'}; }
  const list = rotinas.ok ? rotinas.data.rotinas || [] : [];
  const [t, v] = await Promise.all([timers().then(data => ({ok: true, data}), e => ({ok: false, error: e.message})),
    vigias(list).then(data => ({ok: true, data}), e => ({ok: false, error: e.message}))]);
  return {rotinas, timers: t, vigias: v, at: new Date().toISOString()};
}

// Tudo de uma vez, com cada fonte isolada: uma que falha não derruba as outras.
// Painel: agenda desde a segunda-feira desta semana (5 semanas) e todas as tarefas do Todoist.
const weekStart = () => { const t = day(), dow = new Date(t + 'T12:00:00Z').getUTCDay(); return day(new Date(t + 'T12:00:00' + OFFSET), -((dow + 6) % 7)); };
const panelParams = k => k === 'agenda' ? {from: weekStart(), days: '35'} : k === 'todoist' ? {filter: 'no date | !no date'} : {};
async function all(p) {
  const fresh = p.fresh === '1';
  const parts = await Promise.all(Object.keys(read).filter(k => k !== 'projects').map(async k => {
    const t = Date.now(), params = panelParams(k);
    try { return [k, {ok: true, data: await cached(k, JSON.stringify(params), () => read[k](params), fresh), ms: Date.now() - t, age: age(k)}]; }
    catch (e) { return [k, {ok: false, error: e.message, ms: Date.now() - t}]; }
  }));
  return {...Object.fromEntries(parts), projects: await read.projects().catch(() => []), state: loadState(), at: new Date().toISOString(), today: day(), weekStart: weekStart()};
}

// Anexo do Asana pelo servidor (o link de download dele expira). Imagem e PDF abrem na aba; o resto baixa.
async function asanaFile(id) {
  if (!/^\d+$/.test(id || '')) throw new Error('id');
  const a = await asana(`/attachments/${id}?opt_fields=name,host,download_url`);
  if (a.host !== 'asana' || !a.download_url) throw new Error('anexo externo');
  const r = await fetch(a.download_url, {signal: AbortSignal.timeout(30000)});
  if (!r.ok) throw new Error('download ' + r.status);
  const type = (r.headers.get('content-type') || 'application/octet-stream').split(';')[0];
  const inline = /^(image\/(png|jpe?g|gif|webp)|application\/pdf)$/i.test(type);
  return {name: a.name, type: inline ? type : 'application/octet-stream', inline, buf: Buffer.from(await r.arrayBuffer())};
}

// Foto de conversa do Beeper (mxc://), baixada pelo beeper-agent e guardada em memória.
const avCache = new Map();
async function avatarBeeper(u) {
  if (!/^mxc:\/\/[\w.-]+\/[\w-]+$/.test(u || '')) throw new Error('url');
  if (avCache.has(u)) return avCache.get(u);
  const {stdout} = await run('beeper-agent', ['media', 'download', u, '-o', '-', '-q'], {cwd: '/tmp', timeout: 30000, maxBuffer: 8e6, encoding: 'buffer'});
  const type = stdout[0] === 0xff && stdout[1] === 0xd8 ? 'image/jpeg' : stdout.subarray(1, 4).toString() === 'PNG' ? 'image/png'
    : stdout.subarray(8, 12).toString() === 'WEBP' ? 'image/webp' : stdout.subarray(0, 3).toString() === 'GIF' ? 'image/gif' : null;
  if (!type) throw new Error('não é imagem');
  const out = {type, buf: stdout};
  avCache.set(u, out); if (avCache.size > 400) avCache.delete(avCache.keys().next().value);
  return out;
}

// Anexo enviado pelo painel: o corpo do POST vai para um arquivo temporário que o usuário beeper consegue ler
// (pasta sem listagem, nome aleatório) e é apagado depois que o Beeper termina o envio (--wait).
async function enviarArquivo({id, name, mime, caption, replyTo}, req) {
  if (!id) throw new Error('conversa');
  if (replyTo && !/^[\w.:!@$-]+$/.test(replyTo)) throw new Error('resposta inválida');
  // O Beeper mostra o nome do arquivo em disco: o nome real fica dentro de uma subpasta de nome aleatório
  // (sem acentos: o Beeper estraga nomes com UTF-8 no envio)
  const nome = String(name || 'arquivo').normalize('NFD').replace(/\p{M}/gu, '').replace(/[^\x20-\x7e]|[\/\\]/g, '_').replace(/^\.+/, '').slice(0, 120) || 'arquivo';
  const dir = mkdtempSync('/tmp/pos-up-'), sub = dir + '/' + randomUUID(), f = sub + '/' + nome;
  chmodSync(dir, 0o711); mkdirSync(sub, {mode: 0o711}); chmodSync(sub, 0o711);
  try {
    await new Promise((ok, fail) => {
      let n = 0; const w = createWriteStream(f, {mode: 0o644});
      req.on('data', c => { if ((n += c.length) > 200e6) { req.destroy(); fail(new Error('arquivo maior que 200 MB')); } });
      req.on('error', fail); w.on('error', fail); w.on('finish', ok); req.pipe(w);
    });
    chmodSync(f, 0o644);
    const {stdout} = await run('beeper-agent', ['send', 'file', '--to', id, '--file', f, '--filename=' + nome,
      ...(/^[\w.+-]+\/[\w.+-]+$/.test(mime || '') ? ['--mime', mime] : []), ...(caption ? ['--caption=' + String(caption).slice(0, 4000)] : []),
      ...(replyTo ? ['--reply-to', replyTo] : []), '--wait', '--wait-timeout', '240000', '--json', '-q'], {cwd: '/tmp', timeout: 300000, maxBuffer: 5e6});
    const d = JSON.parse(stdout);
    if (d.success === false) throw new Error(d.error?.message || 'Beeper falhou');
    return {id: d.data?.message?.id ?? null};
  } finally { rmSync(dir, {recursive: true, force: true}); }
}

// Mídia das mensagens do Beeper (fotos, vídeos, áudios, arquivos), baixada pelo beeper-agent. Só o que pode abrir na página vai inline.
const midiaOk = u => /^(local)?mxc:\/\/[\w.-]+\/[\w-]+(\?encryptedFileInfoJSON=[\w%=+/-]+)?$/.test(u || '');
const INLINE = /^(image\/(png|jpeg|gif|webp)|video\/(mp4|webm|quicktime)|audio\/(ogg|mpeg|mp4|aac|webm|x-m4a|wav)|application\/pdf)$/;
const mdCache = new Map();
let mdBusy = 0; const mdFila = [];
async function midia(u) {
  if (!midiaOk(u)) throw new Error('url');
  if (mdCache.has(u)) return mdCache.get(u);
  if (mdBusy >= 3) await new Promise(ok => mdFila.push(ok));
  mdBusy++;
  try {
    const {stdout} = await run('beeper-agent', ['media', 'download', u, '-o', '-', '-q'], {cwd: '/tmp', timeout: 120000, maxBuffer: 100e6, encoding: 'buffer'});
    if (stdout.length < 15e6) { mdCache.set(u, stdout); let t = 0; for (const [k, v] of [...mdCache].reverse()) if ((t += v.length) > 150e6) mdCache.delete(k); }
    return stdout;
  } finally { mdBusy--; mdFila.shift()?.(); }
}

// Transcrição de áudio: o Beeper já manda a de parte das mensagens de voz; o resto é transcrito aqui (comando local `transcrever`), um por vez, e guardado.
const TR = process.env.POS_TR || new URL('./transcricoes.json', import.meta.url).pathname;
const trCache = (() => { try { return JSON.parse(readFileSync(TR, 'utf8')); } catch { return {}; } })();
let trFila = Promise.resolve();
function transcrever(u) {
  if (!midiaOk(u)) return Promise.reject(new Error('url'));
  if (trCache[u]) return Promise.resolve(trCache[u]);
  const job = trFila.then(async () => {
    if (trCache[u]) return trCache[u];
    const dir = mkdtempSync('/tmp/pos-tr-');
    try {
      writeFileSync(`${dir}/audio`, await midia(u), {mode: 0o600});
      const {stdout} = await run('transcrever', [`${dir}/audio`], {timeout: 320000, maxBuffer: 2e6});
      const t = stdout.trim();
      if (!t) throw new Error('sem texto');
      trCache[u] = t;
      if (!READONLY) { writeFileSync(TR + '.tmp', JSON.stringify(trCache), {mode: 0o600}); renameSync(TR + '.tmp', TR); }
      return t;
    } finally { rmSync(dir, {recursive: true, force: true}); }
  });
  trFila = job.catch(() => {});
  return job;
}

// Imagens dos e-mails pelo próprio servidor: a página não carrega nada de fora e o remetente não vê o IP do usuário.
// Só http(s) para endereço público, só image/*, até 15 MB.
const privado = ip => /^(0|10|127|169\.254|172\.(1[6-9]|2\d|3[01])|192\.168|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])|22[4-9]|2[3-5]\d)\./.test(ip)
  || /^(::1?|f[cd]|fe[89ab]|::ffff:)/i.test(ip);
const imgCache = new Map();
async function imagem(u) {
  if (imgCache.has(u)) return imgCache.get(u);
  let url = new URL(u);
  for (let i = 0; i < 4; i++) {
    if (!/^https?:$/.test(url.protocol)) throw new Error('url');
    const host = url.hostname.replace(/^\[|\]$/g, '');
    const ips = isIP(host) ? [host] : (await lookup(host, {all: true})).map(x => x.address);
    if (!ips.length || ips.some(privado)) throw new Error('endereço bloqueado');
    const r = await fetch(url, {redirect: 'manual', signal: AbortSignal.timeout(10000), headers: {'User-Agent': 'Mozilla/5.0', Accept: 'image/*'}});
    if (r.status >= 300 && r.status < 400 && r.headers.get('location')) { url = new URL(r.headers.get('location'), url); continue; }
    const type = r.headers.get('content-type') || '';
    if (!r.ok || !/^image\/(png|jpe?g|gif|webp|avif|bmp|x-icon|vnd\.microsoft\.icon)/i.test(type)) throw new Error('não é imagem');
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > 15e6) throw new Error('grande demais');
    const out = {type, buf};
    imgCache.set(u, out);
    let total = 0; for (const [k, v] of [...imgCache].reverse()) { total += v.buf.length; if (total > 60e6) imgCache.delete(k); }
    return out;
  }
  throw new Error('redirecionamentos demais');
}

// Mantém o cache quente enquanto alguém usa o painel nos últimos 15 minutos.
let lastSeen = 0;
setInterval(() => { if (Date.now() - lastSeen < 15 * 60e3) all({}).catch(() => {}); }, 45e3).unref();

const CSP = "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; frame-ancestors 'none'";
// No cartão do chat o painel roda numa moldura isolada (origem opaca): pode ser emoldurado e responde com CORS.
const CSP_CARD = CSP.replace("; frame-ancestors 'none'", '');
// Arquivos para instalar como app (PWA): manifesto e ícones.
const PWA = {'/manifest.webmanifest': 'application/manifest+json', '/icon-192.png': 'image/png', '/icon-512.png': 'image/png', '/icon-mask-512.png': 'image/png', '/apple-touch-icon.png': 'image/png'};
function send(req, res, status, body, type = 'application/json; charset=utf-8') {
  let buf = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
  const headers = {'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': res.card ? CSP_CARD : CSP};
  const ae = req.headers['accept-encoding'] || '';
  if (buf.length > 1024 && /\bbr\b/.test(ae)) { buf = brotliCompressSync(buf, {params: {[Z.BROTLI_PARAM_QUALITY]: 5}}); headers['Content-Encoding'] = 'br'; headers.Vary = 'Accept-Encoding'; }
  else if (buf.length > 1024 && /\bgzip\b/.test(ae)) { buf = gzipSync(buf); headers['Content-Encoding'] = 'gzip'; headers.Vary = 'Accept-Encoding'; }
  res.writeHead(status, headers);
  res.end(buf);
}

// A página já sai com os dados da carga inicial (o que estiver pronto em até 1,2 s): a tela abre com tudo sem esperar outra ida ao servidor.
async function pagina() {
  const ate = p => Promise.race([p, new Promise(ok => setTimeout(ok, 1200))]).catch(() => undefined);
  const [a, ag, ca, ha] = await Promise.all([ate(all({})), ate(cached('agentes', '{}', () => read.agentes({}))), ate(cached('canais', '{}', () => read.canais({}))), ate(cached('habitos', '{}', () => read.habitos({})))]);
  lastSeen = Date.now();
  const boot = JSON.stringify({all: a, agentes: ag, canais: ca, habitos: ha}).replace(/</g, '\\u003c').replace(/\u2028|\u2029/g, c => '\\u' + c.charCodeAt(0).toString(16));
  return String(readFileSync(INDEX)).replace('<body>\n', `<body>\n<script type="application/json" id="boot">${boot}</script>\n`);
}

// Só números, para a capa do cartão: nada de títulos, nomes ou trechos.
async function resumo() {
  const d = await all({}), hoje = d.today, ok = k => d[k]?.ok ? d[k].data : null;
  const n = (k, f) => { const x = ok(k); return Array.isArray(x) ? x.filter(f).length : null; };
  const g = ok('gmail'), cx = g ? Object.values(g.inbox || {}).flat() : null;
  const tarefas = [n('asana', t => t.due && t.due <= hoje), n('todoist', t => t.due && t.due <= hoje)];
  const hab = ok('habitos');
  return {
    emails: cx ? cx.filter(m => m.unread).length : null,
    mensagens: n('beeper', c => c.unread > 0 && !c.muted && !c.archived),
    tarefas: tarefas.every(x => x === null) ? null : tarefas.reduce((s, x) => s + (x || 0), 0),
    agenda: n('agenda', e => String(e.start).slice(0, 10) === hoje),
    habitos: Array.isArray(hab) ? {feitos: hab.filter(h => h.status === 'completed').length, total: hab.length} : null,
  };
}

const readBody = req => new Promise((ok, fail) => {
  let s = '';
  req.on('data', c => { s += c; if (s.length > 1e6) req.destroy(); });
  req.on('end', () => { try { ok(s ? JSON.parse(s) : {}); } catch (e) { fail(e); } });
});

http.createServer(async (req, res) => {
  // Só aceita o próprio endereço (evita DNS rebinding) e ações com cabeçalho próprio (evita CSRF).
  if (!HOSTS.has(req.headers.host)) return send(req, res, 421, {error: 'host'});
  let url = new URL(req.url, 'http://x');
  // Cartão do chat: /c/<chave>/... vale como sessão; a chave nunca vai para o log.
  const ck = url.pathname.match(/^\/c\/([^/]*)(\/.*)?$/);
  if (ck) {
    if (!auth.cardKey(ck[1])) { console.log(`cartao: chave recusada de ${auth.clientIp(req)}`); return send(req, res, 404, {error: 'not found'}); }
    if (!ck[2]) { res.writeHead(301, {Location: url.pathname + '/' + url.search}); return res.end(); }
    res.card = true;
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (req.method === 'OPTIONS') { res.writeHead(204, {'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'content-type, x-pos', 'Access-Control-Max-Age': '600'}); return res.end(); }
    url = new URL(ck[2] + url.search, 'http://x');
  }
  const p = Object.fromEntries(url.searchParams);
  const [, api, a, b] = url.pathname.split('/');
  try {
    // Endereço público (POS_PUBLIC_HOST): exige senha + código; a Tailscale segue como antes.
    const pub = auth.isPublic(req), csrf = () => req.headers['x-pos'] !== '1' || !req.headers['content-type']?.startsWith('application/json');
    if (res.card && api === 'auth') return send(req, res, 404, {error: 'not found'});
    if (api === 'auth') {
      if (req.method === 'POST' && a === 'login' && !b && pub) {
        if (csrf()) return send(req, res, 403, {error: 'csrf'});
        const r = auth.login(req, await readBody(req));
        console.log(`login ${r.status === 200 ? 'ok' : 'recusado ' + r.status} de ${auth.clientIp(req)}`);
        if (r.cookie) res.setHeader('Set-Cookie', r.cookie);
        return send(req, res, r.status, r.body);
      }
      if (req.method === 'POST' && a === 'logout' && !b && pub) {
        if (csrf()) return send(req, res, 403, {error: 'csrf'});
        res.setHeader('Set-Cookie', auth.logout(req));
        return send(req, res, 200, {ok: true});
      }
      if (!pub && !READONLY && a === 'setup' && !b && req.method === 'GET') return send(req, res, 200, auth.setupPage(await auth.setupInfo()), 'text/html; charset=utf-8');
      if (!pub && !READONLY && req.method === 'POST' && (a === 'setup' || a === 'logoutall') && !b) {
        if (csrf()) return send(req, res, 403, {error: 'csrf'});
        if (a === 'logoutall') { auth.logoutAll(); console.log('sessoes publicas encerradas'); return send(req, res, 200, {ok: true}); }
        const r = auth.setup(await readBody(req));
        console.log(`setup ${r.status === 200 ? 'ok' : 'recusado'}`);
        return send(req, res, r.status, r.body);
      }
      return send(req, res, 404, {error: 'not found'});
    }
    if (pub && !res.card) {
      const s = auth.session(req);
      if (!s) {
        if (req.method === 'GET' && url.pathname === '/') return send(req, res, 200, auth.loginPage(), 'text/html; charset=utf-8');
        if (!(req.method === 'GET' && PWA[url.pathname])) return send(req, res, 401, {error: 'Sessão expirada. Recarregue a página e entre de novo.'});
      } else if (s.cookie) res.setHeader('Set-Cookie', s.cookie);
    }
    if (req.method === 'GET' && url.pathname === '/') return send(req, res, 200, await pagina(), 'text/html; charset=utf-8');
    if (req.method === 'GET' && PWA[url.pathname]) return send(req, res, 200, readFileSync(new URL('./pwa' + url.pathname, import.meta.url)), PWA[url.pathname]);
    if (api === 'api') lastSeen = Date.now();
    if (req.method === 'GET' && api === 'api' && a === 'resumo' && !b) return send(req, res, 200, await resumo());
    if (req.method === 'GET' && api === 'api' && a === 'all' && !b) return send(req, res, 200, await all(p));
    if (req.method === 'GET' && api === 'api' && a === 'state' && !b) return send(req, res, 200, loadState());
    if (req.method === 'GET' && api === 'api' && a === 'automacoes' && !b) return send(req, res, 200, await cached('automacoes', '', automacoes, p.fresh === '1'));
    if (req.method === 'GET' && api === 'api' && read[a] && !b) {
      const {fresh, ...params} = p;
      return send(req, res, 200, await cached(a, JSON.stringify(params), () => read[a](params), fresh === '1'));
    }
    if (req.method === 'GET' && api === 'api' && a === 'asanafile' && !b) {
      const f = await asanaFile(p.id);
      res.writeHead(200, {'Content-Type': f.type, 'Content-Disposition': `${f.inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.name)}`,
        'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff', ...(f.type !== 'application/pdf' && {'Content-Security-Policy': "default-src 'none'; sandbox"})});
      return res.end(f.buf);
    }
    if (req.method === 'GET' && api === 'api' && a === 'agavatar' && !b) {
      const f = avLer()[p.id];
      if (!f) { res.writeHead(404, {'Cache-Control': 'private, max-age=600'}); return res.end(); }
      res.writeHead(200, {'Content-Type': 'image/svg+xml', 'Cache-Control': 'private, max-age=2592000, immutable', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'"});
      return res.end(f.svg);
    }
    if (req.method === 'GET' && api === 'api' && a === 'avatar' && !b) {
      try { const {type, buf} = await avatarBeeper(p.u); res.writeHead(200, {'Content-Type': type, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'"}); return res.end(buf); }
      catch { res.writeHead(404, {'Cache-Control': 'private, max-age=3600'}); return res.end(); }
    }
    if (req.method === 'GET' && api === 'api' && a === 'media' && !b) {
      const buf = await midia(p.u), mime = String(p.mime || '').toLowerCase().split(';')[0], inline = INLINE.test(mime);
      const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
      const head = {'Content-Type': inline ? mime : 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff',
        'Content-Disposition': `${inline && !p.dl ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(String(p.name || 'arquivo').slice(0, 120))}`,
        ...(mime !== 'application/pdf' && {'Content-Security-Policy': "default-src 'none'; media-src 'self'; img-src 'self'; sandbox"})};
      if (range && inline) {
        const s = range[1] ? Number(range[1]) : Math.max(0, buf.length - Number(range[2])), e = range[1] && range[2] ? Math.min(Number(range[2]), buf.length - 1) : buf.length - 1;
        if (s > e || s >= buf.length) { res.writeHead(416, {'Content-Range': `bytes */${buf.length}`}); return res.end(); }
        res.writeHead(206, {...head, 'Content-Range': `bytes ${s}-${e}/${buf.length}`, 'Content-Length': e - s + 1});
        return res.end(buf.subarray(s, e + 1));
      }
      res.writeHead(200, {...head, 'Content-Length': buf.length});
      return res.end(buf);
    }
    if (req.method === 'GET' && api === 'api' && a === 'img' && !b) {
      try { const {type, buf} = await imagem(p.u || ''); res.writeHead(200, {'Content-Type': type, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'"}); return res.end(buf); }
      catch { res.writeHead(404, {'Cache-Control': 'private, max-age=3600'}); return res.end(); }
    }
    if (req.method === 'GET' && api === 'api' && a === 'detail' && Object.hasOwn(detail, b)) return send(req, res, 200, await detail[b](p));
    if (req.method === 'POST' && api === 'api' && a === 'beeper' && b === 'file') {
      if (READONLY) return send(req, res, 403, {error: 'Prévia só de leitura: ações desligadas.'});
      if (req.headers['x-pos'] !== '1' || req.headers['content-type'] !== 'application/octet-stream') return send(req, res, 403, {error: 'csrf'});
      const out = await enviarArquivo(p, req);
      forget('beeper'); console.log('acao beeper/file ok');
      return send(req, res, 200, {ok: true, result: out});
    }
    if (req.method === 'POST' && api === 'api' && a === 'transcribe' && !b) {
      if (csrf()) return send(req, res, 403, {error: 'csrf'});
      const {u} = await readBody(req);
      const t = await transcrever(u);
      console.log('transcricao ok');
      return send(req, res, 200, {ok: true, result: t});
    }
    if (req.method === 'POST' && api === 'api' && Object.hasOwn(actions, `${a}/${b}`)) {
      if (READONLY && a !== 'state') return send(req, res, 403, {error: 'Prévia só de leitura: ações desligadas.'});
      if (req.headers['x-pos'] !== '1' || !req.headers['content-type']?.startsWith('application/json')) return send(req, res, 403, {error: 'csrf'});
      const out = await actions[`${a}/${b}`](await readBody(req));
      if (SOURCE[a]) forget(SOURCE[a]);
      if (a === 'todoist') forget('projects');
      console.log(`acao ${a}/${b} ok`);
      return send(req, res, 200, {ok: true, result: out ?? null});
    }
    send(req, res, 404, {error: 'not found'});
  } catch (e) {
    console.error(`${req.method} ${url.pathname}: ${e.message}`);
    send(req, res, 502, {error: e.message});
  }
}).listen(PORT, HOST, () => console.log(`personal-os em http://${HOST}:${PORT}`));
