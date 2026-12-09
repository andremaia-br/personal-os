import http from 'node:http';
import {readFileSync, writeFileSync, renameSync, existsSync, mkdtempSync, mkdirSync, chmodSync, rmSync, createWriteStream, statSync, readdirSync} from 'node:fs';
import {execFile, spawn} from 'node:child_process';
import {promisify} from 'node:util';
import {gzipSync, brotliCompressSync, constants as Z} from 'node:zlib';
import {lookup} from 'node:dns/promises';
import {isIP} from 'node:net';
import {randomUUID, createHash} from 'node:crypto';
import * as auth from './auth.mjs';
import {abrir as abrirBanco} from './banco.mjs';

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
// Mini banco (pos.db, só o serviço lê). Na prévia só de leitura fica em memória.
const BANCO = abrirBanco(READONLY ? ':memory:' : process.env.POS_DB || new URL('./pos.db', import.meta.url).pathname);
// Estado que antes ficava em state.json: entra no banco uma vez; o arquivo fica como cópia (.migrado-AAAAMMDD).
if (BANCO.estadoVazio() && existsSync(STATE)) {
  try {
    for (const [k, v] of Object.entries(JSON.parse(readFileSync(STATE, 'utf8')))) BANCO.estadoSet(k, v);
    if (!READONLY) renameSync(STATE, `${STATE}.migrado-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}`);
  } catch (e) { console.error('estado: ' + e.message); }
}
const noBanco = (o, fn) => { try { return fn(); } catch (e) { console.error(`banco ${o}: ${e.message}`); } };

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
// Lista longa do Asana: segue as páginas (até 2.000 itens).
async function asanaTudo(path) {
  const out = [];
  let offset = '';
  for (let i = 0; i < 20; i++) {
    const r = await jsonFetch('https://app.asana.com/api/1.0' + path + (path.includes('?') ? '&' : '?') + 'limit=100' + (offset && '&offset=' + offset),
      {headers: {Authorization: 'Bearer ' + ASANA_TOKEN}});
    out.push(...r.data);
    if (!(offset = r.next_page?.offset || '')) break;
  }
  return out;
}
const asanaPut = (id, data) => asana(`/tasks/${id}`, {method: 'PUT', body: JSON.stringify({data})});

// Todoist
const todoist = (path, opts = {}) => jsonFetch('https://api.todoist.com/api/v1' + path, {
  ...opts, headers: {Authorization: 'Bearer ' + TODOIST_TOKEN, 'Content-Type': 'application/json'},
});
// Nova data de uma tarefa do Todoist: só o dia muda. A hora fica; a recorrente continua repetindo a partir da nova data.
async function todoistDue(id, date) {
  if (!/^\d{4}-\d\d-\d\d$/.test(date)) throw new Error('data');
  const due = (await todoist(`/tasks/${id}`)).due;
  if (due?.is_recurring) return {due_string: `${due.string} ${due.lang === 'pt' ? 'a partir de' : 'starting'} ${date}`, due_lang: due.lang || 'en'};
  return due?.date?.length > 10 ? {due_datetime: moveDay(due.date, date)} : {due_date: date};
}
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
// Dois processos "beeper rpc" ficam abertos: cada chamada responde em ~0,3 s em vez de ~0,7 s (sem partida do programa).
// Cada processo atende um pedido por vez. Ordem: abrir conversa e enviar, depois listas, depois fotos e mídias
// (estas usam no máximo 2 dos 3 processos, para abrir conversa nunca esperar por elas). Se o rpc falhar,
// leituras voltam ao modo antigo (um programa por chamada); envios não, para nunca mandar duas vezes.
const RPC = [], FILA = [];
let rpcN = 0;
function rpcNovo() {
  const p = spawn('beeper-agent', ['rpc'], {cwd: '/tmp', stdio: ['pipe', 'pipe', 'ignore']});
  const w = {p, job: null, buf: ''};
  p.stdout.setEncoding('utf8');
  p.stdout.on('data', b => {
    w.buf += b;
    for (let i; (i = w.buf.indexOf('\n')) >= 0;) {
      const line = w.buf.slice(0, i); w.buf = w.buf.slice(i + 1);
      let r; try { r = JSON.parse(line); } catch { continue; }
      const job = w.job; if (!job || r.id !== job.n) continue;
      w.job = null; clearTimeout(job.t); job.ok(r); rpcProximo();
    }
  });
  const morre = () => { const i = RPC.indexOf(w); if (i >= 0) RPC.splice(i, 1); const job = w.job; w.job = null;
    if (job) { clearTimeout(job.t); job.fail(Object.assign(new Error('Beeper não respondeu'), {rpc: true})); } rpcProximo(); };
  p.on('exit', morre); p.on('error', morre); p.stdin.on('error', () => {});
  RPC.push(w); return w;
}
function rpcProximo() {
  while (FILA.length) {
    const midias = RPC.filter(x => x.job?.prio === 2).length;
    const i = FILA.findIndex(j => j.prio < 2 || midias < 2);
    if (i < 0) return;
    const w = RPC.find(x => !x.job) || (RPC.length < 3 ? rpcNovo() : null);
    if (!w) return;
    const [job] = FILA.splice(i, 1); job.n = ++rpcN; w.job = job;
    job.t = setTimeout(() => w.p.kill(), 45000);
    w.p.stdin.write(JSON.stringify({id: job.n, args: job.args}) + '\n');
  }
}
const rpc = (args, prio) => new Promise((ok, fail) => { const i = FILA.findIndex(j => j.prio > prio);
  FILA.splice(i < 0 ? FILA.length : i, 0, {args, prio, ok, fail}); rpcProximo(); });
