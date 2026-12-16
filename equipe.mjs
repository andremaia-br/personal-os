import {readFileSync, mkdirSync, writeFileSync, renameSync, rmdirSync, unlinkSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {openbotPaths} from './openbot-paths.mjs';
import {join, dirname} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';

const {POS_OPENBOT_DB, POS_MISSOES} = process.env;
const dbPath = POS_OPENBOT_DB || join(openbotPaths().dataDir, 'openbot.db');
const missionsPath = POS_MISSOES;
const period = 2 * 3600e3;
const missionSteps = [
  [/^aguardar\b/u, 'Aguardar atualização'],
  [/^confirmar\b/u, 'Confirmar o andamento'],
  [/^agendar\b/u, 'Agendar'],
  [/^revisar\b/u, 'Revisar'],
  [/^enviar\b/u, 'Enviar'],
];
const waitConditions = [
  [/^confirmar\b/u, 'Confirmação pendente'],
  [/^aguardando (?:uma? )?resposta\b/u, 'Aguardando resposta'],
  [/^aguardando (?:uma? )?confirmação\b/u, 'Aguardando confirmação'],
];

// Usa apenas o verbo ou condição explícita no início do registro. Nenhum texto livre sai da fonte.
function labelFor(value, labels, fallback) {
  const text = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return labels.find(([pattern]) => pattern.test(text))?.[1] || fallback;
}
function profile(value, limit) {
  return typeof value === 'string' ? value
    .replace(/(?:https?:\/\/|www\.)\S+|[\w.+-]+@[\w.-]+|\b[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\b|\b\d[\d ().+-]{6,}\d\b/giu, '')
    .replace(/\s+/gu, ' ').trim().slice(0, limit) : '';
}
function deadline(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) return null;
  const parsed = new Date(value);
  return Number.isFinite(+parsed) && parsed.toISOString().startsWith(value) ? value : null;
}
function readMissions(file) {
  try {
    const missions = JSON.parse(readFileSync(file, 'utf8'));
    if (!Array.isArray(missions) || missions.some(m => !m || typeof m.status !== 'string')) return null;
    return missions;
  } catch {
    return null;
  }
}

export const teamAvatar = entry => entry?.svg && typeof entry.k === 'string'
  ? createHash('sha256').update(entry.k).digest('hex').slice(0, 20) : null;

export function readTeam({database = dbPath, missionsFile = missionsPath, avatars = {}, now = Date.now()} = {}) {
  const since = new Date(now - 12 * period).toISOString();
  const at = new Date(now).toISOString();
  const db = new DatabaseSync(database, {readOnly: true});
  let agents, turns, waits;
  try {
    db.exec('BEGIN');
    agents = db.prepare('SELECT agent_id, agent_json FROM projection_agents ORDER BY agent_id').all();
    turns = db.prepare(`
      SELECT agent_id, t.status, t.started_at, t.completed_at
      FROM projection_turns t
      JOIN projection_threads USING (thread_id)
      JOIN projection_agents USING (agent_id)
      WHERE (t.status = 'running' AND t.started_at <= :at)
        OR (t.status = 'completed' AND t.completed_at > :since AND t.completed_at <= :at)
    `).all({since, at});
    waits = db.prepare(`
      SELECT wait_id, agent_id, note, created_at FROM agent_waits
      WHERE woken_at IS NULL
      ORDER BY created_at, wait_id
    `).all();
  } finally {
    db.close();
  }
  const missions = readMissions(missionsFile)?.filter(m => m.status === 'aberta') ?? null;
  const byAgent = new Map();
  const team = agents.map(({agent_id, agent_json}, index) => {
    byAgent.set(agent_id, index);
    const a = JSON.parse(agent_json);
    return {
      name: profile(a.name, 80) || 'Agente', title: profile(a.title, 110),
      hue: Number.isFinite(a.avatarHue) ? a.avatarHue % 360 : null,
      avatar: teamAvatar(avatars[agent_id]), running: 0, completed: 0, latest: null,
    };
  });
  const activity = Array.from({length: 12}, (_, i) => ({
    from: new Date(Date.parse(since) + i * period).toISOString(), count: 0,
  }));
  let running = 0, completed = 0;
  for (const t of turns) {
    const agent = team[byAgent.get(t.agent_id)];
    if (t.status === 'running') {
      agent.running++;
      running++;
    } else {
      agent.completed++;
      completed++;
      const slot = Math.min(11, Math.floor((Date.parse(t.completed_at) - Date.parse(since)) / period));
      activity[slot].count++;
    }
    const stamp = t.completed_at || t.started_at;
    if (!agent.latest || stamp > agent.latest) agent.latest = stamp;
  }

  const byWait = new Map(waits.map(w => [w.wait_id, w]));
  const linked = new Set();
  const pending = (missions || []).map(m => {
    const wait = byWait.get(m.espera);
    if (wait) linked.add(wait.wait_id);
    return {type: 'mission', owner: byAgent.get(wait?.agent_id) ?? null,
      since: wait?.created_at || null, due: deadline(m.prazo), linked: Boolean(wait),
      next: labelFor(m.proximo, missionSteps, 'Próximo passo disponível no OpenBot')};
  });
  for (const w of waits) {
    if (linked.has(w.wait_id)) continue;
    pending.push({type: 'wait', owner: byAgent.get(w.agent_id) ?? null,
      since: w.created_at, due: null, linked: false,
      next: labelFor(w.note, waitConditions, 'Aguardando a condição registrada')});
  }
  pending.sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999') ||
    String(a.since || '9999').localeCompare(b.since || '9999'));
  return {at, team, activity, pending, totals: {
    active: team.filter(a => a.running > 0).length, running, completed, waits: waits.length, missions: missions?.length ?? null,
  }};
}

