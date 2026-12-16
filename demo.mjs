// Demonstração do Personal OS sem nenhuma conta: serve o index.html com dados inventados.
// Uso: node demo.mjs  →  http://127.0.0.1:8090/   (porta: DEMO_PORT). Ações respondem "ok" e não gravam nada.
import http from 'node:http';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
// O mesmo mini banco do painel, em memória, com os dados fictícios (busca local, relacionados e diário).
import {abrir as abrirBanco, chaveDe} from './banco.mjs';

const PORT = Number(process.env.DEMO_PORT || 8090);
const TZ = 'America/Sao_Paulo', OFF = '-03:00';
const FOTO = readFileSync(new URL('./docs/img/01-painel.webp', import.meta.url));
const PAGE = readFileSync(new URL('./index.html', import.meta.url), 'utf8');
const FIG = JSON.parse(readFileSync(new URL('./demo/figuras.json', import.meta.url), 'utf8'));

const dia = (n = 0) => new Intl.DateTimeFormat('en-CA', {timeZone: TZ}).format(new Date(Date.now() + n * 864e5));
const hora = (n, hm) => `${dia(n)}T${hm}:00${OFF}`;
const hoje = dia(), dow = (new Date(hoje + 'T12:00:00Z').getUTCDay() + 6) % 7, seg = dia(-dow);
// DEMO_AGORA=10:20 fixa o "agora" das mensagens (para prints); sem ele, vale a hora real.
const AGORA = process.env.DEMO_AGORA ? Date.parse(`${hoje}T${process.env.DEMO_AGORA}:00${OFF}`) : Date.now();
const minAtras = m => new Date(AGORA - m * 6e4).toISOString();

// Agenda: conta "trabalho" = Trabalho, "pessoal" = Pessoal (as mesmas chaves do exemplo.env)
let n = 0;
const ev = (d, ini, fim, title, account = 'trabalho', x = {}) => ({id: 'ev' + ++n, account, title, start: ini ? hora(d, ini) : dia(d), end: fim ? hora(d, fim) : dia(d + 1),
  allDay: !ini, link: 'https://calendar.google.com/', location: null, organizer: 'voce@empresa.com', mine: true, attendees: 0, ...x});
const agenda = [
  ev(0, '08:00', '08:30', 'Reunião rápida da equipe', 'trabalho', {attendees: 6}),
  ev(0, '09:30', '11:00', 'Revisão do planejamento do trimestre', 'trabalho', {location: 'Sala 2', attendees: 4}),
  ev(0, '12:30', '13:30', 'Almoço com Marina', 'pessoal', {location: 'Café Jardim'}),
  ev(0, '15:00', '15:45', 'Chamada com fornecedor de uniformes', 'trabalho', {mine: false, organizer: 'vendas@fornecedor.com', attendees: 3, response: 'needsAction'}),
  ev(0, '18:30', '19:30', 'Academia', 'pessoal'),
  ev(1, '08:00', '09:00', 'Conselho de classe', 'trabalho', {attendees: 12, mine: false, response: 'accepted'}),
  ev(1, '14:00', '15:30', 'Entrevista: coordenação', 'trabalho', {attendees: 3}),
  ev(1, '20:00', '21:00', 'Jantar em família', 'pessoal'),
  ev(2, null, null, 'Feira de ciências', 'trabalho'),
  ev(2, '10:00', '11:00', 'Dentista', 'pessoal', {location: 'Clínica Sorriso'}),
  ev(3, '09:00', '10:30', 'Workshop de IA para professores', 'trabalho', {attendees: 18}),
  ev(3, '16:00', '17:00', 'Mentoria semanal', 'pessoal'),
  ev(4, '11:00', '12:00', 'Fechamento do mês', 'trabalho', {attendees: 5}),
  ev(-1, '10:00', '11:00', 'Planejamento de conteúdo', 'trabalho'),
  ev(-2, '15:00', '16:00', 'Visita à obra da quadra', 'trabalho'),
  ev(6, null, null, 'Aniversário da Júlia', 'pessoal'),
];

