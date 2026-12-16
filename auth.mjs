// Login do endereço público: senha + código de 6 dígitos (TOTP) e sessão de 90 dias por aparelho.
// O cadastro (senha e QR do autenticador) só abre pelo endereço da Tailscale.
import {scryptSync, randomBytes, timingSafeEqual, createHmac, createHash} from 'node:crypto';
import {readFileSync, writeFileSync, renameSync} from 'node:fs';
import {isIP} from 'node:net';
import {fileURLToPath} from 'node:url';

export const PUBLIC_HOST = process.env.POS_PUBLIC_HOST || '';
const FILE = process.env.POS_AUTH || fileURLToPath(new URL('./auth.json', import.meta.url));
const DAY = 864e5, TTL = 90 * DAY, COOKIE = '__Host-pos';
const load = () => { try { return JSON.parse(readFileSync(FILE, 'utf8')); } catch { return {}; } };
const save = d => { writeFileSync(FILE + '.tmp', JSON.stringify(d), {mode: 0o600}); renameSync(FILE + '.tmp', FILE); };
const sha = s => createHash('sha256').update(s).digest('hex');
const hashPw = (pw, salt) => scryptSync(String(pw).normalize('NFC'), salt, 64, {N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024});

// TOTP (RFC 6238): SHA-1, 6 dígitos, 30 s; aceita a janela anterior e a seguinte.
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const b32 = buf => { let bits = ''; for (const x of buf) bits += x.toString(2).padStart(8, '0'); let s = ''; for (let i = 0; i + 5 <= bits.length; i += 5) s += B32[parseInt(bits.slice(i, i + 5), 2)]; return s; };
const unb32 = s => { let bits = ''; for (const c of s) bits += B32.indexOf(c).toString(2).padStart(5, '0'); const o = []; for (let i = 0; i + 8 <= bits.length; i += 8) o.push(parseInt(bits.slice(i, i + 8), 2)); return Buffer.from(o); };
const hotp = (key, n) => { const c = Buffer.alloc(8); c.writeBigUInt64BE(BigInt(n)); const h = createHmac('sha1', key).update(c).digest(); return String((h.readUInt32BE(h[19] & 15) & 0x7fffffff) % 1e6).padStart(6, '0'); };
const totpStep = (secret, code) => { const key = unb32(secret), now = Math.floor(Date.now() / 30e3); for (const d of [0, -1, 1]) if (hotp(key, now + d) === code) return now + d; return null; };

const windowIp = 15 * 60e3, windowGlobal = 3600e3, challengeTtl = 120e3;
const attempts = new Map(), recent = [];
function attempt(ip, now) {
  const previous = attempts.get(ip);
  const entry = previous?.until > now ? previous : {count: 0, until: now + windowIp};
  attempts.delete(ip);
  attempts.set(ip, entry);
  if (attempts.size > 10000) attempts.delete(attempts.keys().next().value);
  return entry;
}
function verifyChallenge(entry, answer, now) {
  if (!entry.challenge || entry.challenge.exp <= now) {
    entry.challenge = {id: randomBytes(18).toString('base64url'), exp: now + challengeTtl};
  }
  if (typeof answer === 'number' && Number.isSafeInteger(answer) && answer >= 0) {
    const digest = createHash('sha256').update(`${entry.challenge.id}:${answer}`).digest();
    if (digest[0] === 0 && digest[1] < 2) { delete entry.challenge; return null; }
  }
  return {status: 428, body: {challenge: entry.challenge.id}};
}

const cookies = req => Object.fromEntries((req.headers.cookie || '').split(';').map(c => c.trim().split('=')).filter(c => c.length === 2));
// Público = chegou pelo domínio (o Caddy marca com X-POS-Public). Pela Tailscale segue sem login.
export const isPublic = req => (!!PUBLIC_HOST && req.headers.host === PUBLIC_HOST) || req.headers['x-pos-public'] === '1';
const setCookie = t => `${COOKIE}=${t}; Path=/; Max-Age=${TTL / 1000}; HttpOnly; Secure; SameSite=Lax`;
// Devolve {} se a sessão vale; {cookie} quando renovou (uma vez por dia de uso, mais 90 dias); null se não vale.
export function session(req) {
  const t = cookies(req)[COOKIE]; if (!t) return null;
  const d = load(), k = sha(t), s = d.sessions?.[k], now = Date.now();
  if (!s || s.exp < now) return null;
  if (s.exp - now < TTL - DAY) { s.exp = now + TTL; save(d); return {cookie: setCookie(t)}; }
  return {};
}
// Só o proxy local pode informar o endereço validado pela Cloudflare.
export function clientIp(req) {
  const peer = req.socket.remoteAddress || '';
  const visitor = req.headers['x-pos-client-ip'];
  return peer === '127.0.0.1' && req.headers['x-pos-public'] === '1' && typeof visitor === 'string' && isIP(visitor) ? visitor : peer;
}

