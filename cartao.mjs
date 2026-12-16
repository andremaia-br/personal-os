#!/usr/bin/env node
// Cartão do Personal OS para o chat do OpenBot (openbot.html_render).
//   node cartao.mjs            imprime o HTML do cartão (válido por uma hora)
//   node cartao.mjs novo       troca a chave: os cartões antigos param de abrir
//   node cartao.mjs desligar   apaga a chave: nenhum cartão abre
// A chave vai só no HTML do cartão. Não a escreva em texto, log ou fora do OpenBot.
import {cardTicket, disableCard, rotateCardKey} from './card-access.mjs';

const BASE = process.env.POS_CARD_URL;
const cmd = process.argv[2] || '';

if (cmd === 'desligar') { disableCard(); console.error('cartão desligado: nenhum cartão abre o painel'); process.exit(0); }
if (cmd === 'novo') { rotateCardKey(); console.error('chave trocada: os cartões antigos param de abrir'); process.exit(0); }
if (cmd) { console.error('uso: node cartao.mjs [novo|desligar]'); process.exit(2); }

let base;
try {
  if (!BASE) throw new Error('Defina POS_CARD_URL com o endereço HTTPS do cartão.');
  const url = new URL(BASE);
  if (url.protocol !== 'https:' || url.pathname !== '/c/' || url.search || url.hash || url.username || url.password) {
    throw new Error('POS_CARD_URL deve ser um endereço HTTPS terminado em /c/.');
  }
  base = new URL(cardTicket() + '/', url).href;
}
catch (e) { console.error(e.message); process.exit(1); }
process.stdout.write(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>Personal OS</title>
<style>
html,body{margin:0;background:none}
#pc{--bg:#0f1116;--fg:#eef0f4;--mut:#959cab;--line:#272b35;position:relative;display:block;width:100%;height:80px;box-sizing:border-box;border-radius:14px;overflow:hidden;background:var(--bg);color:var(--fg);font:14px/1.3 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}
.capa{position:absolute;inset:0;display:flex;align-items:center;gap:12px;width:100%;box-sizing:border-box;padding:0 16px;border:0;background:none;color:inherit;font:inherit;text-align:left;cursor:pointer}
.capa svg{width:36px;height:36px;flex:none}
.capa b{display:block;font-size:15px}
.capa small{display:block;color:var(--mut);font-size:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.capa div{min-width:0}
@media (pointer:fine){.capa{padding-right:150px}}
.vista{position:absolute;inset:0;display:none;flex-direction:column;background:var(--bg)}
.barra{flex:none;display:flex;align-items:center;gap:8px;height:38px;padding:0 8px;border-bottom:1px solid var(--line);font-weight:600;font-size:13px}
.x{flex:none;width:30px;height:30px;-webkit-appearance:none;appearance:none;border:0;border-radius:8px;background:#242833;color:var(--fg);font:16px/1 inherit;cursor:pointer}
iframe{flex:1;display:block;width:100%;border:0;background:#eef2fa}
#pc.aberto .vista,#pc.solto .vista{display:flex}#pc.aberto .capa,#pc.solto .capa{display:none}
#pc.solto{position:fixed;inset:0;height:auto!important;border-radius:0}#pc.solto .barra{display:none}
</style></head><body>
<div id="pc">
 <button class="capa" id="abrir" title="Abra no painel lateral e expanda"><svg viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="8" fill="#4f5bd5"/><path d="M9 17l5 5 9-12" stroke="#fff" stroke-width="3.2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg><div><b>Personal OS</b><small id="sub">Abra no painel lateral</small></div></button>
 <div class="vista"><div class="barra"><button class="x" id="fechar" aria-label="Fechar">✕</button>Personal OS</div></div>
</div>
<script>
(function(){
var B=${JSON.stringify(base)},pc=document.getElementById('pc'),vista=pc.querySelector('.vista'),sub=document.getElementById('sub');
fetch(B+'api/resumo',{cache:'no-store'}).then(function(r){if(r.status===404){sub.textContent='Este cartão expirou. Abra um novo cartão.';return null}if(!r.ok)throw 0;return r.json()}).then(function(d){if(!d)return;var p=[];
 if(d.emails!=null)p.push(d.emails+' e-mails novos');if(d.mensagens!=null)p.push(d.mensagens+' conversas');if(d.tarefas!=null)p.push(d.tarefas+' tarefas hoje');if(d.agenda!=null)p.push(d.agenda+' eventos');
 if(p.length)sub.textContent=p.join(' · ')}).catch(function(){sub.textContent='Sem conexão com o painel agora'});
// No chat fica só a barra. No painel lateral ou em tela cheia (a moldura não segue a altura do cartão) o painel ocupa tudo.
var modo='inline',h;
addEventListener('message',function(e){var p=e.data&&e.data.params;if(p&&typeof p.displayMode==='string'){modo=p.displayMode;ver()}});
function carregar(){if(!vista.querySelector('iframe')){var f=document.createElement('iframe');f.title='Personal OS';f.referrerPolicy='no-referrer';f.src=B;vista.appendChild(f)}}
function alturaAberta(){return Math.max(560,Math.min(1200,(screen.availHeight||900)-200))}
function esperado(){return pc.classList.contains('aberto')?alturaAberta():80}
function ver(){var s=modo==='fullscreen'||innerHeight>esperado()+40;pc.classList.toggle('solto',s);clearTimeout(h);if(s)h=setTimeout(function(){if(pc.classList.contains('solto'))carregar()},350)}
document.getElementById('abrir').onclick=function(){var o=window.openbotPage;if(o&&o.requestFullscreen)o.requestFullscreen().catch(function(){});else{carregar();pc.classList.add('aberto');pc.style.height=alturaAberta()+'px'}};
document.getElementById('fechar').onclick=function(){pc.classList.remove('aberto');pc.style.height=''};
addEventListener('resize',ver);ver();setTimeout(ver,300);
})();
</script></body></html>
`);