const asana = [
  ['Aprovar o layout novo da página de matrículas', -2, 'Lançamento do site', 3],
  ['Revisar contrato do transporte escolar', -1, 'Operações', 0],
  ['Enviar pauta do conselho de classe', 0, 'Coordenação', 2],
  ['Fechar orçamento da formatura', 0, 'Eventos', 4],
  ['Publicar o calendário de provas', 0, 'Coordenação', 0],
  ['Checklist da feira de ciências', 1, 'Eventos', 6],
  ['Atualizar fotos da equipe no site', 2, 'Lançamento do site', 1],
  ['Relatório de inadimplência', 3, 'Financeiro', 0],
  ['Plano de formação dos professores 2027', 6, 'Coordenação', 5],
  ['Ideias para a campanha de rematrícula', null, 'Marketing', 0],
].map(([title, d, project, subtasks], i) => ({id: 'as' + i, title, due: d === null ? null : dia(d), dueTime: null, project, subtasks, modified: minAtras(i * 37), link: 'https://app.asana.com/'}));

const PROJ = [{id: 'p0', name: 'Inbox', color: 'grey', inbox: true}, {id: 'p1', name: '🎯 Pessoal', color: 'red'}, {id: 'p2', name: '💼 Trabalho', color: 'blue'}, {id: 'p3', name: '🏠 Casa', color: 'green'}];
const todoist = [
  ['Pagar o IPVA', -1, 'p3', 4], ['Ligar para o contador', 0, 'p2', 3, '10:00'], ['Comprar presente da Júlia', 0, 'p1', 2],
  ['Ler 20 páginas', 0, 'p1', 1, null, true], ['Responder a proposta da agência', 0, 'p2', 4], ['Agendar revisão do carro', 1, 'p3', 2],
  ['Separar documentos do financiamento', 1, 'p3', 3], ['Preparar a aula de sábado', 2, 'p2', 2], ['Trocar o filtro de água', 4, 'p3', 1],
  ['Planejar férias de janeiro', 7, 'p1', 2], ['Ideia: newsletter mensal para os pais', null, 'p0', 1], ['Ver curso de fotografia', null, 'p1', 1],
].map(([title, d, pid, priority, t, recurring], i) => ({id: 'td' + i, title, description: '', due: d === null ? null : dia(d), dueTime: t ? `${dia(d)}T${t}:00` : null,
  dueString: recurring ? 'todo dia' : null, recurring: !!recurring, priority, labels: [], projectId: pid, project: PROJ.find(p => p.id === pid).name, order: i, link: 'https://todoist.com/'}));

const mail = (i, from, subject, snippet, min, x = {}) => ({id: 'm' + i, threadId: 't' + i, from, to: '<voce@empresa.com>', subject, snippet, date: AGORA - min * 6e4,
  unread: false, starred: false, important: false, inbox: true, ...x});
const gmail = {accounts: {trabalho: {label: 'Trabalho', email: 'voce@empresa.com'}, pessoal: {label: 'Pessoal', email: 'voce@gmail.com'}}, inbox: {
  trabalho: [
    mail(1, '"Ana Souza" <ana@empresa.com>', 'Pauta do conselho de classe', 'Segue a pauta para quinta. Consegue incluir o ponto sobre recuperação paralela?', 12, {unread: true, important: true}),
    mail(2, '"Financeiro" <financeiro@empresa.com>', 'Orçamento da formatura: 3 propostas', 'Recebemos as três propostas. A mais barata não inclui o buffet, veja a planilha anexa.', 48, {unread: true}),
    mail(3, '"Carlos Lima" <carlos@fornecedor.com>', 'Confirmação: chamada às 15h', 'Confirmado para hoje às 15h. Vou mostrar as amostras dos novos uniformes.', 95),
    mail(4, '"Secretaria" <secretaria@empresa.com>', 'Matrículas: 42 novas esta semana', 'Resumo semanal das matrículas por série, com comparação ao ano passado.', 180, {starred: true}),
    mail(5, '"TI" <ti@empresa.com>', 'Manutenção do Wi-Fi no sábado', 'A rede ficará fora do ar das 8h às 12h para troca dos pontos de acesso.', 420)],
  pessoal: [
    mail(6, '"Marina" <marina@exemplo.com>', 'Almoço hoje?', 'Pode ser no Café Jardim às 12h30? Levo os rascunhos do projeto.', 25, {unread: true}),
    mail(7, '"Banco Exemplo" <avisos@banco.exemplo>', 'Sua fatura fechou', 'A fatura de dezembro já está disponível no app.', 130, {unread: true}),
    mail(8, '"Livraria Online" <pedidos@livraria.exemplo>', 'Seu pedido saiu para entrega', 'O pedido #48213 chega hoje até as 18h.', 300),
    mail(9, '"Newsletter Design" <news@design.exemplo>', '10 painéis bonitos para inspirar', 'Uma seleção de interfaces calmas, com muito respiro e tipografia clara.', 900),
    mail(10, '"Pedro" <pedro@exemplo.com>', 'Fotos da viagem', 'Subi as fotos no álbum compartilhado, dá uma olhada quando puder.', 1500)]}};