export function login(req, body) {
  const ip = clientIp(req), now = Date.now(), d = load();
  if (!d.hash) return {status: 503, body: {error: 'Login ainda não configurado.'}};
  const entry = attempt(ip, now);
  if (entry.count >= 5) return {status: 429, body: {error: 'Muitas tentativas deste endereço. Tente de novo em alguns minutos.'}};
  if (recent.length === 30 && recent[0] > now - windowGlobal) {
    const challenge = verifyChallenge(entry, body?.proof, now);
    if (challenge) return challenge;
  }
  const pwOk = timingSafeEqual(hashPw(body?.password || '', Buffer.from(d.salt, 'hex')), Buffer.from(d.hash, 'hex'));
  const step = typeof body?.code === 'string' && /^\d{6}$/.test(body.code) ? totpStep(d.totp, body.code) : null;
  if (!pwOk || step == null || step <= (d.lastStep || 0)) {
    if (++entry.count === 5) entry.until = now + windowIp;
    recent.push(now);
    if (recent.length > 30) recent.shift();
    return {status: 401, body: {error: 'Senha ou código incorretos.'}};
  }
  const t = randomBytes(32).toString('base64url');
  d.lastStep = step;
  d.sessions = Object.fromEntries(Object.entries(d.sessions || {}).filter(([, s]) => s.exp > now).sort((a, b) => b[1].at - a[1].at).slice(0, 19));
  d.sessions[sha(t)] = {at: now, exp: now + TTL, ua: String(req.headers['user-agent'] || '').slice(0, 120)};
  save(d); attempts.delete(ip);
  return {status: 200, body: {ok: true}, cookie: setCookie(t)};
}
export function logout(req) {
  const t = cookies(req)[COOKIE], d = load();
  if (t && d.sessions?.[sha(t)]) { delete d.sessions[sha(t)]; save(d); }
  return `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;
}

// Cadastro (só pela Tailscale): gera um segredo novo do autenticador e grava senha + segredo depois de conferir um código.
let pending = null;
export async function setupInfo() {
  pending = pending || b32(randomBytes(20));
  const uri = `otpauth://totp/Personal%20OS:painel?secret=${pending}&issuer=Personal%20OS&digits=6&period=30`;
  let qr = '';
  try { const QR = (await import('qrcode')).default; qr = await QR.toString(uri, {type: 'svg', margin: 2, errorCorrectionLevel: 'M'}); } catch {}
  const d = load();
  return {secret: pending, uri, qr, configured: !!d.hash, setAt: d.setAt || null, sessions: Object.keys(d.sessions || {}).length};
}
export function setup(body) {
  const pw = String(body.password || '');
  if (!pending) return {status: 409, body: {error: 'Recarregue a página e tente de novo.'}};
  if (pw.length < 10) return {status: 400, body: {error: 'Use uma senha com pelo menos 10 caracteres.'}};
  if (pw !== body.password2) return {status: 400, body: {error: 'As duas senhas não são iguais.'}};
  const step = /^\d{6}$/.test(body.code || '') ? totpStep(pending, body.code) : null;
  if (step == null) return {status: 400, body: {error: 'Código incorreto. Confira se o app autenticador leu o QR desta página.'}};
  const salt = randomBytes(16);
  save({salt: salt.toString('hex'), hash: hashPw(pw, salt).toString('hex'), totp: pending, lastStep: step, setAt: new Date().toISOString(), sessions: {}});
  pending = null;
  return {status: 200, body: {ok: true}};
}

export function logoutAll() { const d = load(); d.sessions = {}; save(d); }

// Páginas próprias, sem nada de fora (CSS e JS embutidos).
const PAGE_CSS = `*{box-sizing:border-box}body{margin:0;padding:20px 0;min-height:100vh;display:grid;place-items:center;font:15px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:#f4f6fb;color:#1f2430}
@media(prefers-color-scheme:dark){body{background:#14161c;color:#e6e8ee}.card{background:#1d2028!important;border-color:#2b2f3a!important}input{background:#14161c!important;color:#e6e8ee!important;border-color:#363b48!important}.muted{color:#9aa1b2!important}}
.card{background:#fff;border:1px solid #e3e6ee;border-radius:16px;padding:28px;width:min(380px,92vw);box-shadow:0 8px 30px #0000000f}
h1{font-size:20px;margin:0 0 4px}.muted{color:#6b7385;font-size:13px;margin:0 0 18px}label{display:block;font-size:13px;font-weight:600;margin:12px 0 6px}
input{width:100%;padding:11px 12px;border:1px solid #d5d9e3;border-radius:10px;font:inherit;background:#fff}input:focus{outline:2px solid #4f6bed;outline-offset:1px}
#code,#c{letter-spacing:.3em;font-variant-numeric:tabular-nums}button{margin-top:18px;width:100%;padding:12px;border:0;border-radius:10px;background:#4f6bed;color:#fff;font:600 15px system-ui,sans-serif;cursor:pointer}
button:disabled{opacity:.6}.err{color:#d23f3f;font-size:13px;min-height:18px;margin-top:10px}.ok{color:#1f9d55}.qr{display:grid;place-items:center;margin:8px 0}.qr svg{width:200px;height:200px;background:#fff;border-radius:8px}
code{font-size:12px;word-break:break-all;background:#0000000d;padding:2px 4px;border-radius:4px}ol{padding-left:18px;margin:0 0 6px}li{margin:4px 0}`;
const page = (title, body, js) => `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>${title}</title><link rel="manifest" href="/manifest.webmanifest"><link rel="apple-touch-icon" href="/apple-touch-icon.png"><meta name="theme-color" content="#f4f6fb"><style>${PAGE_CSS}</style></head>
<body><main class="card">${body}</main><script>${js}</script></body></html>`;
const POST = `async function post(u,b){const r=await fetch(u,{method:'POST',headers:{'Content-Type':'application/json','X-POS':'1'},body:JSON.stringify(b)});const d=await r.json().catch(()=>({}));if(!r.ok){const e=new Error(d.error||'Erro '+r.status);if(r.status===428)e.challenge=d.challenge;throw e}return d}
const $=s=>document.querySelector(s);$('#c')&&$('#c').addEventListener('input',e=>{e.target.value=e.target.value.replace(/\\D/g,'').slice(0,6)});`;

