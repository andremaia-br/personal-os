// Uso: node shot.mjs URL largura altura saida-prefixo 'js1' 'js2' ...
// Abre a página num Chrome headless, roda cada JS (após carregar) e tira um print por passo.
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const [url, w, hgt, out, ...steps] = process.argv.slice(2);
const BIN = process.env.CHROME || 'chromium';
const port = 9300 + Math.floor(Math.random() * 500);
const ch = spawn(BIN, ['--no-sandbox', '--headless', '--disable-gpu', '--hide-scrollbars', `--remote-debugging-port=${port}`, 'about:blank'], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let tabs;
for (let i = 0; i < 50; i++) { try { tabs = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); if (tabs.length) break; } catch {} await sleep(100); }
const ws = new WebSocket(tabs.find(t => t.type === 'page').webSocketDebuggerUrl);
await new Promise(r => ws.onopen = r);
let id = 0; const pend = new Map(); const errs = [];
ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); }
  if (d.method === 'Runtime.exceptionThrown') errs.push(d.params.exceptionDetails?.exception?.description || d.params.exceptionDetails?.text);
  if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') errs.push('console: ' + d.params.args.map(a => a.value ?? a.description).join(' ')); };
const send = (method, params = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
await send('Runtime.enable'); await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: +w, height: +hgt, deviceScaleFactor: 1, mobile: +w < 700 });
if (+w < 700) await send('Emulation.setTouchEmulationEnabled', { enabled: true });
else await send('Emulation.setEmulatedMedia', { features: [{ name: 'hover', value: 'hover' }, { name: 'pointer', value: 'fine' }] });
await send('Page.navigate', { url });
await sleep(4500);
const shot = async n => { const r = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(`${out}-${n}.png`, Buffer.from(r.result.data, 'base64')); };
await shot(0);
let n = 1;
for (const js of steps) { if (js.startsWith('MOUSE ')) { const [x, y] = js.split(' ').slice(1).map(Number); await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }); await sleep(600); await shot(n++); continue; }
  const r = await send('Runtime.evaluate', { expression: js, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) errs.push('step ' + n + ': ' + (r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text));
  else if (r.result?.result?.value !== undefined) console.log('step', n, JSON.stringify(r.result.result.value).slice(0, 400));
  await sleep(1800); await shot(n++); }
console.log('errors:', JSON.stringify(errs));
ws.close(); ch.kill();