const chat = (i, title, network, type, unread, preview, min, x = {}) => ({id: 'c' + i, title, network, type, unread, muted: false, pinned: false, archived: false,
  last: minAtras(min), preview: {sender: type === 'group' ? preview[0] : title, text: preview[1]}, ...x});
const beeper = [
  chat(1, 'Marina Alves', 'WhatsApp', 'single', 2, ['Marina', 'Chego em 10 min 🙂'], 3, {pinned: true}),
  chat(2, 'Coordenação', 'WhatsApp', 'group', 5, ['Ana', 'Pessoal, a pauta de quinta está no e-mail'], 9),
  chat(3, 'Família', 'WhatsApp', 'group', 0, ['Mãe', 'Domingo almoço aqui?'], 40),
  chat(4, 'Pedro Costa', 'Telegram', 'single', 1, ['Pedro', 'Viu as fotos?'], 64),
  chat(5, 'Equipe do site', 'Telegram', 'group', 0, ['Rafa', 'Subi a versão nova na prévia'], 120),
  chat(6, 'Júlia', 'Instagram', 'single', 0, ['Júlia', 'Obrigada!! ❤️'], 300),
  chat(7, 'Fornecedor de uniformes', 'WhatsApp', 'single', 0, ['Carlos', 'Amostras separadas para hoje'], 520),
  chat(8, 'Pais do 5º ano', 'WhatsApp', 'group', 12, ['Patrícia', 'A feira começa que horas?'], 30, {muted: true}),
];

const habitos = [['Beber 2 L de água', '#2E86DE', 'completed', 12], ['Meditar 10 min', '#8E44AD', 'completed', 5], ['Ler', '#E0861D', 'inprogress', 3],
  ['Treinar', '#27AE60', 'inprogress', 2], ['Sem tela depois das 22h', '#C0392B', 'inprogress', 0]]
  .map(([name, color, status, streak], i) => ({id: 'h' + i, name, status, color, type: 'good', streak, cur: status === 'completed' ? 1 : 0, target: 1, unit: 'rep', period: 'daily'}));

const AG = [['carteiro', 'Carteiro', 'E-mail: tria, responde e arquiva'], ['mensageiro', 'Mensageiro', 'WhatsApp e Telegram'], ['gestor', 'Gestor de Projetos', 'Projetos e prazos no Asana'],
  ['assistente', 'Assistente Executivo', 'Agenda e tarefas do dia'], ['maestro', 'Maestro', 'Orquestrador'], ['dev', 'DEV', 'Código e servidor'], ['designer', 'Designer de Sites', 'Interface'],
  ['arte', 'Diretor de Arte', 'Imagens e peças'], ['coach', 'Coach', 'Hábitos e foco'], ['revisor', 'Revisor de Telas', 'Confere telas'], ['testador', 'Testador', 'Testes ponta a ponta'], ['video', 'Videomaker', 'Vídeos curtos']]
  .filter(([k]) => FIG[k]).map(([k, name, title]) => ({id: 'demo-' + k, name, title, hue: FIG[k].hue, auto: true, av: 'demo'}));