const LEITURA = a => /^(chats|messages)$/.test(a[0]) && /^(list|search|show)$/.test(a[1]);
// Mídia do Beeper (foto, vídeo, áudio, arquivo) pelo rpc: o usuário beeper grava numa pasta nossa (só escrita para ele), lemos e apagamos.
async function midiaBeeper(u, maxBuffer) {
  const dir = mkdtempSync('/tmp/pos-md-');
  try {
    chmodSync(dir, 0o733);
    let r; try { r = await rpc(['media', 'download', u, '-o', dir, '--json', '-q'], 2); }
    catch (e) { if (!e.rpc) throw e; return (await run('beeper-agent', ['media', 'download', u, '-o', '-', '-q'], {cwd: '/tmp', timeout: 120000, maxBuffer, encoding: 'buffer'})).stdout; }
    const nome = readdirSync(dir)[0];
    if (!nome) { let m = ''; try { m = JSON.parse(r.stdout).error?.message; } catch {} throw new Error(m || 'mídia indisponível'); }
    const buf = readFileSync(dir + '/' + nome);
    if (buf.length > maxBuffer) throw new Error('grande demais');
    return buf;
  } finally { rmSync(dir, {recursive: true, force: true}); }
}
async function beeper(...args) {
  const a = [...args, '--json', '-q'];
  let out;
  try { const r = await rpc(a, args[0] === 'chats' && /^(list|search)$/.test(args[1]) ? 1 : 0); out = r.stdout || r.stderr; }
  catch (e) { if (!e.rpc || !LEITURA(args)) throw e; out = (await run('beeper-agent', a, {cwd: '/tmp', timeout: 45000, maxBuffer: 20e6}).catch(x => x)).stdout; }
  let d; try { d = JSON.parse(out); } catch { throw new Error('Beeper não respondeu'); }
  if (d.success === false) throw new Error(d.error?.message || 'Beeper falhou');
  return d.data;
}
// Foto da conversa: mxc:// direto ou o arquivo que o Beeper já guardou (…/media/<servidor>/<id>)
const mxc = u => /^mxc:\/\/[\w.-]+\/[\w-]+$/.test(u || '') ? u : (m => m ? `mxc://${m[1]}/${m[2]}` : null)(String(u || '').match(/\/media\/([\w.-]+)\/([\w-]+)$/));
// Conversa individual sem foto própria: usa a foto da outra pessoa.
const fotoChat = c => mxc(c.imgURL) || (c.type === 'single' ? mxc(c.participants?.items?.find(p => !p.isSelf && p.imgURL)?.imgURL) : null);
// Lembrete do Beeper ("Lembrar"): só a hora; vem vazio quando não há lembrete.
const lembrete = r => { const v = r?.remindAtMs ?? r?.remindAt ?? r?.when; if (v == null || v === '') return null;
  const t = new Date(typeof v === 'string' && /^\d+$/.test(v) ? +v : v); return isNaN(t) ? null : t.toISOString(); };
const chatOut = c => ({id: c.id, title: c.title, network: c.network, type: c.type, unread: c.unreadCount, muted: c.isMuted, pinned: c.isPinned,
  archived: c.isArchived, last: c.lastActivity, img: fotoChat(c), remind: lembrete(c.reminder), preview: c.preview && {sender: c.preview.isSender ? 'Você' : c.preview.senderName, text: c.preview.text}});

// Cache em memória: responde na hora com o último dado e atualiza por trás quando ficou velho.
const TTL = {canais: 60e3, agenda: 120e3, asana: 60e3, todoist: 60e3, gmail: 60e3, beeper: 30e3, beeperinfo: 600e3, projects: 600e3, automacoes: 60e3, agentes: 60e3, habitos: 60e3};
const cache = new Map();
function cached(source, key, fn, fresh) {
  const k = source + '|' + key, hit = cache.get(k), now = Date.now();
  const load = () => {
    const p = fn().then(data => { cache.set(k, {data, at: Date.now()}); if (key.startsWith('{')) guardar(source, k, data); return data; })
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
// Cada lista nova vai para a busca local e vira a "última foto" da coluna (abre na hora depois de reiniciar).
const FOTO = new Set(['asana', 'todoist', 'agenda', 'gmail', 'beeper', 'habitos', 'agentes', 'canais']);
const guardar = (source, k, data) => noBanco(source, () => { BANCO.indexar(source, data); if (FOTO.has(source)) BANCO.foto(k, data); });
for (const f of noBanco('fotos', BANCO.fotos) || []) if (!cache.has(f.k)) cache.set(f.k, {data: f.data, at: f.at});
noBanco('limpar', BANCO.limpar);
setInterval(() => noBanco('limpar', BANCO.limpar), 6 * 3600e3).unref();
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

// Habitify (API v2; chave HABITIFY_API_KEY guardada no cofre do DEV, lida a cada chamada; gerar outra no app revoga a anterior)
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
        important: !!m.labelIds?.includes('IMPORTANT'), inbox: !!m.labelIds?.includes('INBOX'),
        auto: (m.labelIds || []).some(l => /^CATEGORY_(PROMOTIONS|SOCIAL|UPDATES|FORUMS)$/.test(l))}))];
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

// Busca no Asana: as suas tarefas abertas (filtro local) + tudo o que você enxerga no espaço de trabalho
// (colaborador, projetos, concluídas), pelo typeahead do Asana, que funciona em qualquer plano.
async function buscaAsana(q, has) {
  const [minhas, todas] = await Promise.all([
    cached('asana', '{}', () => read.asana({})).then(l => l.filter(t => has(t.title) || has(t.project))),
    asana(`/workspaces/${await workspace()}/typeahead?resource_type=task&count=30&query=${encodeURIComponent(q)}&opt_fields=name,completed,due_on,due_at,permalink_url,projects.name,assignee.name`).catch(() => [])]);
  const ja = new Set(minhas.map(t => t.id));
  const outras = todas.filter(t => t.gid && !ja.has(t.gid)).map(t => ({id: t.gid, title: t.name, due: t.due_on || (t.due_at && day(new Date(t.due_at))),
    project: t.projects?.map(p => p.name).join(', '), link: t.permalink_url, done: !!t.completed, who: t.assignee?.name || null}));
  noBanco('asana', () => BANCO.indexar('asana', outras));
  return [...minhas, ...outras].sort((a, b) => !!a.done - !!b.done);
}

