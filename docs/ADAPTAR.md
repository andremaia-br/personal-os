# Adapte o Personal OS para você

**Português** · [English](ADAPT.en.md) · [Español](ADAPTAR.es.md)

O painel foi feito para uma pessoa, com Google, Asana, Todoist, Beeper e OpenBot. Nada disso é obrigatório. Este guia mostra como trocar cada peça pelas ferramentas que você usa: outro e-mail, outro gerenciador de tarefas, um servidor MCP qualquer ou outro sistema de agentes.

**Resumo:** a página só conhece um formato de dados por coluna. Quem fala com o mundo lá fora é o servidor. Para trocar uma ferramenta, você escreve uma função que busca os dados e entrega esse mesmo formato. A página não muda.

```mermaid
flowchart LR
  P["index.html<br/>(a página)"] -- "GET /api/all" --> S["server.mjs"]
  P -- "POST /api/&lt;ação&gt;" --> S
  S --> R["read.*<br/>buscar dados"]
  S --> A["actions.*<br/>fazer algo"]
  R & A --> M["MCP<br/>(conectores/mcp.mjs)"]
  R & A --> H["API REST<br/>(jsonFetch)"]
  R & A --> C["Programa local<br/>(execFile)"]
  A --> O["Agentes<br/>(OpenBot ou outro)"]
```

## Comece pela demonstração

```sh
node demo.mjs   # http://127.0.0.1:8090/
```

`demo.mjs` serve a página com dados inventados. Use-a para mexer na interface sem contas. Para testar um formato novo, mude os dados de lá antes de ligar a ferramenta de verdade.

## Três níveis de adaptação

| Nível | Exemplo | Onde mexer | Esforço |
|---|---|---|---|
| 1. Configurar | suas contas Google, fuso, nomes dos agentes padrão | `.env` e uma linha do `index.html` | minutos |
| 2. Trocar a ferramenta de uma coluna | Outlook no lugar do Gmail, Linear no lugar do Asana | uma função em `server.mjs` | uma tarde |
| 3. Criar uma coluna nova | Notion, CRM, GitHub, finanças | `server.mjs` e `index.html` | um ou dois dias |

---

## 1. Configurar

Copie `exemplo.env` para `.env` e preencha só o que for usar. Uma fonte sem configuração aparece com erro na própria coluna, e o resto do painel funciona.

- **Contas:** `POS_ACCOUNTS` diz quais contas Google aparecem e com que rótulo. As chaves (`trabalho`, `pessoal`) são o que vai para o servidor MCP como `account`.
- **Fuso:** `POS_TZ` e `POS_OFFSET`.
- **OpenBot em outra plataforma ou pasta:** `OPENBOT_DIR` aponta para a pasta de dados (com `openbot.db` e `automation/`) e `OPENBOT_ASAR` para `app.asar`. São opcionais: os padrões acompanham macOS, Windows e Linux. No Windows também são respeitados `APPDATA` e `LOCALAPPDATA`; no Linux, `XDG_CONFIG_HOME`. Configure esses caminhos no `.env` quando a instalação estiver em outro local.
- **Agentes padrão de cada coluna:** no `index.html`, procure `const AG_DEF=` e troque pelos nomes dos seus agentes:

  ```js
  const AG_DEF={gmail:'Carteiro',beeper:'Mensageiro',asana:'Gestor de Projetos',todoist:'Assistente Executivo',agenda:'Assistente Executivo'};
  ```

- **Colunas que você não usa:** recolha-as no painel (viram lombada) ou tire a chave de `SRC` no `index.html`.

### Equipe, cartões e anexos

- **Equipe.** A fila lê o banco local do OpenBot. Para incluir missões, aponte a variável POS_MISSOES para o JSON compartilhado. Use POS_RELAY e POS_RELAY_ID para definir o agente que encaminha pedidos ao canal.
- **Calendários.** POS_CALENDAR_ACCOUNT define a conta inicial no formulário de eventos. POS_PRIMARY_ONLY recebe as chaves de contas que devem listar apenas a agenda principal, separadas por vírgula.
- **Cartões.** Defina POS_CARD_URL com o endereço HTTPS finalizado em /c/. Os cartões expiram em uma hora. Execute node cartao.mjs novo para girar a chave e invalidar os cartões anteriores. Proteja as URLs de cartão nos logs do proxy, incluindo o caminho, o cabeçalho Referer e os redirecionamentos.
- **Anexos do Gmail.** Quando o conector roda em outro processo ou contêiner, configure POS_GTMP com um caminho que ambos possam acessar. Ditado, transcrição e download de mídia dependem dos executáveis locais transcrever e baixar-midia. PDF e DOCX usam pdftotext e python3, respectivamente.

### Snapshot de rotinas de um coletor externo

`GET /api/automacoes` lê `POS_ROTINAS` como JSON e devolve o conteúdo inteiro em `rotinas.data`. Um coletor escrito para outro sistema operacional ou orquestrador pode produzir esse snapshot sem chamar o OpenBot. Defina `POS_ROTINAS` no `.env` para apontar ao arquivo gerado; inicie o servidor carregando o `.env` como no comando de execução do README (`set -a; . ./.env; set +a; node server.mjs`). Node não carrega `.env` automaticamente ao executar `node server.mjs`.