const canais = [{id: 'ch1', name: 'Personal OS', title: 'Painel único', lead: 'DEV', members: 5}, {id: 'ch2', name: 'Site novo', title: 'Lançamento do site', lead: 'DEV', members: 4}];
const ag = k => AG.find(a => a.id === 'demo-' + k);
const state = {agentes: [
  {a: ag('carteiro')?.id, n: 'Carteiro', q: 'Arquive os e-mails inúteis da caixa de entrada.', at: minAtras(50), id: randomUUID(), st: 'completed', pos: 0, err: null,
    ans: 'Encontrei **7 e-mails** de propaganda e avisos automáticos:\n- 4 newsletters\n- 2 promoções\n- 1 aviso de entrega já recebido\n\nArquivei os 7. Nada importante ficou de fora.'},
  {a: ag('assistente')?.id, n: 'Assistente Executivo', q: 'Passe os eventos de hoje depois das 17h para amanhã.', at: minAtras(20), id: randomUUID(), st: 'completed', pos: 0, err: null,
    ans: 'Movi **Academia** para amanhã às 18h30. O resto da tarde ficou como estava.'},
].filter(x => x.a)};
// Pedidos presos a itens, para mostrar o agente pousado no item. Estes ficam parados no estado indicado.
const FIXO = new Map();
const preso = (k, ref, about, q, st, ans = null, pos = 0) => { const id = randomUUID(); if (st !== 'completed') FIXO.set(id, {status: st, position: pos});
  return {a: ag(k)?.id, n: ag(k)?.name, q, at: minAtras(st === 'completed' ? 6 : 2), id, st, pos, err: null, ans, ref, about}; };
state.agentes.push(...[
  preso('carteiro', 'gmail:trabalho:' + gmail.inbox.trabalho[0].threadId, 'Sobre o e-mail: "Pauta do conselho de classe"', 'Responda a Ana dizendo que incluo o ponto na pauta.', 'completed',
    'PRECISO DE VOCÊ: incluo a recuperação paralela como item 3 ou como último ponto da pauta?'),
  preso('mensageiro', 'beeper:' + beeper[2].id, 'Sobre a conversa do Beeper: "Família"', 'Confirme o almoço de domingo e pergunte o horário.', 'running'),
  preso('assistente', 'todoist:' + todoist[1].id, 'Sobre a tarefa do Todoist: "Ligar para o contador"', 'Veja se dá para resolver por e-mail em vez de ligar.', 'running'),
  preso('gestor', 'asana:' + asana[0].id, 'Sobre a tarefa do Asana: "Aprovar o layout novo da página de matrículas"', 'Cobre a versão final do layout.', 'completed',
    'Pronto: comentei na tarefa pedindo a versão final até amanhã às 12h.'),
  preso('assistente', 'agenda:' + agenda[1].id, 'Sobre o evento da agenda: "Revisão do planejamento do trimestre"', 'Monte uma pauta curta para esta reunião.', 'queued', null, 2),
].filter(x => x.a));

const automacoes = {rotinas: {ok: true, data: {coletadoEm: new Date().toISOString(), agentes: AG.map(a => ({id: a.id, nome: a.name})), rotinas: [
  {agenteId: ag('carteiro')?.id, agente: 'Carteiro', id: 'r1', nome: 'Triagem da caixa de entrada', tipo: 'agenda', ativa: true, fuso: TZ, agenda: {kind: 'daily', time: '07:00'}, proxima: hora(1, '07:00'), ultima: {em: hora(0, '07:00'), status: 'ok'}},
  {agenteId: ag('assistente')?.id, agente: 'Assistente Executivo', id: 'r2', nome: 'Resumo do dia', tipo: 'agenda', ativa: true, fuso: TZ, agenda: {kind: 'daily', time: '06:30'}, proxima: hora(1, '06:30'), ultima: {em: hora(0, '06:30'), status: 'ok'}},
  {agenteId: ag('coach')?.id, agente: 'Coach', id: 'r3', nome: 'Check-in da noite', tipo: 'agenda', ativa: false, fuso: TZ, agenda: {kind: 'daily', time: '21:30'}, proxima: null, ultima: null}]}},
  timers: {ok: true, data: []}, vigias: {ok: true, data: []}, at: new Date().toISOString()};

