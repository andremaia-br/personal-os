// Cliente MCP mínimo por HTTP: chama uma ferramenta de qualquer servidor MCP e devolve o resultado já em objeto.
//   import {mcp} from './conectores/mcp.mjs';
//   const r = await mcp(process.env.MEU_MCP_URL, process.env.MEU_MCP_TOKEN, 'nome_da_ferramenta', {arg: 1});
// Abre sessão quando o servidor pede (Mcp-Session-Id), aceita resposta em JSON ou em SSE e refaz a sessão se ela expirar.
// Servidores MCP que só falam por stdio precisam de uma ponte HTTP na frente.
const sessoes = new Map();

async function rpc(url, token, body, sid) {
  const r = await fetch(url, {
    method: 'POST', signal: AbortSignal.timeout(30000), body: JSON.stringify(body),
    headers: {'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
      ...(token && {Authorization: 'Bearer ' + token}), ...(sid && {'Mcp-Session-Id': sid})},
  });
  const text = await r.text();
  if (!r.ok) throw Object.assign(new Error(`MCP ${r.status}: ${text.slice(0, 200)}`), {status: r.status});
  const json = (r.headers.get('content-type') || '').includes('text/event-stream')
    ? text.split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5).trim()).filter(Boolean).pop() : text;
  return {data: json ? JSON.parse(json) : null, sid: r.headers.get('mcp-session-id')};
}

async function sessao(url, token) {
  if (sessoes.has(url)) return sessoes.get(url);
  const {sid} = await rpc(url, token, {jsonrpc: '2.0', id: 0, method: 'initialize',
    params: {protocolVersion: '2025-06-18', capabilities: {}, clientInfo: {name: 'personal-os', version: '1'}}});
  await rpc(url, token, {jsonrpc: '2.0', method: 'notifications/initialized'}, sid).catch(() => {});
  sessoes.set(url, sid || null);
  return sid || null;
}

export async function mcp(url, token, name, args = {}) {
  let resp;
  try { resp = await rpc(url, token, {jsonrpc: '2.0', id: 1, method: 'tools/call', params: {name, arguments: args}}, await sessao(url, token)); }
  catch (e) {
    if (e.status !== 404 && e.status !== 400) throw e;
    sessoes.delete(url); // sessão expirou: abre outra e tenta uma vez
    resp = await rpc(url, token, {jsonrpc: '2.0', id: 1, method: 'tools/call', params: {name, arguments: args}}, await sessao(url, token));
  }
  const d = resp.data;
  if (d?.error) throw new Error(d.error.message);
  const text = d?.result?.content?.find(c => c.type === 'text')?.text ?? '';
  if (d?.result?.isError) throw new Error(text.slice(0, 300));
  if (d?.result?.structuredContent) return d.result.structuredContent;
  try { return JSON.parse(text); } catch { return text; }
}

// Lista as ferramentas de um servidor, para descobrir nomes e argumentos: node conectores/mcp.mjs URL [TOKEN]
export async function ferramentas(url, token) {
  const {data} = await rpc(url, token, {jsonrpc: '2.0', id: 2, method: 'tools/list'}, await sessao(url, token));
  return (data?.result?.tools || []).map(t => ({name: t.name, description: (t.description || '').split('\n')[0], args: Object.keys(t.inputSchema?.properties || {})}));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [url, token = process.env.MCP_TOKEN] = process.argv.slice(2);
  if (!url) { console.error('uso: node conectores/mcp.mjs URL [TOKEN]'); process.exit(2); }
  for (const t of await ferramentas(url, token)) console.log(`${t.name}(${t.args.join(', ')})  ${t.description}`);
}
