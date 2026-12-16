// Mini banco do Personal OS (SQLite que já vem no Node, nada a instalar).
// Guarda só títulos e trechos curtos do que o painel já lê, por 90 dias, para:
// busca instantânea (sem acento, inclui passado e concluídos), vínculos entre itens,
// diário de ações (com Desfazer que sobrevive ao recarregar), preferências e a última foto de cada coluna.
import {DatabaseSync} from 'node:sqlite';
import {chmodSync} from 'node:fs';

const DIAS = 90;
const corta = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const agora = () => new Date().toISOString();

// O que cada ação faz, em palavras, e qual ação a desfaz (só as de inverso exato).
const ROTULO = {
  'asana/complete': 'Concluiu', 'asana/reopen': 'Reabriu', 'asana/postpone': 'Adiou', 'asana/update': 'Editou', 'asana/create': 'Criou',
  'asana/comment': 'Comentou em', 'asana/comment-edit': 'Editou comentário em', 'asana/subtask': 'Marcou subtarefa', 'asana/newsub': 'Criou subtarefa em', 'asana/attach': 'Anexou em',
  'asana/comment-delete': 'Apagou comentário em',
  'asana/file': 'Anexou arquivo em', 'asana/notas': 'Editou as notas de', 'asana/secao': 'Mudou a seção de', 'asana/responsavel': 'Trocou o responsável de',
  'todoist/complete': 'Concluiu', 'todoist/reopen': 'Reabriu', 'todoist/postpone': 'Adiou', 'todoist/update': 'Editou', 'todoist/move': 'Moveu',
  'todoist/add': 'Criou', 'todoist/create': 'Criou', 'todoist/comment': 'Comentou em',
  'agenda/respond': 'Respondeu o convite', 'agenda/create': 'Criou o evento', 'agenda/update': 'Editou o evento', 'agenda/delete': 'Apagou o evento',
  'gmail/archive': 'Arquivou', 'gmail/unarchive': 'Voltou para a caixa', 'gmail/star': 'Marcou com estrela', 'gmail/unstar': 'Tirou a estrela de',
  'gmail/trash': 'Apagou', 'gmail/untrash': 'Recuperou', 'gmail/reply': 'Respondeu', 'gmail/draft': 'Salvou rascunho', 'gmail/send': 'Enviou o e-mail',
  'beeper/send': 'Mandou mensagem em', 'beeper/edit': 'Editou mensagem em', 'beeper/file': 'Mandou arquivo em', 'beeper/react': 'Reagiu em', 'beeper/archive': 'Arquivou a conversa',
  'beeper/unarchive': 'Desarquivou a conversa', 'beeper/pin': 'Fixou a conversa', 'beeper/unpin': 'Desafixou a conversa', 'beeper/mute': 'Silenciou', 'beeper/remind': 'Marcou lembrete em', 'beeper/unremind': 'Tirou o lembrete de', 'beeper/forward': 'Encaminhou para',
  'beeper/unmute': 'Tirou o silêncio de', 'habito/status': 'Hábito', 'habito/log': 'Registrou o hábito', 'agente/enviar': 'Pediu a', 'canal/enviar': 'Pediu ao canal',
  'diario/desfazer': 'Desfez',
};
const NAO_REGISTRA = new Set(['state/set', 'gmail/read', 'gmail/unread', 'beeper/read', 'beeper/unread', 'diario/desfazer']);
const INVERSO = {
  'asana/complete': 'asana/reopen', 'asana/reopen': 'asana/complete', 'todoist/complete': 'todoist/reopen', 'todoist/reopen': 'todoist/complete',
  'gmail/archive': 'gmail/unarchive', 'gmail/unarchive': 'gmail/archive', 'gmail/star': 'gmail/unstar', 'gmail/unstar': 'gmail/star',
  'gmail/trash': 'gmail/untrash', 'gmail/untrash': 'gmail/trash', 'beeper/archive': 'beeper/unarchive', 'beeper/unarchive': 'beeper/archive',
  'beeper/pin': 'beeper/unpin', 'beeper/unpin': 'beeper/pin', 'beeper/mute': 'beeper/unmute', 'beeper/unmute': 'beeper/mute', 'beeper/remind': 'beeper/unremind',
};
// Chave do item como a página usa (asana:ID, gmail:conta:fio, beeper:conversa, agenda:ID).
export function chaveDe(acao, b = {}) {
  const [fonte] = acao.split('/');
  if ((fonte === 'asana' || fonte === 'todoist') && b.id) return `${fonte}:${b.id}`;
  if (fonte === 'gmail' && b.account && b.threadId) return `gmail:${b.account}:${b.threadId}`;
  if (fonte === 'beeper' && b.id) return `beeper:${b.id}`;
  if (fonte === 'agenda' && b.id) return `agenda:${b.id}`;
  return null;
}