// Comentário do Asana com menção: o texto puro traz o link do perfil; o html_text diz de quem é. Vira "@Nome".
const ENT = {amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'"};
function comMencao(x) {
  let t = String(x.text || '');
  for (const [, attrs, inner] of String(x.html_text || '').matchAll(/<a\b([^>]*?)\/?>(?:([^<]*)<\/a>)?/g)) {
    if (!/data-asana-type="user"/.test(attrs)) continue;
    const gid = (attrs.match(/data-asana-gid="(\d+)"/) || [])[1], href = (attrs.match(/href="([^"]+)"/) || [])[1]?.replace(/&amp;/g, '&');
    const nome = (inner || '').replace(/&(amp|lt|gt|quot|#39|apos);/g, (_, e) => ENT[e]).trim();
    if (!nome) continue;
    const at = nome.startsWith('@') ? nome : '@' + nome;
    if (href && t.includes(href)) t = t.split(href).join(at);
    else if (gid) t = t.replace(new RegExp(`https://app\\.asana\\.com/\\S*\\b${gid}\\b\\S*`, 'g'), at);
  }
  return t;
}

// Quem está marcado num html do Asana: [{id, name}] (sem repetir).
const mencoesDe = html => [...new Map([...String(html || '').matchAll(/<a\b([^>]*?)>([^<]*)<\/a>/g)]
  .filter(([, a]) => /data-asana-type="user"/.test(a) && /data-asana-gid="\d+"/.test(a))
  .map(([, a, n]) => [a.match(/data-asana-gid="(\d+)"/)[1], n.replace(/&(amp|lt|gt|quot|#39|apos);/g, (_, e) => ENT[e]).replace(/^@/, '').trim()])
  .filter(([, n]) => n)).entries()].map(([id, name]) => ({id, name}));
// Texto com "@Nome" → html do Asana com menção de verdade. Devolve null se nenhuma menção está no texto.
function comMencoesHtml(text, mentions) {
  if (!Array.isArray(mentions) || mentions.length > 50 || mentions.some(m => !/^\d+$/.test(String(m?.id || '')) || !String(m?.name || '').trim())) throw new Error('menção inválida');
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  let html = esc(text), n = 0;
  for (const m of [...mentions].sort((a, b) => b.name.length - a.name.length)) {
    const tok = esc('@' + m.name.trim());
    if (!html.includes(tok)) continue;
    html = html.split(tok).join(`<a data-asana-gid="${m.id}"/>`); n++;
  }
  return n ? `<body>${html}</body>` : null;
}
// Envia um arquivo como anexo de uma tarefa do Asana.
async function asanaUpload(id, buf, name, mime) {
  if (!/^\d+$/.test(String(id || ''))) throw new Error('tarefa inválida');
  if (buf.length > 100e6) throw new Error('arquivo maior que 100 MB');
  const nome = String(name || 'arquivo').replace(/[\/\\\r\n"]/g, '_').slice(0, 120) || 'arquivo';
  const fd = new FormData();
  fd.append('parent', String(id));
  fd.append('file', new Blob([buf], {type: /^[\w.+-]+\/[\w.+-]+$/.test(mime || '') ? mime : 'application/octet-stream'}), nome);
  const r = await fetch('https://app.asana.com/api/1.0/attachments', {method: 'POST', headers: {Authorization: 'Bearer ' + ASANA_TOKEN}, body: fd, signal: AbortSignal.timeout(180000)});
  const t = await r.text();
  if (!r.ok) throw new Error(`Asana ${r.status}: ${t.slice(0, 200)}`);
  return {id: JSON.parse(t).data?.gid ?? null, name: nome};
}

const detail = {
  agente: async ({agent, id}) => {
    if (!/^[0-9a-f-]{36}$/.test(id || '')) throw new Error('id');
    const d = await openbot(`/v1/agents/${agenteId(agent)}/deliveries/${id}`);
    if (d.answer) noBanco('agente', () => BANCO.detalhe('agente:' + id, d.answer));
    return {status: d.status, answer: d.answer ?? null, error: d.error ?? null};
  },
  thread: ({account: a, id}) => google('gmail_getThread', {account: account(a), threadId: id, maxBodyCharsPerMessage: 60000, includeHtml: true}),
  async chat({id, limit}) {
    const [msgs, info] = await Promise.all([beeper('messages', 'list', '--chat', id, '--limit', String(clamp(limit, 1, 200, 40))),
      cached('beeperinfo', 'show|' + id, () => beeper('chats', 'show', '--chat', id)).catch(() => null)]);
    // Conversa mesclada: a linha do tempo já vem junta; cada mensagem diz de qual conversa de dentro veio (rede).
    const merge = (await subConversas(info)).map(s => ({id: s.id, network: s.network, last: s.lastActivity || null}));
    const foto = new Map((info?.participants?.items || []).map(p => [p.id, mxc(p.imgURL)]));
    const anexo = a => ({kind: a.type === 'img' || /^image\//.test(a.mimeType || '') ? (a.isSticker ? 'sticker' : 'img') : a.type === 'video' || /^video\//.test(a.mimeType || '') ? 'video'
      : a.type === 'audio' || /^audio\//.test(a.mimeType || '') ? 'audio' : 'file', name: a.fileName || '', mime: a.mimeType || '', size: a.fileSize || 0,
      w: a.size?.width, h: a.size?.height, u: [a.srcURL, a.id].find(midiaOk) || null, voice: !!a.isVoiceNote,
      tr: a.transcription?.transcription || trCache[[a.srcURL, a.id].find(midiaOk)] || null}); // srcURL vira file:// depois que o Beeper guarda a mídia; aí vale o id (mxc)
    const people = (info?.participants?.items || []).filter(p => !p.isSelf && !p.isNetworkBot && p.fullName)
      .map(p => ({id: p.id, name: p.fullName, img: mxc(p.imgURL)}));
    // Reações agrupadas por emoji: quem reagiu e se uma delas é sua. Emoji personalizado (imagem) fica de fora.
    const eu = new Set((info?.participants?.items || []).filter(p => p.isSelf).map(p => p.id));
    const nome = new Map((info?.participants?.items || []).map(p => [p.id, p.isSelf ? 'Você' : p.fullName || '']));
    const reacoes = (l = []) => [...l.filter(r => r.emoji !== false && REACAO.test(r.reactionKey || ''))
      .reduce((g, r) => { const x = g.get(r.reactionKey) || {k: r.reactionKey, who: [], mine: false}; if (eu.has(r.participantID)) x.mine = true;
        x.who.push(eu.has(r.participantID) ? 'Você' : nome.get(r.participantID) || ''); return g.set(r.reactionKey, x); }, new Map()).values()];
    noBanco('chat', () => BANCO.detalhe('beeper:' + id, msgs.filter(m => m.text && m.type !== 'REACTION').slice(-40).map(m => String(m.text).slice(0, 200)).join(' · '),
      people.map(p => p.name).join(', ')));
    return {people, merge, msgs: msgs.filter(m => m.type !== 'REACTION' && !m.isDeleted)
      .map(m => ({id: m.id, ...(merge.length && {via: m.chatID}), sender: m.isSender ? 'Você' : m.senderName, senderId: m.senderID, img: foto.get(m.senderID) || null, mine: m.isSender, text: m.text, type: m.type,
        time: m.timestamp, key: m.sortKey, reply: m.linkedMessageID || null, att: (m.attachments || []).map(anexo), reacts: reacoes(m.reactions)}))
      .sort((a, b) => a.time.localeCompare(b.time))};
  },
  event: ({account: a, id}) => google('calendar_getEvent', {account: account(a), eventId: id}),
  async asana({id}) {
    if (!/^\d+$/.test(String(id || ''))) throw new Error('tarefa inválida');
    const F ='name,completed,notes,html_notes,due_on,due_at,start_on,permalink_url,created_at,modified_at,created_by.name,assignee.name,assignee.photo.image_60x60,followers.name,followers.photo.image_60x60,parent.name,tags.name,'
      + 'memberships.project.name,memberships.project.color,memberships.section.name,custom_fields.name,custom_fields.display_value,dependencies.name,dependents.name,num_likes';
    const [t, subs, stories, files] = await Promise.all([
      asana(`/tasks/${id}?opt_fields=${F}`),
      asana(`/tasks/${id}/subtasks?opt_fields=name,completed,due_on`),
      asanaTudo(`/tasks/${id}/stories?opt_fields=type,text,html_text,created_by.name,created_by.photo.image_60x60,created_at`).catch(() => []),
      asana(`/attachments?parent=${id}&opt_fields=name,host,size,view_url,created_at`).catch(() => [])]);
    const nm = l => (l || []).map(x => ({id: x.gid, title: x.name}));
    const story = x => ({id: x.gid, author: x.created_by?.name || 'Asana', at: x.created_at, text: comMencao(x), mentions: mencoesDe(x.html_text).map(m => m.name)});
    const people = [t.assignee, ...(t.followers || [])].filter(u => u?.gid && u.name).filter((u, i, l) => l.findIndex(v => v.gid === u.gid) === i).map(u => ({id: u.gid, name: u.name}));
    // Notas: menções aparecem como "@Nome" (e não como link do perfil); a lista volta para salvar sem perder a marcação.
    const projs = (t.memberships || []).filter(m => m.project).map(m => m.project.name).join(', ');
    noBanco('asana', () => {
      if (!BANCO.item('asana:' + t.gid)) BANCO.indexar('asana', [{id: t.gid, title: t.name, project: projs, due: t.due_on, link: t.permalink_url, done: !!t.completed}]);
      else BANCO.feito('asana:' + t.gid, t.completed);
      BANCO.detalhe('asana:' + t.gid, [comMencao({text: t.notes, html_text: t.html_notes}).slice(0, 1500), ...subs.map(s => s.name),
        ...stories.filter(x => x.type === 'comment').slice(-15).map(x => comMencao(x).slice(0, 300))].join(' · '), people.map(u => u.name).join(', '));
    });
    return {id: t.gid, title: t.name, done: !!t.completed, notes: comMencao({text: t.notes, html_text: t.html_notes}), notesMentions: mencoesDe(t.html_notes), due: t.due_on, dueTime: t.due_at, start: t.start_on,
      created: t.created_at, modified: t.modified_at, link: t.permalink_url, createdBy: t.created_by?.name, assignee: t.assignee?.name, assigneeId: t.assignee?.gid || null,
      followers: (t.followers || []).map(f => f.name), people, tags: (t.tags || []).map(x => x.name), likes: t.num_likes,
      parent: t.parent && {id: t.parent.gid, title: t.parent.name},
      projects: (t.memberships || []).filter(m => m.project).map(m => ({id: m.project.gid, name: m.project.name, color: m.project.color || null, section: m.section?.name, sectionId: m.section?.gid || null})),
      fields: (t.custom_fields || []).filter(f => f.display_value).map(f => ({name: f.name, value: f.display_value})),
      deps: nm(t.dependencies), blocks: nm(t.dependents),
      subtasks: subs.map(s => ({id: s.gid, title: s.name, done: s.completed, due: s.due_on})),
      comments: stories.filter(x => x.type === 'comment').map(story),
      history: stories.filter(x => x.type !== 'comment').map(story),
      // Fotos do perfil do Asana (nome → endereço); a página carrega pelo /api/img do servidor.
      fotos: Object.fromEntries([t.assignee, ...(t.followers || []), ...stories.map(x => x.created_by)]
        .filter(u => u?.name && /^https:\/\//.test(u.photo?.image_60x60 || '')).map(u => [u.name, u.photo.image_60x60])),
      files: files.map(f => ({id: f.gid, name: f.name, size: f.size, at: f.created_at, asana: f.host === 'asana', url: f.host === 'asana' ? null : f.view_url}))};
  },
  // Tarefas do Asana por nome (as suas e as que você enxerga), para escolher onde anexar.
  asanabusca({q}) {
    q = String(q || '').trim().slice(0, 100);
    if (!q) return [];
    const low = q.toLowerCase();
    return buscaAsana(q, s => (s || '').toLowerCase().includes(low));
  },
  // Seções de um projeto, para mover a tarefa.
  asanasecoes({project}) {
    if (!/^\d+$/.test(String(project || ''))) throw new Error('projeto inválido');
    return cached('asana', 'secoes|' + project, async () => (await asana(`/projects/${project}/sections?opt_fields=name`)).map(x => ({id: x.gid, name: x.name})));
  },
  // Pessoas do Asana para marcar num comentário: só id e nome (sem e-mail nem foto).
  asanapessoas({q}) {
    q = String(q || '').trim().slice(0, 50);
    return cached('asana', 'pessoas|' + q.toLowerCase(), async () => (await asana(`/workspaces/${await workspace()}/typeahead?resource_type=user&count=8&opt_fields=name&query=${encodeURIComponent(q)}`))
      .filter(u => u.gid && u.name).map(u => ({id: u.gid, name: u.name})));
  },
  async todoist({id}) {
    const [t, comments] = await Promise.all([todoist(`/tasks/${id}`), todoist(`/comments?task_id=${id}`).then(r => r.results).catch(() => [])]);
    noBanco('todoist', () => BANCO.detalhe('todoist:' + t.id, [String(t.description || '').slice(0, 1500), ...comments.slice(-15).map(c => String(c.content || '').slice(0, 300))].join(' · ')));
    return {id: t.id, title: t.content, description: t.description, due: t.due, priority: t.priority, labels: t.labels, projectId: t.project_id,
      comments: comments.map(c => ({text: c.content, at: c.posted_at, file: c.file_attachment?.file_url ? {name: c.file_attachment.file_name, type: c.file_attachment.file_type, url: c.file_attachment.file_url} : null}))};
  },
  async search({q}) {
    // Busca única em tudo: tarefas, eventos dos próximos 60 dias, e-mails e conversas.
    q = String(q || '').trim().slice(0, 100);
    if (!q) return {};
    const low = q.toLowerCase(), has = s => (s || '').toLowerCase().includes(low);
    const safe = p => p.then(data => ({ok: true, data}), e => ({ok: false, error: e.message}));
    const [asanaR, todoistR, agendaR, gmailR, beeperR] = await Promise.all([
      safe(buscaAsana(q, has)),
      safe(todoistAll('/tasks/filter?query=' + encodeURIComponent('search: ' + q)).then(l => l.map(t => ({id: t.id, title: t.content, due: t.due?.date?.slice(0, 10)})))),
      safe(cached('agenda', JSON.stringify({days: 60}), () => read.agenda({days: 60})).then(l => l.filter(e => has(e.title) || has(e.location)))),
      safe(read.gmail({q, max: 15}).then(g => { noBanco('gmail', () => BANCO.indexar('gmail', g)); return g; })),
      safe(beeper('messages', 'search', q, '--limit', '20').then(l => l.map(m => ({id: m.id, chatId: m.chatID, sender: m.isSender ? 'Você' : m.senderName, text: m.text, time: m.timestamp}))))]);
    // Do banco: o que a busca ao vivo não alcança (concluídos, eventos passados, comentários, respostas de agentes).
    return {asana: asanaR, todoist: todoistR, agenda: agendaR, gmail: gmailR, beeper: beeperR, local: noBanco('busca', () => BANCO.buscar(q)) || []};
  },
  // Busca instantânea só no banco local (enquanto digita).
  buscalocal({q}) { return BANCO.buscar(String(q || '').slice(0, 100)); },
  // Itens ligados a este (anexo do Beeper → tarefa, pedido ao agente → item, vínculo manual).
  relacionados({chave}) { return BANCO.relacionados(chaveOk(chave)); },
  // O que você fez pelo painel nos últimos dias (padrão: hoje).
  diario({dias}) {
    const n = clamp(dias, 1, 90, 1);
    return BANCO.diario(new Date(`${day(new Date(), -(n - 1))}T00:00:00${OFFSET}`).toISOString());
  },
  banco() { return BANCO.contagem(); },
};

// Estado local do painel (notas, foco do dia, hábitos, preferências). Fica no banco, só no servidor.
const loadState = () => BANCO.estado();
function setState({key, value}) {
  if (!/^[a-z][a-z0-9_.-]{0,40}$/i.test(key || '')) throw new Error('chave inválida');
  const s = loadState();
  if (value === null) delete s[key]; else s[key] = value;
  if (JSON.stringify(value ?? null).length > 200e3 || Object.keys(s).length > 100) throw new Error('estado grande demais');
  BANCO.estadoSet(key, value);
  // Prévia só de leitura: o banco é de memória, então o estado continua também no arquivo dela.
  if (READONLY) { writeFileSync(STATE + '.tmp', JSON.stringify(s), {mode: 0o600}); renameSync(STATE + '.tmp', STATE); }
  return s[key] ?? null;
}
const chaveOk = k => /^(asana|todoist|agenda|gmail|beeper|agente):[\w.:!@$=+\/-]{1,300}$/.test(k || '') ? k : (() => { throw new Error('item inválido'); })();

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
// Conversas de dentro de uma mesclada (a mesma pessoa em várias redes); vazio quando não é mesclada.
const infoChat = id => cached('beeperinfo', 'show|' + id, () => beeper('chats', 'show', '--chat', id));
const subConversas = async info => info?.merge?.chatIDs?.length > 1
  ? (await Promise.all(info.merge.chatIDs.map(s => infoChat(s).catch(() => null)))).filter(Boolean) : [];
// Enviar para uma mesclada vai pela conversa de dentro mais recente, como no Beeper; a página manda a escolhida quando você troca.
async function destino(id, via) {
  const subs = await subConversas(await infoChat(id).catch(() => null));
  if (via && subs.some(s => s.id === via)) return via;
  return subs.sort((a, b) => String(b.lastActivity || '').localeCompare(String(a.lastActivity || '')))[0]?.id || id;
}
// Conversa mesclada (a mesma pessoa em várias redes): o Beeper aceita arquivar só a mesclada, mas desfaz logo depois.
// Só pega arquivando cada conversa de dentro também (conferido em 09/12).
const chatArq = cmd => async ({id}) => {
  const out = await beeper('chats', cmd, '--chat', id);
  const subs = (out && 'merge' in out ? out.merge : (await beeper('chats', 'show', '--chat', id)).merge)?.chatIDs || [];
  for (const s of subs) if (s !== id) await beeper('chats', cmd, '--chat', s);
  return out;
};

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
    const brief = `[Personal OS] O André pediu, pelo Personal OS, para levar o pedido abaixo ao canal "${c.name}" (channelId ${c.id}). `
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
  // Menção: cada "@Nome" marcado vira <a data-asana-gid="…"/> no html_text (o Asana avisa a pessoa e a põe como colaboradora).
  'asana/comment': ({id, text, mentions = []}) => {
    if (!/^\d+$/.test(String(id || ''))) throw new Error('tarefa inválida');
    const html = comMencoesHtml(String(text || ''), mentions);
    return asana(`/tasks/${id}/stories`, {method: 'POST', body: JSON.stringify({data: html ? {html_text: html} : {text}})});
  },
  'asana/subtask': ({id, done}) => asanaPut(id, {completed: !!done}),
  'asana/newsub': async ({id, title}) => {
    const name = String(title || '').trim().slice(0, 1000);
    if (!/^\d+$/.test(String(id || '')) || !name) throw new Error('subtarefa inválida');
    const t = await asana(`/tasks/${id}/subtasks?opt_fields=name`, {method: 'POST', body: JSON.stringify({data: {name}})});
    return {id: t.gid, name: t.name};
  },
  // Arquivo de uma conversa do Beeper anexado direto na tarefa: o servidor baixa do Beeper e envia ao Asana (nada passa pelo navegador).
  'asana/attach': async ({id, u, name, mime}) => {
    if (!/^\d+$/.test(String(id || ''))) throw new Error('tarefa inválida');
    return asanaUpload(id, await midia(u), name, mime);
  },
  // Notas com menção: "@Nome" de quem foi marcado vira menção de verdade (html_notes); sem menção, texto puro como antes.
  'asana/notas': ({id, notes, mentions = []}) => {
    if (!/^\d+$/.test(String(id || ''))) throw new Error('tarefa inválida');
    const html = comMencoesHtml(String(notes ?? ''), mentions);
    return asanaPut(id, html ? {html_notes: html} : {notes: String(notes ?? '')});
  },
  'asana/secao': ({id, section}) => {
    if (!/^\d+$/.test(String(id || '')) || !/^\d+$/.test(String(section || ''))) throw new Error('seção inválida');
    return asana(`/sections/${section}/addTask`, {method: 'POST', body: JSON.stringify({data: {task: String(id)}})});
  },
  'asana/responsavel': ({id, user}) => {
    if (!/^\d+$/.test(String(id || '')) || user != null && !/^\d+$/.test(String(user))) throw new Error('responsável inválido');
    return asanaPut(id, {assignee: user == null ? null : String(user)});
  },

  'todoist/complete': ({id}) => todoist(`/tasks/${id}/close`, {method: 'POST'}),
  'todoist/reopen': ({id}) => todoist(`/tasks/${id}/reopen`, {method: 'POST'}),
  'todoist/postpone': async ({id, date = tomorrow()}) => todoist(`/tasks/${id}`, {method: 'POST', body: JSON.stringify(await todoistDue(id, date))}),
  'todoist/update': async ({id, title, description, priority, due, dueString, labels}) => todoist(`/tasks/${id}`, {method: 'POST', body: JSON.stringify({
    ...(title && {content: title}), ...(description !== undefined && {description}), ...(priority && {priority: clamp(priority, 1, 4, 1)}),
    ...(due && await todoistDue(id, due)), ...(dueString && {due_string: dueString}), ...(due === null && {due_string: 'no date'}), ...(labels && {labels})})}),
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
  'beeper/send': async ({id, via, text, replyTo, mentions = []}) => {
    if (replyTo && !/^[\w.:!@$-]+$/.test(String(replyTo))) throw new Error('resposta inválida');
    if (!Array.isArray(mentions) || mentions.length > 50 || mentions.some(m => !/^@[\w.=\/+-]+:[\w.-]+$/.test(String(m)))) throw new Error('menção inválida');
    return beeper('send', 'text', '--to', await destino(id, via), '--message=' + text, ...(replyTo ? ['--reply-to', String(replyTo)] : []), ...mentions.flatMap(m => ['--mention=' + m]));
  },
  // Reagir ou tirar a reação: só emoji, numa mensagem da própria conversa.
  'beeper/react': ({id, msg, key, off}) => {
    if (!/^[\w.:!@$-]+$/.test(String(msg || '')) || !REACAO.test(String(key || ''))) throw new Error('reação inválida');
    return beeper('send', off ? 'unreact' : 'react', '--to', String(id), '--id', String(msg), '--reaction=' + key);
  },
  'beeper/read': chat('mark-read'),
  'beeper/unread': chat('mark-unread'),
  'beeper/archive': chatArq('archive'),
  'beeper/unarchive': chatArq('unarchive'),
  'beeper/pin': chat('pin'),
  'beeper/unpin': chat('unpin'),
  'beeper/mute': chat('mute'),
  'beeper/unmute': chat('unmute'),
  'beeper/remind': ({id, when, dismiss}) => {
    const t = new Date(when);
    if (isNaN(t) || t < Date.now() - 60e3 || t > Date.now() + 400 * 864e5) throw new Error('hora inválida');
    return beeper('chats', 'remind', '--chat', id, '--when', t.toISOString(), ...(dismiss ? ['--dismiss-on-message'] : []));
  },
  'beeper/unremind': chat('unremind'),
  // Encaminhar: o Beeper não tem "encaminhar" nativo, então o conteúdo é reenviado na ordem, para a conversa escolhida.
  // Texto vai como texto; foto, vídeo e arquivo são baixados do Beeper aqui no servidor e reenviados (legenda junto); voz vai como voz.
  'beeper/forward': async ({id, items}) => {
    if (!id || !Array.isArray(items) || !items.length || items.length > 60) throw new Error('nada para encaminhar (máx. 60 itens)');
    id = await destino(id);
    for (const x of items) if ((x.u && !midiaOk(x.u)) || (!x.u && !String(x.text || '').trim()) || String(x.text || '').length > 8000) throw new Error('mensagem inválida');
    let n = 0;
    for (const x of items) {
      try {
        if (x.u) await enviarArquivo({id, name: x.name, mime: x.mime, caption: x.voice ? '' : x.text, cmd: x.voice ? 'voice' : 'file'}, await midia(x.u));
        else await beeper('send', 'text', '--to', id, '--message=' + String(x.text).trim());
        n++;
      } catch (e) { throw new Error(`encaminhou ${n} de ${items.length}; parou em: ${e.message}`); }
    }
    return {sent: n};
  },

  'state/set': setState,

  // Desfazer pelo diário: roda a ação inversa guardada (só as de inverso exato: concluir, arquivar, estrela, fixar…).
  'diario/desfazer': async ({id}) => {
    const inv = BANCO.paraDesfazer(id);
    const out = await actions[inv.acao](inv.corpo);
    BANCO.marcarDesfeito(id, inv);
    forget(SOURCE[inv.acao.split('/')[0]]);
    return {acao: inv.acao, chave: inv.chave, out: out ?? null};
  },
  'vinculo/ligar': ({a, b}) => BANCO.ligar(chaveOk(a), chaveOk(b), 'manual'),
  'vinculo/desligar': ({a, b}) => BANCO.desligar(chaveOk(a), chaveOk(b)),
};
// Depois de cada ação: diário, vínculos e pedidos aos agentes no banco (nunca derruba a ação).
function anotar(acao, b, out) {
  noBanco('diario', () => {
    if (acao === 'agente/enviar' || acao === 'canal/enviar') {
      const ag = (cache.get('agentes|{}')?.data || []).find(x => x.id === b.agentId), nome = acao === 'canal/enviar' ? 'canal ' + (out?.channel || '') : ag?.name || 'agente';
      if (out?.id) {
        BANCO.novo('agente:' + out.id, 'agente', String(b.text || '').split('\n---\n')[0].split('\n').find(l => l.trim()) || 'Pedido', nome, {agentId: acao === 'canal/enviar' ? b.channelId : b.agentId, id: out.id, canal: acao === 'canal/enviar'});
        if (b.item) BANCO.ligar(chaveOk(b.item), 'agente:' + out.id, 'pedido');
      }
      return BANCO.registrar(acao, b, nome);
    }
    if (acao === 'asana/attach' && b.de) BANCO.ligar('asana:' + b.id, chaveOk(b.de), 'anexo');
    BANCO.registrar(acao, b, acao.endsWith('/create') || acao === 'todoist/add' ? b.title || b.text : acao === 'gmail/send' ? b.subject : '');
  });
}
const SOURCE = {habito: 'habitos', asana: 'asana', todoist: 'todoist', agenda: 'agenda', gmail: 'gmail', beeper: 'beeper'};

// Automações (só leitura): rotinas do OpenBot (arquivo gravado pela rotina de coleta do DEV),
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
// Fotos de contato do Beeper em disco (pasta só do serviço), para não baixar de novo depois de reiniciar.
const AVDIR = (process.env.POS_AVDIR || new URL('./cache-fotos', import.meta.url).pathname) + '/';
try { mkdirSync(AVDIR, {recursive: true, mode: 0o700}); const l = readdirSync(AVDIR); if (l.length > 3000) for (const n of l.slice(0, l.length - 2500)) rmSync(AVDIR + n, {force: true}); } catch {}
async function avatarBeeper(u) {
  if (!/^mxc:\/\/[\w.-]+\/[\w-]+$/.test(u || '')) throw new Error('url');
  if (avCache.has(u)) return avCache.get(u);
  const arq = AVDIR + createHash('sha1').update(u).digest('hex');
  let stdout; try { stdout = readFileSync(arq); } catch {}
  if (!stdout) { stdout = await midiaBeeper(u, 8e6); try { writeFileSync(arq, stdout, {mode: 0o600}); } catch {} }
  const type = stdout[0] === 0xff && stdout[1] === 0xd8 ? 'image/jpeg' : stdout.subarray(1, 4).toString() === 'PNG' ? 'image/png'
    : stdout.subarray(8, 12).toString() === 'WEBP' ? 'image/webp' : stdout.subarray(0, 3).toString() === 'GIF' ? 'image/gif' : null;
  if (!type) throw new Error('não é imagem');
  const out = {type, buf: stdout};
  avCache.set(u, out); if (avCache.size > 400) avCache.delete(avCache.keys().next().value);
  return out;
}

// Anexo enviado pelo painel: o corpo do POST vai para um arquivo temporário que o usuário beeper consegue ler
// (pasta sem listagem, nome aleatório) e é apagado depois que o Beeper termina o envio (--wait).
async function enviarArquivo({id, via, name, mime, caption, replyTo, cmd = 'file'}, req) {
  if (!id) throw new Error('conversa');
  if (replyTo && !/^[\w.:!@$-]+$/.test(replyTo)) throw new Error('resposta inválida');
  id = await destino(id, via);
  // O Beeper mostra o nome do arquivo em disco: o nome real fica dentro de uma subpasta de nome aleatório
  // (sem acentos: o Beeper estraga nomes com UTF-8 no envio)
  const nome = String(name || 'arquivo').normalize('NFD').replace(/\p{M}/gu, '').replace(/[^\x20-\x7e]|[\/\\]/g, '_').replace(/^\.+/, '').slice(0, 120) || 'arquivo';
  const dir = mkdtempSync('/tmp/pos-up-'), sub = dir + '/' + randomUUID(), f = sub + '/' + nome;
  chmodSync(dir, 0o711); mkdirSync(sub, {mode: 0o711}); chmodSync(sub, 0o711);
  try {
    if (Buffer.isBuffer(req)) writeFileSync(f, req, {mode: 0o644}); // encaminhar: o arquivo já está na memória
    else await new Promise((ok, fail) => {
      let n = 0; const w = createWriteStream(f, {mode: 0o644});
      req.on('data', c => { if ((n += c.length) > 200e6) { req.destroy(); fail(new Error('arquivo maior que 200 MB')); } });
      req.on('error', fail); w.on('error', fail); w.on('finish', ok); req.pipe(w);
    });
    chmodSync(f, 0o644);
    const {stdout} = await run('beeper-agent', ['send', cmd, '--to', id, '--file', f, '--filename=' + nome,
      ...(/^[\w.+-]+\/[\w.+-]+$/.test(mime || '') ? ['--mime', mime] : []), ...(caption && cmd === 'file' ? ['--caption=' + String(caption).slice(0, 4000)] : []),
      ...(replyTo ? ['--reply-to', replyTo] : []), '--wait', '--wait-timeout', '240000', '--json', '-q'], {cwd: '/tmp', timeout: 300000, maxBuffer: 5e6});
    const d = JSON.parse(stdout);
    if (d.success === false) throw new Error(d.error?.message || 'Beeper falhou');
    return {id: d.data?.message?.id ?? null};
  } finally { rmSync(dir, {recursive: true, force: true}); }
}

// Mídia das mensagens do Beeper (fotos, vídeos, áudios, arquivos), baixada pelo beeper-agent. Só o que pode abrir na página vai inline.
const REACAO = /^(?=.{1,24}$)(?![\x00-\x7f]+$)[\p{Extended_Pictographic}\p{Emoji_Component}‍️⃣]+$/u;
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
    const stdout = await midiaBeeper(u, 100e6);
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

// Imagens dos e-mails pelo próprio servidor: a página não carrega nada de fora e o remetente não vê o IP do André.
// Só http(s) para endereço público, só image/*, até 15 MB.
const privado = ip => /^(0|10|127|169\.254|172\.(1[6-9]|2\d|3[01])|192\.168|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])|22[4-9]|2[3-5]\d)\./.test(ip)
  || /^(::1?|f[cd]|fe[89ab]|::ffff:)/i.test(ip);
const imgCache = new Map();
// pdf: também aceita PDF (anexo do Todoist aberto no visualizador do painel).
async function imagem(u, pdf = false) {
  const ck = (pdf ? 'pdf:' : '') + u;
  if (imgCache.has(ck)) return imgCache.get(ck);
  let url = new URL(u);
  for (let i = 0; i < 4; i++) {
    if (!/^https?:$/.test(url.protocol)) throw new Error('url');
    const host = url.hostname.replace(/^\[|\]$/g, '');
    const ips = isIP(host) ? [host] : (await lookup(host, {all: true})).map(x => x.address);
    if (!ips.length || ips.some(privado)) throw new Error('endereço bloqueado');
    // Arquivo enviado ao Todoist só abre com o token; ele vai só no primeiro pedido, ao próprio Todoist.
    const tk = i === 0 && url.protocol === 'https:' && /(^|\.)todoist\.com$/i.test(host) ? {Authorization: 'Bearer ' + TODOIST_TOKEN} : {};
    const r = await fetch(url, {redirect: 'manual', signal: AbortSignal.timeout(10000), headers: {'User-Agent': 'Mozilla/5.0', Accept: pdf ? 'image/*,application/pdf' : 'image/*', ...tk}});
    if (r.status >= 300 && r.status < 400 && r.headers.get('location')) { url = new URL(r.headers.get('location'), url); continue; }
    let type = r.headers.get('content-type') || '';
    // Arquivo genérico (ex.: fotos de perfil do Asana): vale se os primeiros bytes forem de imagem.
    const generico = /^(binary|application)\/octet-stream/i.test(type);
    if (!r.ok || !(generico || /^image\/(png|jpe?g|gif|webp|avif|bmp|x-icon|vnd\.microsoft\.icon)/i.test(type) || pdf && /^application\/pdf/i.test(type))) throw new Error('não é imagem');
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > 15e6) throw new Error('grande demais');
    if (generico) type = buf[0] === 0x89 && buf[1] === 0x50 ? 'image/png' : buf[0] === 0xff && buf[1] === 0xd8 ? 'image/jpeg' : buf.subarray(0, 3).toString() === 'GIF' ? 'image/gif'
      : buf.subarray(8, 12).toString() === 'WEBP' ? 'image/webp' : (() => { throw new Error('não é imagem'); })();
    const out = {type, buf};
    imgCache.set(ck, out);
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
    // Endereço público (painel.fazpormim.tech): exige senha + código; a Tailscale segue como antes.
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
    // Anexo de comentário do Todoist (imagem ou PDF) para o visualizador: só endereços do próprio Todoist.
    if (req.method === 'GET' && api === 'api' && a === 'tdfile' && !b) {
      if (!/^https:\/\/([\w-]+\.)*todoist\.com\//i.test(p.u || '')) return send(req, res, 400, {error: 'url'});
      try {
        const {type, buf} = await imagem(p.u, true), pdf = /^application\/pdf/i.test(type);
        res.writeHead(200, {'Content-Type': pdf ? 'application/pdf' : type, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff',
          'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(String(p.name || 'anexo').slice(0, 120))}`, ...(!pdf && {'Content-Security-Policy': "default-src 'none'; sandbox"})});
        return res.end(buf);
      } catch { res.writeHead(404, {'Cache-Control': 'private, max-age=600'}); return res.end(); }
    }
    if (req.method === 'GET' && api === 'api' && a === 'detail' && Object.hasOwn(detail, b)) return send(req, res, 200, await detail[b](p));
    if (req.method === 'POST' && api === 'api' && a === 'beeper' && b === 'file') {
      if (READONLY) return send(req, res, 403, {error: 'Prévia só de leitura: ações desligadas.'});
      if (req.headers['x-pos'] !== '1' || req.headers['content-type'] !== 'application/octet-stream') return send(req, res, 403, {error: 'csrf'});
      const out = await enviarArquivo(p, req);
      anotar('beeper/file', {id: p.id});
      forget('beeper'); console.log('acao beeper/file ok');
      return send(req, res, 200, {ok: true, result: out});
    }
    // Arquivo do computador direto para uma tarefa do Asana (até 100 MB, em memória, nada fica em disco).
    if (req.method === 'POST' && api === 'api' && a === 'asana' && b === 'file') {
      if (READONLY) return send(req, res, 403, {error: 'Prévia só de leitura: ações desligadas.'});
      if (req.headers['x-pos'] !== '1' || req.headers['content-type'] !== 'application/octet-stream') return send(req, res, 403, {error: 'csrf'});
      if (!/^\d+$/.test(p.id || '')) return send(req, res, 400, {error: 'tarefa inválida'});
      const buf = await new Promise((ok, fail) => { const parts = []; let n = 0;
        req.on('data', c => { if ((n += c.length) > 100e6) { req.destroy(); fail(new Error('arquivo maior que 100 MB')); } else parts.push(c); });
        req.on('end', () => ok(Buffer.concat(parts))); req.on('error', fail); });
      const out = await asanaUpload(p.id, buf, p.name, p.mime);
      anotar('asana/file', {id: p.id});
      forget('asana'); console.log('acao asana/file ok');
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
      const corpo = await readBody(req), out = await actions[`${a}/${b}`](corpo);
      anotar(`${a}/${b}`, corpo, out);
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