const teamQueue = () => ({
  at: new Date().toISOString(),
  missions: true,
  groups: canais,
  entries: [
    {id: 'demo-team-request', version: '1', stage: 'active', owner: ag('gestor')?.id, title: 'Conferir materiais do evento',
      at: minAtras(15), review: dia(1), next: 'Revisar a lista de materiais', log: []},
    {id: 'demo-team-wait', version: '1', stage: 'wait', owner: ag('assistente')?.id, title: 'Aguardar lista de convidados',
      at: minAtras(42), review: dia(1), next: 'Aguardar resposta', log: []},
  ],
});
const pwaFiles = new Map([
  ['/offline.js', 'text/javascript; charset=utf-8'],
  ['/manifest.webmanifest', 'application/manifest+json'],
  ...['apple-touch-icon', 'icon-192', 'icon-512', 'icon-mask-512'].map(name => ['/' + name + '.png', 'image/png']),
]);
const wrap = data => ({ok: true, data, ms: 3, age: 0});
const BANCO = abrirBanco(':memory:');
const all = () => ({agentes: wrap(AG), canais: wrap(canais), habitos: wrap(habitos), agenda: wrap(agenda), asana: wrap(asana), todoist: wrap(todoist), gmail: wrap(gmail),
  beeper: wrap(beeper), projects: PROJ, state, at: new Date().toISOString(), today: hoje, weekStart: seg});

