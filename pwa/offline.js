// Só a navegação principal. Sem cache de páginas, respostas ou dados de contas.
self.addEventListener('install',e=>e.waitUntil(self.skipWaiting()));
self.addEventListener('notificationclick',e=>{
  e.notification.close();
  e.waitUntil(self.clients.matchAll({type:'window'}).then(l=>l.length?l[0].focus():self.clients.openWindow('/#hoje')))
});
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => {
  const req=event.request,url=new URL(req.url);
  if(req.method!=='GET'||req.mode!=='navigate'||url.origin!==self.location.origin||url.pathname!=='/')return;
  event.respondWith(fetch(req).catch(()=>new Response(`<!doctype html>
<html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Personal OS</title><style>
body{display:grid;place-items:center;margin:0;min-height:100dvh;background:radial-gradient(circle at 20% 20%,#8696ff28,transparent 50%),#f4f6fb;color:#182039;font:1rem/1.5 system-ui}
main{max-width:23rem;margin:1.4rem;padding:2rem;border-radius:1.5rem;background:#ffffffbd;box-shadow:0 20px 80px #1b284317}
h1{font-size:1.35rem}a{display:inline-block;padding:.65rem 1rem;border-radius:.85rem;color:white;background:#4858d0;text-decoration:none}
@media(prefers-color-scheme:dark){body{background:#090d16;color:#eef2fa}main{background:#171e30}}
</style><main><b>Personal OS</b><h1>Sem conexão com o painel</h1><p>A tela volta assim que a conexão for restabelecida.</p><section hidden id="copy"><p>Consulte sua cópia protegida.</p><input id="pw" type="password" placeholder="Senha da cópia" autocomplete="off" aria-label="Senha da cópia"><button id="unlock">Abrir</button><pre id="list" style="white-space:pre-wrap;overflow-wrap:anywhere;font:inherit"></pre></section><a href="/">Tentar agora</a></main>
<script>
const section=document.getElementById('copy'),list=document.getElementById('list'),pw=document.getElementById('pw');
let saved;
try{saved=JSON.parse(localStorage.getItem('pos.local.offline'));if(saved)section.hidden=false}catch{}
document.getElementById('unlock').onclick=async()=>{
 try{
  const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(pw.value),'PBKDF2',false,['deriveKey']);
  const aes=await crypto.subtle.deriveKey({name:'PBKDF2',salt:new Uint8Array(saved.salt),iterations:600000,hash:'SHA-256'},key,{name:'AES-GCM',length:256},false,['decrypt']);
  const data=await crypto.subtle.decrypt({name:'AES-GCM',iv:new Uint8Array(saved.iv)},aes,new Uint8Array(saved.data));
  list.textContent=new TextDecoder().decode(data);pw.value='';
 }catch{list.textContent='Senha incorreta ou cópia inválida.'}
};
addEventListener('online',()=>location.reload());if(!saved)setTimeout(()=>location.reload(),30000)</script></html>`,{
    status:503,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Content-Security-Policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-ancestors 'none'"}
  })));
});
