#!/usr/bin/env node
// Figuras dos agentes, as mesmas do OpenBot: desenhadas pelo código do próprio app instalado (Chrome sem tela) e salvas em SVG.
// Uso: node avatares.mjs [saida.json]. Refaz só o que mudou (semente ou cor do agente, ou versão do app).
import {spawn, execFileSync} from 'node:child_process';
import {readFileSync, writeFileSync, renameSync, existsSync, statSync, readdirSync, rmSync, mkdirSync} from 'node:fs';
import {createServer} from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {openbotPaths} from './openbot-paths.mjs';

const OUT = process.argv[2] || fileURLToPath(new URL('./avatares.json', import.meta.url));
const {dataDir: OPENBOT_DIR, asar: defaultAsar} = openbotPaths();
const ASAR = process.env.POS_OPENBOT_ASAR || defaultAsar;
const CACHE = process.env.POS_RENDER_CACHE || join(homedir(), '.cache', 'pos-openbot-renderer');
const CHROME = process.env.POS_CHROME || process.env.CHROME || 'chromium';
const sleep = ms => new Promise(r => setTimeout(r, ms));

const db = new DatabaseSync(process.env.POS_OPENBOT_DB || join(OPENBOT_DIR, 'openbot.db'), {readOnly: true});
const agentes = db.prepare('select agent_json from projection_agents').all().map(r => JSON.parse(r.agent_json))
  .map(a => ({id: a.id, seed: a.avatarSeed || a.id, hue: a.avatarHue ?? null}));
db.close();

const st = statSync(ASAR), app = `${st.size}-${Math.round(st.mtimeMs)}`;
const velho = (() => { try { return JSON.parse(readFileSync(OUT, 'utf8')); } catch { return {}; } })();
const chave = a => `${app}|${a.seed}|${a.hue}`;
const faltam = agentes.filter(a => velho[a.id]?.k !== chave(a));
if (!faltam.length) { console.log('avatares: nada mudou'); process.exit(0); }

// Código de desenho do app instalado (extraído uma vez por versão).
if (!existsSync(`${CACHE}/${app}`)) {
  rmSync(CACHE, {recursive: true, force: true}); mkdirSync(CACHE, {recursive: true});
  execFileSync('npx', ['--yes', '@electron/asar', 'extract', ASAR, `${CACHE}/tmp`], {stdio: 'ignore', timeout: 300e3});
  renameSync(`${CACHE}/tmp/out/renderer`, `${CACHE}/renderer`); rmSync(`${CACHE}/tmp`, {recursive: true, force: true});
  writeFileSync(`${CACHE}/${app}`, '');
}
const dir = `${CACHE}/renderer/assets`;
const chunk = readdirSync(dir).find(f => f.endsWith('.js') && readFileSync(`${dir}/${f}`, 'utf8').includes('function createStaticAvatarSvg('));
const alias = chunk && readFileSync(`${dir}/${chunk}`, 'utf8').match(/createStaticAvatarSvg as ([\w$]+)/)?.[1];
if (!alias) throw new Error('o app mudou: não achei createStaticAvatarSvg');

const pagina = `<!doctype html><meta charset="utf-8"><script type="module">
const m = await import('/assets/${chunk}'); const L = ${JSON.stringify(faltam)};
window.R = L.map(a => { try { return [a.id, m[${JSON.stringify(alias)}](a.seed, a.hue).outerHTML]; } catch (e) { return [a.id, null]; } });
</script>`;
const srv = createServer((q, s) => {
  const p = decodeURIComponent(new URL(q.url, 'http://x').pathname);
  if (p === '/') { s.writeHead(200, {'Content-Type': 'text/html'}); return s.end(pagina); }
  const f = `${CACHE}/renderer${p}`;
  if (p.includes('..') || !existsSync(f)) { s.writeHead(404); return s.end(); }
  s.writeHead(200, {'Content-Type': f.endsWith('.js') ? 'text/javascript' : f.endsWith('.css') ? 'text/css' : 'application/octet-stream'}); s.end(readFileSync(f));
}).listen(0, '127.0.0.1');
await new Promise(r => srv.once('listening', r));
const porta = 9700 + Math.floor(Math.random() * 200);
const ch = spawn(CHROME, ['--no-sandbox', '--headless', '--disable-gpu', `--remote-debugging-port=${porta}`, 'about:blank'], {stdio: 'ignore'});
try {
  let tabs; for (let i = 0; i < 50 && !tabs?.length; i++) { await sleep(100); tabs = await fetch(`http://127.0.0.1:${porta}/json`).then(r => r.json()).catch(() => null); }
  const ws = new WebSocket(tabs.find(t => t.type === 'page').webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
  let id = 0; const pend = new Map(); ws.onmessage = m => { const d = JSON.parse(m.data); pend.get(d.id)?.(d); };
  const cdp = (method, params = {}) => new Promise(r => { pend.set(++id, r); ws.send(JSON.stringify({id, method, params})); });
  await cdp('Page.navigate', {url: `http://127.0.0.1:${srv.address().port}/`});
  let R; for (let i = 0; i < 100 && !R; i++) { await sleep(150); R = (await cdp('Runtime.evaluate', {expression: 'window.R', returnByValue: true})).result?.result?.value; }
  ws.close();
  if (!R) throw new Error('o desenho não terminou');
  const novo = {...velho};
  for (const k of Object.keys(novo)) if (!agentes.some(a => a.id === k)) delete novo[k];
  for (const [aid, svg] of R) if (svg?.startsWith('<svg')) novo[aid] = {k: chave(agentes.find(a => a.id === aid)), svg: svg.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ')};
  writeFileSync(OUT + '.tmp', JSON.stringify(novo), {mode: 0o600}); renameSync(OUT + '.tmp', OUT);
  console.log(`avatares: ${R.filter(([, s]) => s).length} desenhados, ${Object.keys(novo).length} no total`);
} finally { ch.kill(); srv.close(); }