const respostas = new Map();
const RESP = 'Feito. Aqui o agente responderia de verdade; nesta demonstração a resposta é fixa.';
const detail = {
  thread: ({id}) => { const m = [...gmail.inbox.trabalho, ...gmail.inbox.pessoal].find(x => x.threadId === id) || {};
    return {messages: [{headers: {from: m.from, to: 'voce@empresa.com', date: new Date(m.date || Date.now()).toUTCString(), subject: m.subject},
      snippet: m.snippet, body: `${m.snippet}\n\nAbraço,\n${String(m.from || '').replace(/"|<.*>/g, '').trim()}`}]}; },
  event: ({id}) => { const e = agenda.find(x => x.id === id) || {}; return {summary: e.title, htmlLink: e.link, description: 'Evento de demonstração.',
    attendees: e.attendees ? [{email: 'ana@empresa.com', displayName: 'Ana Souza', responseStatus: 'accepted'}, {email: 'carlos@empresa.com', displayName: 'Carlos Lima', responseStatus: 'tentative'}, {email: 'voce@empresa.com', self: true, responseStatus: e.response || 'accepted'}] : []}; },
  asana: ({id}) => { const t = asana.find(x => x.id === id) || {}; return {...t, notes: 'Tarefa de demonstração: aqui aparecem as notas do Asana. Combinar com @Ana Souza a versão final.', notesMentions: [{id: '2000000001', name: 'Ana Souza'}], assignee: 'Você', assigneeId: '2000000000', followers: ['Ana Souza'], people: [{id: '2000000001', name: 'Ana Souza'}], tags: ['prioridade'],
    projects: [{id: '3000000001', name: t.project, color: 'light-teal', section: 'Esta semana', sectionId: '4000000002'}], fields: [{name: 'Status', value: 'Em andamento'}], deps: [], blocks: [],
    subtasks: Array.from({length: t.subtasks || 0}, (_, i) => ({id: id + 's' + i, title: `Etapa ${i + 1}`, done: i === 0, due: i === 1 ? new Date().toISOString().slice(0, 10) : i === 2 ? '2026-01-05' : null})),
    comments: [{id: 'k1', author: 'Ana Souza', at: minAtras(200), text: 'Deixei os arquivos na pasta do projeto, @Você pode conferir?', mentions: ['Você']}, {id: 'k2', author: 'Ana Souza', at: minAtras(90), text: 'https://app.asana.com/app/asana/-/get_asset?asset_id=1000000001'}], history: [], files: [{id: '1000000001', asana: true, name: 'captura-tela.webp', size: 48000}, {id: '1000000002', asana: true, name: 'Proposta-demo.pdf', size: 1200}]}; },
  asanasecoes: () => [{id: '4000000001', name: 'A fazer'}, {id: '4000000002', name: 'Esta semana'}, {id: '4000000003', name: 'Em revisão'}, {id: '4000000004', name: 'Feito'}],
  asanabusca: ({q = ''}) => [...asana.filter(t => t.title.toLowerCase().includes(q.toLowerCase())), ...[{id: 'as90', title: 'Revisar contrato do fornecedor de uniformes', project: 'Compras', who: 'Ana Souza'}, {id: 'as91', title: 'Contrato de manutenção do ar-condicionado', project: 'Operações', who: 'Carlos Lima', done: true}].filter(t => t.title.toLowerCase().includes(q.toLowerCase()))],
  asanapessoas: ({q = ''}) => { const n = s => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    return [['2000000001', 'Ana Souza'], ['2000000002', 'Bruno Costa'], ['2000000003', 'Carla Mendes'], ['2000000004', 'Diego Alves']].map(([id, name]) => ({id, name})).filter(p => n(p.name).split(' ').some(w => w.startsWith(n(q)))); },
  todoist: ({id}) => { const t = todoist.find(x => x.id === id) || {}; return {...t, due: t.due && {date: t.due, string: t.dueString, is_recurring: t.recurring}, labels: id === 'td1' ? ['ligações', 'financeiro'] : t.labels,
    description: id === 'td1' ? 'Confirmar o envio do informe de rendimentos e perguntar sobre o carnê-leão.\nPortal: https://exemplo.com/contador' : t.description,
    comments: id === 'td1' ? [{at: new Date(Date.now() - 864e5).toISOString(), text: 'Ele pediu para ligar depois das 10h.'}, {at: new Date(Date.now() - 36e5).toISOString(), text: 'Separei os comprovantes na pasta do Drive.'}] : []}; },
  chat: ({id}) => { const c = beeper.find(x => x.id === id) || {title: ''}; const p = c.preview?.sender || c.title;
    // Júlia: conversa mesclada (WhatsApp + Instagram), para mostrar a rede de cada mensagem e o "enviar por"
    const M = c.title === 'Júlia' ? [{id: 'c6w', network: 'WhatsApp'}, {id: 'c6i', network: 'Instagram'}] : null, V = ['c6w', 'c6w', 'c6i', 'c6i'];
    return {people: [{id: 'u1', name: p}], ...(M && {merge: M}), msgs: [
      {id: 'x1', sender: p, senderId: 'u1', mine: false, text: 'Oi! Tudo certo para hoje?', type: 'TEXT', time: minAtras(30), key: '1', reply: null, att: [], reacts: [{k: '👍', who: ['Você'], mine: true}]},
      {id: 'x2', sender: 'Você', senderId: 'me', mine: true, text: 'Tudo certo, confirmado 👍', type: 'TEXT', time: minAtras(25), key: '2', reply: null, att: [], reacts: [{k: '❤️', who: [p, 'Ana'], mine: false}, {k: '😂', who: [p], mine: false}]},
      {id: 'x3', sender: p, senderId: 'u1', mine: false, text: c.preview?.text || '', type: 'TEXT', time: c.last, key: '3', reply: null, att: []},
      {id: 'x4', sender: p, senderId: 'u1', mine: false, text: '', type: 'FILE', time: c.last, key: '4', reply: null, att: [{kind: 'img', u: 'mxc://demo/foto1', mime: 'image/webp', name: 'foto.webp', w: 1200, h: 750, size: 48000}, {kind: 'file', u: 'mxc://demo/pdf1', mime: 'application/pdf', name: 'Orcamento-demo.pdf', size: 1200}]}].map((m, i) => M ? {...m, via: V[i]} : m)}; },
  agente: ({id}) => { const f = FIXO.get(id); if (f) return {...f, answer: null, error: null};
    const r = respostas.get(id), t = r ? Date.now() - r.t : 1e9;
    return t < 3000 ? {status: 'queued', answer: null, error: null} : t < 12000 ? {status: 'running', answer: null, error: null}
      : {status: 'completed', answer: /consulta|marcar|hor[aá]rio/i.test(r?.q || '') ? 'PRECISO DE VOCÊ: achei dois horários, dia 14 às 15h ou dia 16 às 9h. Qual eu confirmo?' : RESP, error: null}; },
  buscalocal: ({q}) => BANCO.buscar(q),
  relacionados: ({chave}) => BANCO.relacionados(chave),
  diario: ({dias = 1}) => BANCO.diario(new Date(Date.now() - Number(dias) * 864e5).toISOString()),
  search: ({q}) => { const low = String(q || '').toLowerCase(), has = s => String(s || '').toLowerCase().includes(low);
    return {asana: wrap(detail.asanabusca({q})), todoist: wrap(todoist.filter(t => has(t.title))), agenda: wrap(agenda.filter(e => has(e.title))),
      gmail: wrap({accounts: gmail.accounts, inbox: {trabalho: gmail.inbox.trabalho.filter(m => has(m.subject)), pessoal: gmail.inbox.pessoal.filter(m => has(m.subject))}}), beeper: wrap([]), local: BANCO.buscar(q)}; },
};