export function abrir(arquivo) {
  const db = new DatabaseSync(arquivo);
  if (arquivo !== ':memory:') try { chmodSync(arquivo, 0o600); } catch {}
  db.exec(`
    pragma journal_mode = wal; pragma synchronous = normal; pragma busy_timeout = 3000;
    create table if not exists itens(chave text primary key, fonte text not null, titulo text not null default '', texto text not null default '',
      extra text not null default '', quem text not null default '', quando text, feito integer not null default 0, dados text, visto text not null);
    create virtual table if not exists busca using fts5(titulo, texto, extra, quem, content='itens', content_rowid='rowid', tokenize="unicode61 remove_diacritics 2");
    create trigger if not exists itens_ai after insert on itens begin
      insert into busca(rowid, titulo, texto, extra, quem) values (new.rowid, new.titulo, new.texto, new.extra, new.quem); end;
    create trigger if not exists itens_ad after delete on itens begin
      insert into busca(busca, rowid, titulo, texto, extra, quem) values ('delete', old.rowid, old.titulo, old.texto, old.extra, old.quem); end;
    create trigger if not exists itens_au after update on itens
      when old.titulo is not new.titulo or old.texto is not new.texto or old.extra is not new.extra or old.quem is not new.quem begin
      insert into busca(busca, rowid, titulo, texto, extra, quem) values ('delete', old.rowid, old.titulo, old.texto, old.extra, old.quem);
      insert into busca(rowid, titulo, texto, extra, quem) values (new.rowid, new.titulo, new.texto, new.extra, new.quem); end;
    create table if not exists vinculos(a text not null, b text not null, tipo text not null, quando text not null, primary key (a, b));
    create index if not exists vinculos_b on vinculos(b);
    create table if not exists diario(id integer primary key, quando text not null, acao text not null, chave text, titulo text not null default '',
      detalhe text not null default '', desfazer text, desfeito integer not null default 0);
    create index if not exists diario_quando on diario(quando);
    create table if not exists kv(chave text primary key, valor text not null, quando text not null);`);

  const st = {
    up: db.prepare(`insert into itens(chave, fonte, titulo, texto, quem, quando, feito, dados, visto) values (?, ?, ?, ?, ?, ?, ?, ?, ?)
      on conflict(chave) do update set titulo = excluded.titulo, texto = excluded.texto, quem = case when excluded.quem = '' then itens.quem else excluded.quem end,
      quando = coalesce(excluded.quando, itens.quando), feito = excluded.feito, dados = excluded.dados, visto = excluded.visto`),
    extra: db.prepare(`update itens set extra = ?, quem = case when ? = '' then quem else ? end, visto = ? where chave = ?`),
    feito: db.prepare('update itens set feito = ? where chave = ?'),
    item: db.prepare('select chave, fonte, titulo, quando, feito, dados from itens where chave = ?'),
    kvGet: db.prepare('select valor, quando from kv where chave = ?'),
    kvSet: db.prepare('insert into kv(chave, valor, quando) values (?, ?, ?) on conflict(chave) do update set valor = excluded.valor, quando = excluded.quando'),
    kvDel: db.prepare('delete from kv where chave = ?'),
    kvPre: db.prepare("select chave, valor, quando from kv where chave like ? escape '\\'"),
    ligar: db.prepare('insert into vinculos(a, b, tipo, quando) values (?, ?, ?, ?) on conflict(a, b) do update set tipo = excluded.tipo, quando = excluded.quando'),
    desligar: db.prepare('delete from vinculos where (a = ? and b = ?) or (a = ? and b = ?)'),
    rel: db.prepare(`select v.tipo, v.quando as ligado, i.chave, i.fonte, i.titulo, i.quando, i.feito, i.dados from vinculos v
      join itens i on i.chave = case when v.a = ? then v.b else v.a end where v.a = ? or v.b = ? order by v.quando desc limit 30`),
    reserva: db.prepare(`select i.fonte, i.dados from vinculos v join itens i on i.chave = v.a
      where v.b = ? and v.tipo = 'reserva' and i.fonte in ('asana', 'todoist') order by v.quando desc limit 1`),
    reg: db.prepare('insert into diario(quando, acao, chave, titulo, detalhe, desfazer) values (?, ?, ?, ?, ?, ?)'),
    dia: db.prepare(`select d.id, d.quando, d.acao, d.chave, d.titulo, d.detalhe, d.desfazer is not null as pode, d.desfeito, i.fonte, i.dados
      from diario d left join itens i on i.chave = d.chave where d.quando >= ? order by d.id desc limit 300`),
    ent: db.prepare('select id, acao, chave, titulo, desfazer, desfeito from diario where id = ?'),
    desfeito: db.prepare('update diario set desfeito = 1 where id = ?'),
  };
  const lote = fn => { db.exec('begin'); try { fn(); db.exec('commit'); } catch (e) { db.exec('rollback'); throw e; } };
  const grava = (chave, fonte, titulo, texto, quem, quando, feito, dados) => {
    if (!chave || !titulo) return;
    st.up.run(chave, fonte, corta(titulo, 300), corta(texto, 600), corta(quem, 300), quando ? String(quando) : null, feito ? 1 : 0, dados ? JSON.stringify(dados) : null, agora());
  };

  // O que cada fonte manda para a busca: título, um trecho, quem e quando; "dados" é o mínimo para abrir o item de novo.
  const fontes = {
    asana: l => l.forEach(t => grava('asana:' + t.id, 'asana', t.title, t.project, t.who || '', t.due, t.done,
      {id: t.id, title: t.title, due: t.due ?? null, project: t.project || '', link: t.link, done: !!t.done, who: t.who || null})),
    todoist: l => l.forEach(t => grava('todoist:' + t.id, 'todoist', t.title, [t.project, corta(t.description, 300), (t.labels || []).join(' ')].filter(Boolean).join(' · '), '', t.due, false,
      {id: t.id, title: t.title, due: t.due ?? null, project: t.project || ''})),
    agenda: l => l.forEach(e => grava('agenda:' + e.id, 'agenda', e.title, e.location || '', e.organizer || '', e.start, false,
      {id: e.id, account: e.account, title: e.title, start: e.start, end: e.end, allDay: e.allDay, location: e.location, link: e.link, organizer: e.organizer, mine: e.mine, attendees: e.attendees, response: e.response})),
    gmail: g => Object.entries(g?.inbox || {}).forEach(([conta, l]) => (l || []).forEach(m => grava(`gmail:${conta}:${m.threadId}`, 'gmail', m.subject || '(sem assunto)',
      corta(m.snippet, 300), m.from, m.date ? new Date(m.date).toISOString() : null, false,
      {account: conta, id: m.id, threadId: m.threadId, from: m.from, to: m.to, subject: m.subject, snippet: corta(m.snippet, 300), date: m.date}))),
    beeper: l => l.forEach(c => grava('beeper:' + c.id, 'beeper', c.title, c.preview?.text ? corta((c.preview.sender ? c.preview.sender + ': ' : '') + c.preview.text, 300) : '',
      '', c.last, false, {id: c.id, title: c.title, network: c.network, type: c.type, img: c.img})),
  };

  return {
    db,
    // Lista de uma fonte (coluna, busca do Asana, agenda de 60 dias…): grava ou atualiza.
    indexar(fonte, data) { if (fontes[fonte] && data) lote(() => fontes[fonte](data)); },
    // Texto de dentro do item (notas e comentários do Asana, mensagens da conversa, resposta do agente).
    detalhe(chave, extra, quem = '') { st.extra.run(corta(extra, 4000), corta(quem, 300), corta(quem, 300), agora(), chave); },
    item: chave => st.item.get(chave),
    feito(chave, v) { st.feito.run(v ? 1 : 0, chave); },
    novo(chave, fonte, titulo, quem, dados, extra = '') { grava(chave, fonte, titulo, '', quem, agora(), false, dados); if (extra) this.detalhe(chave, extra); },

    // Busca: cada palavra vira prefixo ("reuni" acha "Reunião"); título pesa mais que trecho.
    buscar(q, porFonte = 12) {
      const termos = String(q || '').normalize('NFC').match(/[\p{L}\p{N}]+/gu)?.slice(0, 8) || [];
      if (!termos.length) return [];
      const m = termos.map(t => `"${t}"*`).join(' ');
      const rows = db.prepare(`select i.chave, i.fonte, i.titulo, i.quando, i.feito, i.dados, snippet(busca, -1, '', '', '…', 10) as trecho
        from busca join itens i on i.rowid = busca.rowid where busca match ? order by bm25(busca, 10, 3, 1, 2) limit 200`).all(m);
      const n = {};
      return rows.filter(r => (n[r.fonte] = (n[r.fonte] || 0) + 1) <= porFonte).map(r => ({...r, dados: r.dados ? JSON.parse(r.dados) : null}));
    },

    ligar(a, b, tipo) { if (a && b && a !== b) st.ligar.run(a, b, String(tipo || 'ligado').slice(0, 20), agora()); },
    desligar(a, b) { st.desligar.run(a, b, b, a); },
    relacionados: chave => st.rel.all(chave, chave, chave).map(r => ({...r, dados: r.dados ? JSON.parse(r.dados) : null})),
    origemReserva(chave) {
      const r = st.reserva.get(chave);
      return r?.dados ? {fonte: r.fonte, dados: JSON.parse(r.dados)} : null;
    },

    // Diário: o que você fez pelo painel (sem o conteúdo de mensagens e e-mails).
    registrar(acao, corpo = {}, titulo = '') {
      if (NAO_REGISTRA.has(acao) || !ROTULO[acao]) return;
      const chave = chaveDe(acao, corpo);
      if (acao === 'asana/complete' || acao === 'todoist/complete') st.feito.run(1, chave);
      if (acao === 'asana/reopen' || acao === 'todoist/reopen') st.feito.run(0, chave);
      const nome = corta(titulo || (chave && st.item.get(chave)?.titulo) || corpo.title || corpo.subject || '', 200);
      const det = acao === 'beeper/react' ? corta(corpo.key, 24) : acao === 'beeper/forward' ? `${corpo.items?.length || 0} ${corpo.items?.length === 1 ? 'mensagem' : 'mensagens'}` :acao === 'habito/status' ? {completed: 'feito', skipped: 'pulado', failed: 'não fiz', none: 'desfeito'}[corpo.status] || ''
        : acao === 'asana/subtask' ? (corpo.done ? 'concluída' : 'reaberta') : acao.endsWith('/postpone') || acao === 'asana/update' && corpo.due !== undefined ? corta(corpo.date || corpo.due || 'sem data', 20) : '';
      const inv = INVERSO[acao] ? {acao: INVERSO[acao], corpo: pickCorpo(acao, corpo)} : acao === 'asana/subtask' ? {acao, corpo: {id: corpo.id, done: !corpo.done}} : null;
      st.reg.run(agora(), acao, chave, nome, det, inv ? JSON.stringify(inv) : null);
    },
    diario(desde) {
      return st.dia.all(desde).map(r => ({id: r.id, quando: r.quando, acao: r.acao, rotulo: ROTULO[r.acao] || r.acao, chave: r.chave, titulo: r.titulo, detalhe: r.detalhe,
        podeDesfazer: !!r.pode && !r.desfeito, desfeito: !!r.desfeito, fonte: r.fonte || null, dados: r.dados ? JSON.parse(r.dados) : null}));
    },
    paraDesfazer(id) {
      const e = st.ent.get(Number(id));
      if (!e || !e.desfazer) throw new Error('esta ação não tem desfazer');
      if (e.desfeito) throw new Error('já desfeita');
      return {...JSON.parse(e.desfazer), titulo: e.titulo, chave: e.chave, rotulo: ROTULO[e.acao]};
    },
    marcarDesfeito(id, inv) { st.desfeito.run(Number(id)); st.reg.run(agora(), 'diario/desfazer', inv.chave, inv.titulo, (inv.rotulo || '').toLowerCase(), null); },

    // Preferências e estado do painel (antes num arquivo JSON).
    equipe(prefix) {
      return Object.fromEntries(st.kvPre.all('eq|'+prefix+'|%').map(r=>[r.chave.split('|')[2], JSON.parse(r.valor)]));
    },
    equipeSet(prefix,id,value) {
      st.kvSet.run('eq|'+prefix+'|'+id,JSON.stringify(value),agora());
    },
    estado() { return Object.fromEntries(st.kvPre.all('st|%').map(r => [r.chave.slice(3), JSON.parse(r.valor)])); },
    estadoSet(k, v) { if (v === null) st.kvDel.run('st|' + k); else st.kvSet.run('st|' + k, JSON.stringify(v), agora()); },
    // Um registro por pendência, nota ou estimativa. Nunca substitui as mudanças de outro aparelho.
    jornada({key, value, before}) {
      if (!/^(config|(?:wait|note|time|pin|skip|session|snooze|top|model):.{1,350})$/.test(key) || typeof key !== 'string' ||
          (value !== null && (!value || typeof value !== 'object' || Array.isArray(value)))) throw new Error('Registro inválido.');
      if (value !== null) {
        const valid = (s, max) => typeof s === 'string' && s.length <= max;
        const dia = d => /^\d{4}-\d\d-\d\d$/.test(d) && Number.isFinite(Date.parse(d));
        const hora = t => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(t);
        const tempo = n => Number.isInteger(n) && n > 0 && n <= 1440;
        const ok = {
          config: () => hora(value.start) && hora(value.end) && value.end > value.start && tempo(value.base),
          wait: () => valid(value.title,220) && valid(value.who,300) && valid(value.ref,330) && dia(value.date) && ['me','them','team'].includes(value.kind),
          pin: () => dia(value.date), note: () => valid(value.text,6000) && valid(value.title,180),
          session: () => tempo(value.min) && valid(value.project,2000) && ['asana','todoist'].includes(value.src),
          snooze: () => dia(value.date) && valid(value.stamp,400) && valid(value.title,300),
          top: () => valid(value.title,300), model: () => valid(value.text,4000) && valid(value.title,100),
          time: () => tempo(value.min), skip: () => valid(value.stamp,400)
        };
        if (!ok[key.split(':')[0]]() || JSON.stringify(value).length>32000) throw new Error('Valor inválido.');
      }
      const book = JSON.parse(st.kvGet.get('st|jornada')?.valor || '{}');
      if (JSON.stringify(book[key] ?? null) !== JSON.stringify(before ?? null)) throw new Error('Esse item mudou em outra janela. Atualize antes de salvar.');
      if (value === null) delete book[key];
      else book[key] = {...value, at: Date.now()};
      const lim = Date.now() - DIAS * 864e5;
      for (const [k,v] of Object.entries(book)) if (/^(skip|time|pin|session):/.test(k) && v.at < lim) delete book[k];
      if (JSON.stringify(book).length > 2000000) throw new Error('Espaço de notas cheio. Exporte e revise as notas antigas.');
      this.estadoSet('jornada', book);
      return book;
    },
    revisao(desde) {
      const eventos = db.prepare(`select acao, chave, count(*) n from diario where quando >= ? and desfeito = 0
        and acao in ('asana/postpone','todoist/postpone','asana/complete','todoist/complete','agente/enviar','canal/enviar','agenda/create','gmail/reply','beeper/send')
        group by acao, chave`).all(desde);
      const blocos = db.prepare("select a, b from vinculos where tipo = 'reserva'").all();
      return {eventos, blocos};
    },
    ligarCriado(origem, fonte, id, dados) {
      const chave = fonte + ':' + id;
      if (!this.item(chave)) this.indexar(fonte, [{...dados, id}]);
      this.ligar(origem, chave, fonte === 'agenda' ? 'reserva' : 'origem');
    },
    estadoVazio: () => !st.kvPre.all('st|%').length,

    // Última foto de cada coluna: depois de reiniciar, o painel abre com ela enquanto busca o dado novo.
    foto(k, data) { const s = JSON.stringify(data); if (s.length < 4e6) st.kvSet.run('cache|' + k, s, agora()); },
    fotos: () => st.kvPre.all('cache|%').map(r => ({k: r.chave.slice(6), data: JSON.parse(r.valor), at: Date.parse(r.quando)})),

    // Mais de 90 dias: sai do banco.
    limpar() {
      const lim = new Date(Date.now() - DIAS * 864e5).toISOString();
      lote(() => {
        db.prepare('delete from itens where visto < ?').run(lim);
        db.prepare('delete from diario where quando < ?').run(lim);
        db.prepare('delete from vinculos where quando < ? or a not in (select chave from itens) or b not in (select chave from itens)').run(lim);
        db.prepare("delete from kv where chave like 'cache|%' and quando < ?").run(new Date(Date.now() - 7 * 864e5).toISOString());
      });
      db.exec("insert into busca(busca) values ('optimize')");
    },
    contagem: () => Object.fromEntries(['itens', 'vinculos', 'diario', 'kv'].map(t => [t, db.prepare(`select count(*) as n from ${t}`).get().n])),
  };
}
// Só o que a ação inversa precisa (nada de texto de mensagem).
function pickCorpo(acao, b) {
  const f = acao.split('/')[0];
  return f === 'gmail' ? {account: b.account, threadId: b.threadId} : {id: b.id};
}