```json
{
  "coletadoEm": "2030-02-03T10:00:00.000Z",
  "agentes": [{"id": "agent-demo-1", "nome": "Agente exemplo"}],
  "rotinas": [{
    "id": "routine-demo-1",
    "nome": "Rotina ilustrativa",
    "agenteId": "agent-demo-1",
    "agente": "Agente exemplo",
    "ativa": true,
    "tipo": "schedule",
    "fuso": "UTC",
    "agenda": {"kind": "daily", "time": "09:00"},
    "proxima": "2030-02-04T09:00:00.000Z",
    "ultima": {"em": "2030-02-03T09:00:00.000Z", "status": "succeeded", "motivo": null}
  }]
}
```

Para a lista e os filtros da página, cada rotina precisa de `id`, `nome`, `agenteId`, `agente` e `ativa`. `tipo` pode ser `webhook`; os demais tipos aparecem como rotina por horário. Para mostrar agenda, use `agenda.kind` (`daily`, `weekdays`, `weekly`, `monthly`, `once`, `custom`, `hourly` ou `advanced`) e os campos usados por esse tipo: `time`, `weekday`, `day`, `date`, `expression`, `dias` e `months`. `fuso` e `proxima` são opcionais. Para o estado de execução, `ultima.em` e `ultima.status` alimentam a indicação de última execução; `ultima.motivo` aparece quando o status indica falha. A UI considera `succeeded`, `success`, `running`, `no_update` e `skipped` como estados sem falha; outros valores preenchidos aparecem como falha. `agentes` é opcional e só lista os agentes sem rotina, com `id` e `nome`.

O backend devolve todo o JSON do arquivo sem filtrar campos. Grave nele apenas metadados permitidos para exibição: não inclua argumentos, comandos, instruções, payloads, URLs, cabeçalhos, tokens, dados pessoais nem configurações privadas. Essa integração é somente de leitura; a listagem de agentes e as ações de escrita continuam usando o OpenBot como antes.

---

## 2. Trocar a ferramenta de uma coluna

Cada coluna tem uma função em `read` (buscar) e algumas em `actions` (concluir, arquivar…), em `server.mjs`. Reescreva essas funções para a sua ferramenta e devolva o **mesmo formato** da tabela abaixo. A página não percebe a troca.

### O formato de cada coluna

| Coluna | Função | Cada item precisa ter | Opcional |
|---|---|---|---|
| Agenda | `read.agenda({from, days})` | `id, account, title, start, end, allDay` | `location, link, organizer, mine, attendees, response` |
| Tarefas A (Asana) | `read.asana()` | `id, title, due` (`AAAA-MM-DD` ou `null`) | `dueTime, project, subtasks, link` |
| Tarefas B (Todoist) | `read.todoist({filter})` | `id, title, due, priority` (4 = urgente) | `dueTime, project, projectId, labels, recurring, link` |
| E-mail | `read.gmail({q, max})` | `{accounts, inbox: {conta: [{id, threadId, from, subject, snippet, date, unread}]}}` | `starred, important` |
| Mensagens | `read.beeper({q, limit})` | `id, title, network, unread, last` | `type, muted, pinned, img, preview {sender, text}` |

Datas com hora vão em ISO com fuso (`2026-12-09T15:00:00-03:00`). A lista completa de rotas, com as ações, está em `server.mjs` (objetos `read`, `detail` e `actions`).

### Três jeitos de falar com a ferramenta

**Por MCP.** Se a ferramenta tem um servidor MCP por HTTP, use `conectores/mcp.mjs`. Primeiro descubra o nome das ferramentas e dos argumentos:

```sh
node conectores/mcp.mjs https://seu-servidor-mcp/mcp SEU_TOKEN
# list_events(start, end, calendar)  Lista eventos…
# send_mail(to, subject, body)       Envia um e-mail…
```

Depois chame no servidor:

```js
import {mcp} from './conectores/mcp.mjs';
const r = await mcp(process.env.MEU_MCP_URL, process.env.MEU_MCP_TOKEN, 'list_events', {start: timeMin, end: timeMax});
```

O cliente abre a sessão quando o servidor pede, lê resposta em JSON ou em SSE e devolve o resultado já como objeto. Servidores MCP que só rodam por stdio (o modo "comando local") precisam de uma ponte HTTP na frente.

**Por API REST.** É o que o painel faz com Asana, Todoist e Habitify. Use o `jsonFetch` que já existe:

```js
const linear = body => jsonFetch('https://api.linear.app/graphql', {method: 'POST', body: JSON.stringify(body),
  headers: {Authorization: process.env.LINEAR_API_KEY, 'Content-Type': 'application/json'}});
```

**Por um programa local.** É o que o painel faz com o Beeper (`beeper-agent`). Rode o programa com `execFile` e leia a saída em JSON. Nunca monte o comando juntando texto: passe os argumentos numa lista.

### Exemplo: Outlook no lugar do Gmail, por MCP

