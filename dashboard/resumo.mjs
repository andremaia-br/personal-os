// Resumo do Personal OS para um cartão do Dashboard do OpenBot (texto curto, só números e o próximo compromisso).
// Lê a API do próprio painel neste servidor; nada sai da máquina.
const j = await (await fetch((process.env.POS_URL || 'http://127.0.0.1:8091') + '/api/all', {signal: AbortSignal.timeout(20000)})).json();
const D = k => (j[k] && j[k].data !== undefined ? j[k].data : j[k]) || [];
const T = j.today, agora = Date.now();
const tarefas = [...D('asana'), ...D('todoist')];
const hoje = tarefas.filter(x => x.due === T).length, atrasadas = tarefas.filter(x => x.due && x.due < T).length;
const emails = Object.values(D('gmail').inbox || {}).flat().filter(m => m.unread).length;
const conversas = D('beeper').filter(c => c.unread && !c.muted && !c.archived).length;
const habitos = D('habitos'), feitos = habitos.filter(h => h.status === 'completed').length;
const prox = D('agenda').filter(e => !e.allDay && new Date(e.start).getTime() > agora).sort((a, b) => new Date(a.start) - new Date(b.start))[0];
const hora = d => new Date(d).toLocaleTimeString('pt-BR', {hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo'});
const dia = d => new Date(d).toLocaleDateString('sv-SE', {timeZone: 'America/Sao_Paulo'});
console.log([
  prox ? `Próximo: ${hora(prox.start)}${dia(prox.start) !== T ? ' (' + new Date(prox.start).toLocaleDateString('pt-BR', {weekday: 'short', timeZone: 'America/Sao_Paulo'}) + ')' : ''} · ${prox.title}` : 'Agenda livre',
  `Tarefas: ${hoje} para hoje${atrasadas ? ` · ${atrasadas} atrasadas` : ''}`,
  `E-mails não lidos: ${emails} · Conversas: ${conversas}`,
  habitos.length ? `Hábitos: ${feitos}/${habitos.length}` : '',
  'Abrir: ' + (process.env.POS_URL || 'http://127.0.0.1:8091') + '/',
].filter(Boolean).join('\n'));