export function teamRoute(req, res, part, key, avatars, send) {
  if (req.method !== 'GET') return send(req, res, 405, {error: 'Consulta disponível por GET.'});
  if (part === 'avatar') {
    const img = /^[\da-f]{20}$/u.test(key || '') && Object.values(avatars).find(a => teamAvatar(a) === key);
    if (!img) return send(req, res, 404, {error: 'Avatar indisponível.'});
    res.writeHead(200, {'Content-Type': 'image/svg+xml', 'Cache-Control': 'private, max-age=86400',
      'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'"});
    return res.end(img.svg);
  }
  if (part) return send(req, res, 404, {error: 'Consulta indisponível.'});
  try { return send(req, res, 200, readTeam({avatars})); }
  catch { return send(req, res, 503, {error: 'Não foi possível ler a atividade do OpenBot.'}); }
}

// Fila privada. A API de atividade e o cartão não recebem conversas.
const digest = value => createHash('sha256').update(value).digest('hex').slice(0,24);
const summary = (s,n=220) => String(s||'').replace(/@\[([^\]]*)\]\([^)]+\)/g,'$1')
  .replace(/\s+/g,' ').trim().slice(0,n);
const question = m => m?.questionPrompt && !m.questionPrompt.resolution;
const promptTitle = m => summary(m?.questionPrompt?.questions?.find(q=>!q.isSecret)?.question,180);
const currentStep = m => summary(m?.plan?.steps?.find(s=>['inProgress','in_progress'].includes(s.status))?.text);
const terminal = s => ['completed','canceled','cancelled'].includes(s);
const failed = s => ['failed','interrupted','error','erro','blocked'].includes(s);
const asks = s => /^[\s*_#>]*preciso de voc[êe](?!\p{L})/iu.test(s||'');
const dateBR = ms => new Date(ms-3*3600e3).toISOString().slice(0,10);

export function workQueue({database=dbPath,missionsFile=missionsPath,orders=[],marks={},now=Date.now()}={}) {
  const db = new DatabaseSync(database,{readOnly:true});
  try {
    db.exec('BEGIN');
    const read = sql => db.prepare(sql).all();
    const records = (sql) => read(sql).map(r=>JSON.parse(r.doc));
    const groups = records('SELECT channel_json doc FROM projection_channels')
      .filter(c=>!c.archived&&!c.deletedAt).map(c=>({id:c.id,name:c.name,title:c.title,lead:c.leadAgentId,members:c.members.map(m=>m.agentId)}));
    const channels = new Map(groups.map(c=>[c.id,c]));
    const tasks = records('SELECT task_json doc FROM projection_channel_tasks');
    const byId = new Map(tasks.map(t=>[t.id,t]));
    const roots = new Map(), entries = [], linkedTurns = new Set(), linkedDeliveries = new Map();
    for (const t of tasks) {
      const root = byId.get(t.rootTaskId)||t;
      const key = root.channelId+':'+root.requestMessageId;
      if (!roots.has(key)) roots.set(key,{root,parts:[]});
      roots.get(key).parts.push(t);
    }
    const messages = db.prepare('SELECT message_json doc FROM projection_channel_messages WHERE channel_id=? ORDER BY sequence');
    const byChannel = new Map(), requests = new Map();
    for (const {root,parts} of roots.values()) {
      const ch=root.channelId;
      if (!channels.has(ch)) continue;
      if (!byChannel.has(ch)) byChannel.set(ch,messages.all(ch).map(r=>JSON.parse(r.doc)).filter(m=>!m.superseded));
      const all=byChannel.get(ch), request=all.find(m=>m.id===root.requestMessageId)?.message;
      const ids = new Set(parts.map(t=>t.id));
      const events = all.filter(m=>ids.has(m.taskId)&&m.author.kind==='agent');
      const results = events.filter(m=>m.id.startsWith('channel-result-') && m.message.text?.trim());
      const active = parts.filter(t=>!terminal(t.state));
      const pending = events.find(m=>question(m.message)&&active.some(t=>t.id===m.taskId));
      const plan = events.findLast(m=>currentStep(m.message)&&active.some(t=>t.id===m.taskId));
      const queued = active.length>0&&active.every(t=>t.state==='queued');
      const broken = active.some(t=>failed(t.state));
      const cancelled = parts.every(t=>['cancelled','canceled'].includes(t.state));
      const complete = !active.length && results.length>0 && parts.filter(t=>!t.parentTaskId&&t.state==='completed').every(t=>results.some(m=>m.taskId===t.id));
      const owner = parts.find(t=>!t.parentTaskId&&t.ownerAgentId===channels.get(ch).lead)||root;
      const item = {id:'c'+digest(ch+root.requestMessageId),ch,owner:owner.ownerAgentId,
        title:summary(request?.text)||'Pedido no canal',created:request?.createdAt,
        at:pending?.message.createdAt||events.at(-1)?.message.createdAt||request?.createdAt,stage:pending?'decision':broken?'failed':cancelled?'cancelled':
        complete?(results.some(r=>asks(r.message.text))?'decision':'done'):active.some(t=>['running','queued'].includes(t.state))?'active':'wait',
        next:pending?(promptTitle(pending.message)||'Responder no OpenBot'):broken?'Conferir falha no canal':currentStep(plan?.message)||
          (complete?'':active.length?'Acompanhar a equipe':'Aguardar resultado confirmado'),
        actor:pending?.author.id||plan?.author.id||active.find(t=>t.state==='running')?.ownerAgentId||active[0]?.ownerAgentId, locked:!!pending,queued,
        steps:parts.map(t=>({agent:t.ownerAgentId,status:t.state,next:t.parentTaskId?summary(t.instruction,150):''})),
        log:[...(request?.text?[{at:request.createdAt,text:request.text.slice(0,12000)}]:[]),
          ...results.map(m=>({agent:m.author.id,at:m.message.createdAt,text:m.message.text.slice(0,12000)}))]};
      if(request?.text) requests.set(item,request.text.trim());
      entries.push(item);
      for(const t of parts) t.item=item;
    }
    for(const {task_id,delivery_id,doc} of read('SELECT task_id,delivery_id,assignment_json doc FROM projection_channel_assignments')){
      linkedTurns.add(JSON.parse(doc).turnId);
      linkedDeliveries.set(delivery_id,byId.get(task_id)?.item);
    }
    const live=read(`SELECT turn_id,agent_id,t.started_at FROM projection_turns t
      JOIN projection_threads USING(thread_id) WHERE t.status='running'`);
    const prompts = new Map();
    for(const r of read(`SELECT m.turn_id,m.created_at,m.message_json doc FROM projection_thread_messages m
      JOIN projection_turns t ON t.turn_id=m.turn_id WHERE t.status='running' AND m.item_type IN ('question_prompt','plan')`)){
      const msg=JSON.parse(r.doc);
      if(question(msg)||currentStep(msg)&&!question(prompts.get(r.turn_id))) prompts.set(r.turn_id,msg);
    }
    const delivery=db.prepare(`SELECT d.status,d.turn_id,t.completed_at FROM projection_deliveries d
      LEFT JOIN projection_turns t USING(turn_id) WHERE d.delivery_id=? AND d.recipient_agent_id=?`);
    const answer=db.prepare(`SELECT json_extract(message_json,'$.text') text FROM projection_thread_messages
      WHERE turn_id=? AND author='assistant' AND item_type='final_answer' AND status='completed' ORDER BY ordinal DESC LIMIT 1`);
    const known=new Set(read('SELECT agent_id FROM projection_agents').map(a=>a.agent_id));
    const threads = new Map();
    for(const m of orders.filter(x=>x?.id&&x.a).sort((a,b)=>String(a.at).localeCompare(b.at))){
      const d=delivery.get(m.id,m.a), turn=d?.turn_id;
      if(turn) linkedTurns.add(turn);
      const st=d?.status||m.st, msg=prompts.get(turn);
      const ans=m.ans||(turn&&st==='completed'?answer.get(turn)?.text:'')||'';
      const key=m.root||m.id;
      const title=summary(String(m.q||'').split('\n\n---\n')[0])||'Pedido pelo painel';
      const prior=m.ch&&entries.find(e=>e.ch===m.ch&&e.id===key);
      const item=threads.get(key)||prior||{id:'p'+digest(key),root:key,owner:channels.get(m.ch)?.lead||m.a,ch:m.ch,title,created:m.at,ref:m.ref,log:[]};
      const refs=Array.isArray(m.refs)?m.refs.filter(ref=>typeof ref==='string'&&/^(asana|todoist|agenda|gmail|beeper):[\w.:!@$=+\/-]{1,300}$/.test(ref)).slice(0,10):[];
      if(refs.length)item.refs=[...new Set([...(item.refs||[]),...refs])].slice(0,10);
      if(prior) item.root=key;
      if(!m.ch){
        item.owner=known.has(m.a)?m.a:null;
        item.previous=item.owner?null:summary(m.n,80);
      }
      const locked=!!question(msg);
      Object.assign(item,{at:d?.completed_at||msg?.createdAt||m.at,delivery:m.id,locked,queued:st==='queued',
        stage:locked?'decision':failed(st)?'failed':st==='completed'?
          (asks(ans)?'decision':m.ch||!ans?'wait':'done'):terminal(st)?'cancelled':'active',
        next:locked?(promptTitle(msg)||'Responder no OpenBot'):failed(st)?'Conferir o erro e retomar':currentStep(msg)||
          (st==='queued'?'Na fila':st==='completed'&&m.ch?'Aguardar resultado do canal':st==='completed'&&!ans?'Aguardar resposta confirmada':'')});
      item.log.push({at:m.at,text:String(m.q||'').split('\n\n---\n')[0].slice(0,12000)});
      if(ans||m.err)item.log.push({at:item.at,agent:m.a,previous:item.previous,text:String(ans||m.err).slice(0,12000)});
      // O recibo do intermediário não encerra o pedido. Só associar um texto integral, único e próximo no tempo.
      if(m.ch){
        const matches=entries.filter(e=>e!==item&&e.ch===m.ch&&requests.get(e)===String(m.q||'').trim()&&
          Math.abs(Date.parse(e.created)-Date.parse(m.at))<3600e3);
        if(matches.length===1){
          item.relay=false;
          const task=matches[0];
          entries.splice(entries.indexOf(task),1);
          requests.delete(task);
          for(const [id,entry] of linkedDeliveries) if(entry===task)linkedDeliveries.set(id,item);
          item.log.push(...task.log.slice(1));
          for(const k of ['owner','actor','stage','next','at','locked','queued','steps'])item[k]=task[k];
        }else{
          item.actor=m.a;
          item.relay=true;
        }
      }
      threads.set(key,item);
      linkedDeliveries.set(m.id,item);
    }
    for(const item of threads.values())if(!entries.includes(item))entries.push(item);
    for(const t of live){
      if(linkedTurns.has(t.turn_id))continue;
      const msg=prompts.get(t.turn_id), locked=!!question(msg);
      entries.push({id:'t'+digest(t.turn_id),owner:t.agent_id,stage:locked?'decision':'active',locked,
        title:locked?(promptTitle(msg)||'Decisão no OpenBot'):currentStep(msg)||'Execução no OpenBot',
        next:locked?'Responder na conversa original':'Acompanhar no OpenBot',at:msg?.createdAt||t.started_at,log:[],live:true});
    }
    const waits=read('SELECT wait_id,agent_id,request_delivery_id,note,created_at FROM agent_waits WHERE woken_at IS NULL');
    const missions=readMissions(missionsFile), used=new Set();
    function waiting(m,w){
      if(w) used.add(w.wait_id);
      const ref=linkedDeliveries.get(w?.request_delivery_id);
      const due=deadline(m?.prazo), next=summary(m?.proximo||w?.note)||'Aguardar retorno';
      if(ref){
        if(!['failed','decision'].includes(ref.stage))Object.assign(ref,{stage:'wait',next,due});
        return;
      }
      entries.push({id:m?missionId(m):'w'+digest(w.wait_id),mission:m&&digest(JSON.stringify(m)),
        canAbort:!!m&&!w&&validMission(m),
        title:summary(m?.objetivo)||'Espera no OpenBot',stage:'wait',owner:w?.agent_id||null,
        at:w?.created_at||null,due,next,log:[]});
    }
    for(const m of missions||[]){
      if(m.status==='aberta')waiting(m,waits.find(w=>w.wait_id===m.espera));
      else if(m.status==='cancelada'&&Number.isFinite(Date.parse(m.abortadaEm))){
        entries.push({id:'h'+digest(missionId(m)+m.abortadaEm),stage:'cancelled',aborted:true,
          title:summary(m.objetivo),at:m.abortadaEm,next:'Acompanhamento encerrado pelo painel.',log:[]});
      }
    }
    for(const w of waits)if(!used.has(w.wait_id))waiting(null,w);
    return {at:new Date(now).toISOString(),missions:!!missions,groups,entries:entries.map(({mission,...e})=>{
      const mark=marks[e.id]||{};
      const canDisable=!e.locked&&!e.live&&!terminal(e.stage);
      // Preservar as revisões existentes. Uma mudança na origem devolve o pedido à fila.
      const fields=[e.stage,e.at,e.delivery,e.log,mark.review,mark.follow];
      if(canDisable)fields.push(mission,e.title,e.next,e.due,e.owner,e.actor,e.steps,e.queued);
      const current=digest(JSON.stringify(fields));
      const inactive=canDisable&&mark.inactive===current;
      const version=inactive?digest(current+'-off'):current;
      const review=mark.review||e.due||dateBR(Date.parse(e.created||e.at)+864e5||now);
      return {...e,version,review,canDisable,inactive,follow:e.owner?null:mark.follow||null,reviewed:e.stage==='done'&&mark.checked===version};
    })};
  } finally { db.close(); }
}

const missionId=m=>'w'+digest(m.espera||JSON.stringify([m.chatID,m.objetivo]));
const validMission=m=>!!m.chatID&&!!m.objetivo&&Array.isArray(m.historico);
const conflict=[409,{error:'Pedido atualizado. Confira antes de salvar.'}];

// Mesmo bloqueio do comando missao. A fila é relida sob a trava, antes de qualquer escrita.
function abortMission(id,version,queue,file){
  const lock=join(dirname(file),'.missoes.trava.d');
  try{mkdirSync(lock,{mode:0o700})}
  catch{return [503,{error:'Não consegui reservar a missão. Tente novamente.'}]}
  const tmp=file+'.'+randomUUID()+'.tmp';
  try{
    const all=readMissions(file);
    if(!all)return [503,{error:'Missões indisponíveis.'}];
    const matches=all.filter(m=>m.status==='aberta'&&missionId(m)===id);
    const rows=queue().entries.filter(x=>x.id===id);
    if(matches.length!==1||rows.length!==1||rows[0].version!==version)return conflict;
    const m=matches[0];
    if(!rows[0].canAbort||rows[0].inactive||!validMission(m))return [400,{error:'Missão indisponível para interrupção.'}];
    const now=Date.now();
    m.historico.push(dateBR(now)+': abortada pelo Personal OS');
    Object.assign(m,{status:'cancelada',estado:'Abortada',proximo:'',abortadaEm:new Date(now).toISOString()});
    writeFileSync(tmp,JSON.stringify(all,null,2)+'\n',{flag:'wx',mode:0o600});
    renameSync(tmp,file);
    return [200,{ok:true,result:{aborted:true}}];
  } finally {
    try{unlinkSync(tmp)}catch{}
    rmdirSync(lock);
  }
}

export function updateQueue(body,queue,bank,file=missionsPath){
  const invalid=[400,{error:'Ação inválida para este pedido.'}];
  if(!body||typeof body.id!=='string'||typeof body.version!=='string'||Object.keys(body).length!==3)return invalid;
  const {id,version,checked,review,follow,inactive,abort}=body;
  if(abort===true)return file?abortMission(id,version,queue,file):[503,{error:'Missões indisponíveis.'}];
  const rows=queue().entries.filter(x=>x.id===id);
  if(rows.length!==1||rows[0].version!==version)return conflict;
  const row=rows[0],mark=bank.equipe('marca')[id]||{};
  if(typeof inactive==='boolean'&&row.canDisable&&inactive!==row.inactive)mark.inactive=inactive?version:null;
  else if(row.inactive||row.stage==='cancelled')return invalid;
  else if(typeof checked==='boolean'&&row.stage==='done')mark.checked=checked?version:null;
  else if(!row.owner&&row.stage==='wait'&&typeof follow==='string'&&(!follow||/^agent-[a-f0-9-]{36}$/i.test(follow)))mark.follow=follow;
  else if(typeof review==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(review)&&Number.isFinite(Date.parse(review))&&new Date(review).toISOString().startsWith(review))mark.review=review;
  else return invalid;
  bank.equipeSet('marca',id,mark);
  return [200,{ok:true,result:mark}];
}