// PDF de uma página com texto fictício, para o visualizador.
const PDF = (() => {
  const txt = 'BT /F1 28 Tf 72 720 Td (Documento de demonstracao) Tj 0 -40 Td /F1 16 Tf (Dados ficticios do Personal OS.) Tj ET';
  const objs = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources<</Font<</F1 4 0 R>>>>/Contents 5 0 R>>',
    '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>', `<</Length ${txt.length}>>\nstream\n${txt}\nendstream`];
  let out = '%PDF-1.4\n'; const off = [];
  objs.forEach((o, i) => { off.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + off.map(n => String(n).padStart(10, '0') + ' 00000 n \n').join('') + `trailer\n<</Size ${objs.length + 1}/Root 1 0 R>>\nstartxref\n${x}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
})();
const CSP = "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:";
const send = (res, status, body, type = 'application/json; charset=utf-8') => {
  res.writeHead(status, {'Content-Type': type, 'Cache-Control': 'no-store', 'Content-Security-Policy': CSP});
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
};
const body = req => new Promise(ok => { let s = ''; req.on('data', c => s += c); req.on('end', () => { try { ok(JSON.parse(s || '{}')); } catch { ok({}); } }); });

// Banco da demonstração: o que está nas colunas, mais um pouco de passado (concluídas, evento antigo, resposta de agente) e um dia de ações.
BANCO.indexar('asana', [...asana, {id: 'as80', title: 'Enviar convite da reunião de pais', project: 'Coordenação', due: dia(-9), done: true}]);
BANCO.indexar('todoist', todoist); BANCO.indexar('gmail', gmail); BANCO.indexar('beeper', beeper);
BANCO.indexar('agenda', [...agenda, {id: 'ev-antigo', account: 'trabalho', title: 'Reunião de pais (novembro)', start: dia(-22) + 'T19:00:00-03:00', end: dia(-22) + 'T20:30:00-03:00', allDay: false, location: 'Auditório'}]);
BANCO.detalhe('asana:' + asana[0].id, 'Combinar com Ana Souza a versão final. Comentário: o banner da matrícula precisa do selo novo.', 'Ana Souza');
BANCO.novo('agente:demo-r1', 'agente', 'Resumir as propostas da formatura', 'Assistente', {agentId: AG[0]?.id, id: 'demo-r1'}, 'A proposta mais barata não inclui fotos; a do meio tem o melhor custo-benefício.');
BANCO.ligar('asana:' + asana[0].id, 'beeper:' + beeper[1].id, 'anexo');
BANCO.ligar('asana:' + asana[0].id, 'agente:demo-r1', 'pedido');
BANCO.registrar('asana/complete', {id: 'as80'}); BANCO.registrar('gmail/archive', {account: 'pessoal', threadId: gmail.inbox.pessoal[0]?.threadId});
beeper[1].remind = new Date(Date.now() + 864e5).toISOString().slice(0, 13) + ':00:00.000Z';
BANCO.registrar('asana/comment', {id: asana[0].id}); BANCO.registrar('beeper/pin', {id: beeper[0].id});
http.createServer(async (req, res) => {
  // /c/<chave>/… é o endereço do cartão do chat; na demonstração qualquer chave serve.
  const url = new URL(req.url.replace(/^\/c\/[^/]+/, '') || '/', 'http://x'), p = Object.fromEntries(url.searchParams), path = url.pathname.replace(/^\/api\//, '');
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (url.pathname === '/') return send(res, 200, PAGE, 'text/html; charset=utf-8');
  if (req.method === 'GET' && pwaFiles.has(url.pathname)) {
    return send(res, 200, readFileSync(new URL('./pwa' + url.pathname, import.meta.url)), pwaFiles.get(url.pathname));
  }
  if (!url.pathname.startsWith('/api/')) return send(res, 404, {error: 'not found'});
  if (url.pathname === '/api/asanafile' && p.id === '1000000002' || url.pathname === '/api/media' && p.mime === 'application/pdf') { res.writeHead(200, {'Content-Type': 'application/pdf', 'Content-Disposition': 'inline'}); return res.end(PDF); }
  if (url.pathname === '/api/media') { res.writeHead(200, {'Content-Type': 'image/webp'}); return res.end(FOTO); }
  if (url.pathname === '/api/asanafile') { res.writeHead(200, {'Content-Type': 'image/webp'}); return res.end(FOTO); }
  if (req.method === 'POST') {
    const b = await body(req);
    if (path === 'state/set') { if (b.value === null) delete state[b.key]; else state[b.key] = b.value; return send(res, 200, {ok: true, result: state[b.key] ?? null}); }
    if (path === 'agente/enviar' || path === 'canal/enviar') { const id = randomUUID(); const agx = AG.find(a => a.id === b.agentId);
      BANCO.novo('agente:' + id, 'agente', String(b.text || '').split('\n')[0], agx?.name || 'agente', {agentId: b.agentId, id}); if (b.item) BANCO.ligar(b.item, 'agente:' + id, 'pedido'); BANCO.registrar(path, b, agx?.name || 'agente');
      respostas.set(id, {t: Date.now(), q: String(b.text || '').split('\n\n---\n')[0]}); return send(res, 200, {ok: true, result: {id, status: 'queued', position: 1, relay: ag('maestro') || AG[0]}}); }
    if (path === 'jornada/salvar') {
      state.jornada ??= {};
      if (b.value === null) delete state.jornada[b.key];
      else state.jornada[b.key] = {...b.value, at: new Date().toISOString()};
      return send(res, 200, {ok: true, result: state.jornada});
    }
    if (path === 'vinculo/ligar') { BANCO.ligar(b.a, b.b, 'manual'); return send(res, 200, {ok: true, result: null}); }
    if (path === 'vinculo/desligar') { BANCO.desligar(b.a, b.b); return send(res, 200, {ok: true, result: null}); }
    if (path === 'diario/desfazer') { try { const inv = BANCO.paraDesfazer(b.id); BANCO.marcarDesfeito(b.id, inv); return send(res, 200, {ok: true, result: {acao: inv.acao}}); } catch (e) { return send(res, 502, {error: e.message}); } }
    if (path === 'asana/attach' && b.de) BANCO.ligar('asana:' + b.id, b.de, 'anexo');
    if (path !== 'state/set') BANCO.registrar(path === 'asana/file' ? path : path, path === 'asana/file' ? {id: p.id} : b, b.title || b.subject || '');
    if (path === 'asana/file') return send(res, 200, {ok: true, result: {id: '10000000' + String(Date.now()).slice(-2), name: p.name}});
    if (path === 'asana/attach') return send(res, 200, {ok: true, result: {id: '1000000009', name: b.name}});
    if (path === 'asana/newsub') return send(res, 200, {ok: true, result: {id: 'sub' + Date.now(), name: b.title}});
    return send(res, 200, {ok: true, result: {}});
  }
  if (path === 'equipe/fila') return send(res, 200, teamQueue());
  if (path === 'calendarios') return send(res, 200, Object.keys(gmail.accounts).map(account => ({
    account, id: 'primary', name: gmail.accounts[account].label, primary: true,
  })));
  if (path === 'agavatar') { const f = FIG[String(p.id).replace('demo-', '')]; return f ? send(res, 200, f.svg, 'image/svg+xml') : send(res, 404, {error: 'figura'}); }
  if (path.startsWith('detail/') && detail[path.slice(7)]) return send(res, 200, detail[path.slice(7)](p));
  const r = {all, agenda: () => agenda, asana: () => asana, todoist: () => todoist, gmail: () => gmail, beeper: () => beeper, state: () => state, projects: () => PROJ,
    agentes: () => AG, canais: () => canais, habitos: () => habitos, automacoes: () => automacoes, resumo: () => ({emails: 4, mensagens: 3, tarefas: 9, agenda: 5, habitos: {feitos: 2, total: 5}})}[path];
  return r ? send(res, 200, r()) : send(res, 404, {error: 'demo'});
}).listen(PORT, '127.0.0.1', () => console.log(`Personal OS (demonstração) em http://127.0.0.1:${PORT}/`));