Os nomes `list_messages` e os campos abaixo são **ilustrativos**. Cada servidor MCP usa os seus; veja com `node conectores/mcp.mjs URL`.

```js
async gmail(p) {
  const lista = await mcp(process.env.OUTLOOK_MCP_URL, process.env.OUTLOOK_MCP_TOKEN, 'list_messages', {folder: 'inbox', top: 30});
  return {accounts: ACCOUNTS, inbox: {trabalho: lista.value.map(m => ({
    id: m.id, threadId: m.conversationId, from: `"${m.from.emailAddress.name}" <${m.from.emailAddress.address}>`,
    subject: m.subject, snippet: m.bodyPreview, date: Date.parse(m.receivedDateTime), unread: !m.isRead,
  }))}};
},
```

Faça o mesmo com as ações da coluna (`gmail/archive`, `gmail/read`…) em `actions`, e com `detail.thread`, que abre o e-mail inteiro.

### Ideias de troca

| Coluna | Troque por | Como costuma ser |
|---|---|---|
| Agenda | Outlook, iCloud, Cal.com | MCP ou API (CalDAV no iCloud) |
| E-mail | Outlook, Fastmail, IMAP | MCP, API (JMAP no Fastmail) ou um programa local de IMAP |
| Tarefas | Linear, ClickUp, Notion, Trello, Jira, Google Tasks, TickTick | API REST; vários têm servidor MCP |
| Mensagens | Slack, Discord, Telegram, Matrix | API do bot ou da conta |
| Hábitos | Streaks, Loop, uma planilha | exportação ou API |

---

## 3. Criar uma coluna nova

Exemplo: uma coluna **GitHub** com os pull requests que esperam a sua revisão.

1. **Servidor: buscar os dados.** Crie `read.github` em `server.mjs`. A rota `/api/all` já inclui sozinha toda função de `read`, e o cache vale para ela também (ajuste o tempo em `TTL`).

   ```js
   async github() {
     const r = await jsonFetch('https://api.github.com/search/issues?q=is:pr+is:open+review-requested:@me',
       {headers: {Authorization: 'Bearer ' + process.env.GITHUB_TOKEN, Accept: 'application/vnd.github+json'}});
     return r.items.map(i => ({id: String(i.id), title: i.title, repo: i.repository_url.split('/').slice(-1)[0], link: i.html_url, updated: i.updated_at}));
   },
   ```

2. **Servidor: as ações (se houver).** Cada ação é uma entrada em `actions`, chamada por `POST /api/<nome>`, que já exige o cabeçalho `X-POS`.

3. **Página: registrar a coluna.** No `index.html`:
   - acrescente `'github'` em `SRC` e `github:{t:'GitHub',ico:'star'}` em `META` (`ico` é um dos ícones da função `ico`, como `star`, `spark` ou `archive`);
   - escreva `RENDER.github=()=>{…}`, que desenha a coluna (copie `RENDER.asana` ou outra parecida e troque os campos). O quadro, a ordem das colunas e a lombada se ajustam sozinhos;
   - para o menu de agentes e a barra de comando, ponha a coluna em `AG_DEF`, `CMD_A` e `PLAT`.

4. **Teste na demonstração**, com uma lista inventada em `demo.mjs`, antes de ligar o token de verdade.

---

## Agentes: OpenBot ou outro sistema

O painel fala com os agentes por três pontos de `server.mjs`:

| Ponto | O que faz | Com OpenBot |
|---|---|---|
| `read.agentes()` | lista quem pode receber pedidos: `id, name, title, hue, auto` | lê a lista do OpenBot instalado na máquina |
| `actions['agente/enviar']` `{agentId, text}` | entrega o pedido e devolve um `id` | API local de automação do OpenBot |
| `detail.agente({agent, id})` | diz se terminou e qual foi a resposta: `status, answer` | mesma API |

Para usar outro sistema (um fluxo do n8n, um webhook seu, um modelo de IA chamado direto pela API), reescreva só esses três. A barra de comando, o clique direito, o "Pedir a…" e a tela Agentes continuam iguais.

Exemplo com um webhook que responde na hora:

```js
// const respostas = new Map();  (no topo do server.mjs)
'agente/enviar': async ({agentId, text}) => {
  const r = await jsonFetch(process.env.MEU_WEBHOOK, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({agentId, text})});
  respostas.set(r.id, r.resposta);  // guarde a resposta para detail.agente devolver
  return {id: r.id, status: 'completed'};
},
```

---

## Antes de pôr no ar

- **Segredos fora do código.** Tokens vão em variáveis de ambiente ou em arquivos listados no `.gitignore`, nunca no `index.html`.
- **Dado de fora entra como texto.** A página monta tudo com `textContent`. Não use `innerHTML` com o que veio de uma ferramenta.
- **Nada de fora na página.** Sem CDN, sem fonte da web. Imagens de terceiros passam pelo servidor, como faz `/api/img`.
- **Ação em lote mostra o plano antes**, e ação que manda algo a uma pessoa só sai com clique, com o texto à vista.
- **Deixe o painel na rede privada.** Para abrir pela internet, use o login com senha e código (`auth.mjs`) atrás de um proxy.