export const loginPage = () => page('Entrar · Personal OS', `<h1>Personal OS</h1><p class="muted">Entre com sua senha e o código do app autenticador. Este aparelho fica lembrado por 90 dias.</p>
<form id="f"><label for="p">Senha</label><input id="p" type="password" autocomplete="current-password" required autofocus>
<label for="c">Código de 6 dígitos</label><input id="c" inputmode="numeric" autocomplete="one-time-code" pattern="\\d{6}" maxlength="6" required>
<button id="b">Entrar</button><div class="err" id="e" role="alert"></div></form>`,
POST + `async function solve(id){
const enc=new TextEncoder();for(let n=0;n<2**21;n+=128){
const parts=await Promise.all(Array.from({length:128},(_,i)=>crypto.subtle.digest('SHA-256',enc.encode(id+':'+(n+i)))));
const found=parts.findIndex(part=>{const b=new Uint8Array(part);return b[0]===0&&b[1]<2});if(found!==-1)return n+found}
throw new Error('O desafio demorou demais. Tente de novo.')}
$('#f').onsubmit=async e=>{e.preventDefault();const b=$('#b');b.disabled=true;$('#e').textContent='';
const data={password:$('#p').value,code:$('#c').value};
try{try{await post('/auth/login',data)}catch(x){if(!x.challenge)throw x;b.textContent='Verificando…';
try{await post('/auth/login',{...data,proof:await solve(x.challenge)})}catch(y){if(y.challenge)throw new Error('O desafio expirou. Tente de novo.');throw y}}
location.replace('/')}catch(x){$('#e').textContent=x.message;$('#c').value='';$('#c').focus()}finally{b.textContent='Entrar';b.disabled=false}}`);

const esc = s => String(s).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
export const setupPage = i => page('Configurar acesso · Personal OS', `<h1>Acesso pela internet</h1>
<p class="muted">Esta página só abre pela Tailscale. ${i.configured ? `<b>Já configurado em ${esc(new Date(i.setAt).toLocaleString('pt-BR', {timeZone: process.env.POS_TZ || 'America/Sao_Paulo'}))}</b>, com ${i.sessions} aparelho(s) conectado(s). Salvar de novo troca senha e código e desconecta todos os aparelhos.` : 'Defina a senha e o código para usar no endereço público do painel.'}</p>
<ol><li>No app autenticador (Google Authenticator, 1Password, Authy…), adicione uma conta lendo este QR.</li><li>Crie a senha e digite o código que o app mostrar.</li></ol>
<div class="qr">${i.qr}</div><p class="muted">Sem câmera? Chave: <code>${esc(i.secret.match(/.{1,4}/g).join(' '))}</code></p>
<form id="f"><label for="p">Nova senha (mín. 10 caracteres)</label><input id="p" type="password" autocomplete="new-password" minlength="10" required>
<label for="p2">Repita a senha</label><input id="p2" type="password" autocomplete="new-password" minlength="10" required>
<label for="c">Código do app</label><input id="c" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required>
<button id="b">Salvar acesso</button><div class="err" id="e" role="alert"></div></form>
${i.configured ? '<button id="out" style="background:#6b7385">Desconectar todos os aparelhos</button>' : ''}`,
POST + `$('#f').onsubmit=async e=>{e.preventDefault();$('#b').disabled=true;$('#e').textContent='';
try{await post('/auth/setup',{password:$('#p').value,password2:$('#p2').value,code:$('#c').value});$('main').innerHTML='<h1 class="ok">Pronto!</h1><p>Abra o endereço público e entre com a senha e o código do app.</p>'}catch(x){$('#e').textContent=x.message}finally{const b=$('#b');if(b)b.disabled=false}};
$('#out')&&($('#out').onclick=async()=>{if(!confirm('Desconectar todos os aparelhos do endereço público?'))return;await post('/auth/logoutall',{});location.reload()})`);
