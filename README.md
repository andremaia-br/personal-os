# Personal OS

**Português** · [English](README.en.md) · [Español](README.es.md)

**O dia inteiro numa tela só, com agentes de IA a um clique de cada item.**

Agenda e Gmail (várias contas Google), tarefas do Asana e do Todoist, mensagens do Beeper (WhatsApp, Telegram, Instagram…) e hábitos do Habitify, lado a lado. Cada item tem ação própria, e qualquer coisa pode virar um pedido para um agente do [OpenBot](https://github.com/nightly-labs/openbot), sem sair do painel.

![Personal OS: cinco colunas com agenda, Asana, Todoist, e-mail e mensagens](docs/img/01-painel.webp)

<sub>Todas as imagens usam a demonstração com dados inventados (`node demo.mjs`).</sub>

Sem framework e sem build: um servidor Node só com módulos nativos (`server.mjs`) e uma página única (`index.html`). A página não carrega nada de fora.

---

## Dentro do OpenBot

O painel mora no próprio OpenBot. Peça **"abrir painel"** a qualquer agente e ele responde com um cartão pequeno no chat, com os números do dia. O cartão abre o painel no painel lateral, ao lado da conversa, e de lá dá para expandir para a tela toda.

![O Personal OS no painel lateral do OpenBot, ao lado da conversa com um agente](docs/img/07-lado.webp)

![O Personal OS expandido em tela cheia dentro do OpenBot](docs/img/08-cheia.webp)

<sub>Nessas duas imagens a janela do OpenBot é uma moldura ilustrativa. O painel e o cartão dentro dela são os reais, rodando a demonstração.</sub>

---

## Chamar agentes de dentro do painel

Cinco jeitos, do mais rápido ao mais completo. Todos chegam ao chat do agente no OpenBot com a marca `[Personal OS]`, e a resposta volta para a tela **Agentes** do painel.

### 1. Barra de comando da coluna

Cada coluna tem um campo **"Peça algo à Agenda…"**. Enquanto você digita, uma linha avisa o que vai acontecer:

- **"o painel faz e mostra o plano antes"**: pedidos simples o próprio painel resolve na hora, sem agente;
- **"vai para Carteiro"**: o resto vai direto ao agente padrão daquela coluna, só com o pedido, a plataforma e a data.

![Barra de comando da coluna E-mail: o pedido vai para o Carteiro](docs/img/06-barra.webp)

O que o painel faz sozinho sempre mostra o plano antes. Você desmarca o que não quer, clica **Aplicar** e ainda tem **Desfazer**:

![Plano para passar os eventos de hoje para amanhã, com Aplicar e Cancelar](docs/img/05-plano.webp)

| Coluna | O painel faz sozinho | Exemplo que vai ao agente |
|---|---|---|
| Agenda | eventos de hoje para amanhã (só os seus; convites ficam) | "reorganiza minha tarde para caber 1 h de foco" |
| Todoist e Asana | vencidas para hoje, hoje para amanhã (recorrentes ficam de fora; a hora é mantida) | "liste o que está atrasado por projeto" |
| E-mail | marcar todos como lidos, arquivar e-mails de um remetente | "filtra os e-mails inúteis e arquiva" |
| Mensagens | marcar todas como lidas | "resume as conversas sem resposta" |

### 2. Clique direito em qualquer item

E-mail, tarefa, evento ou mensagem: o clique direito abre o menu com o agente responsável no topo. **Shift + clique direito** devolve o menu normal do navegador.

![Clique direito num e-mail: Pedir a Carteiro, outro agente ou canal](docs/img/04-menu.webp)

### 3. "Pedir a…" com o item citado

O item vai junto, citado, e você escreve o que quer. Dá para trocar o agente ou mandar para um canal do OpenBot.

![Janela Pedir a, com o e-mail citado e o pedido ao Carteiro](docs/img/11-pedir.webp)

### 4. Agentes padrão por coluna

O ícone de agente no topo de cada coluna mostra quem atende ali. Passe o mouse num agente: **Pedir** manda um pedido sobre a plataforma inteira, e **Marcar** define o padrão. O painel também aprende com o uso: o agente que você mais usa num espaço sobe na lista.

| Coluna | Agente padrão |
|---|---|
| E-mail | Carteiro |
| Mensagens | Mensageiro |
| Asana | Gestor de Projetos |
| Todoist e Agenda | Assistente Executivo |

### 5. Conversa com agentes

O botão ✦ no topo (ou **Ctrl+K → Falar com um agente**) abre a tela **Agentes**: cada agente com a mesma figura e a mesma cor do OpenBot, o histórico das conversas e um campo para pedir mais. As respostas aceitam negrito e listas.

![Tela Agentes: conversa com o Carteiro dentro do painel](docs/img/03-agentes.webp)

> **Como o pedido chega:** o servidor usa a API local de automação do OpenBot. Só recebem pedidos os agentes com **Permissões → Local scripts** ligado no OpenBot; os outros aparecem apagados na lista.

---

## Mais que um painel pessoal

O que move o Personal OS é um padrão: **qualquer fonte vira uma coluna, e qualquer item vira um pedido a um agente**. Agenda, e-mail e tarefas são só o primeiro uso. O mesmo esqueleto serve para outras coisas:

| Possibilidade | O que já existe | Situação |
|---|---|---|
| **Painel de controle dos agentes** | Tela **Automações**: as rotinas de todos os agentes do OpenBot, com o agendamento, a última e a próxima execução e as falhas em destaque, com filtro por agente. Mostra também os timers do servidor e as vigias. Na tela **Agentes**, a lista de todos os agentes, com figura, cor, quem aceita pedidos e o histórico das conversas. | ✓ Pronto, só leitura |
| **Uma tela para o que está ligado ao OpenBot** | O servidor já fala MCP: a Agenda e o Gmail vêm de um servidor MCP, e `conectores/mcp.mjs` conversa com qualquer servidor MCP por HTTP. Cada MCP vira uma coluna com um adaptador pequeno, como mostra o [guia](docs/ADAPTAR.md). | Parcial: o adaptador é escrito à mão |
| Coluna que se monta sozinha a partir das ferramentas de um MCP | — | Ideia |
| Visão geral da operação: o que cada agente está fazendo agora, o que está na fila e o último erro, numa tela só | A tela Agentes já mostra o estado de cada pedido feito pelo painel (na fila, trabalhando, respondido) | Ideia, com a base pronta |
| Agente de plantão que vigia uma coluna e deixa o plano pronto para você clicar em Aplicar | A barra de comando já monta o plano com Aplicar e Desfazer | Ideia |
| Mesas prontas por área (vendas, suporte, escola, finanças), montadas com outras fontes | O formato de coluna e o guia de adaptação | Ideia |

![Tela Automações: rotinas de cada agente, com a falha da triagem em destaque](docs/img/12-automacoes.webp)

<sub>Dados da demonstração. As rotinas vêm de um arquivo JSON (`POS_ROTINAS`), gravado por uma rotina do OpenBot que lista as rotinas dos agentes. O painel nunca mostra as instruções, URLs nem cabeçalhos delas.</sub>

---

## O resto do painel

<table>
<tr>
<td width="62%"><img src="docs/img/02-escuro.webp" alt="Tema escuro"></td>
<td><img src="docs/img/09-celular.webp" alt="No celular, com abas na base"></td>
</tr>
<tr>
<td>Tema claro e escuro</td>
<td>No celular: abas na base, botão + e puxar para atualizar. Instala como app (PWA).</td>
</tr>
</table>

![E-mail aberto na gaveta lateral, com Responder, Encaminhar e Mandar a um agente](docs/img/10-email.webp)

- **Agenda** em dia, semana e mês, com arrastar e redimensionar eventos, aceitar e recusar convites.
- **Tarefas** do Asana e do Todoist agrupadas por prazo ou projeto. O Asana abre com subtarefas, campos, comentários com as imagens anexadas e fotos das pessoas. O Todoist abre num cartão no mesmo estilo, com prioridade por cor de urgência (vermelho, amarelo, verde).
- **E-mail** com a versão original (cores, botões, imagens pelo próprio servidor) ou só texto. Dá para responder, encaminhar, arquivar e mandar para a lixeira.
- **Mensagens** do Beeper com fotos, áudios transcritos, respostas e menções, sem marcar a conversa como lida ao abrir. Dá para encaminhar uma ou várias mensagens de uma vez para até 5 conversas, marcar o lembrete nativo do Beeper e, em conversas mescladas (a mesma pessoa no WhatsApp e no Instagram, por exemplo), ver de que rede veio cada mensagem e escolher por qual enviar.
- **Desfazer** em quase toda ação, **Ctrl+K** para buscar em tudo, **Meu dia** (foco, hábitos e notas), pomodoro e uma tela de automações, só de leitura.
- **Mini banco local** (`pos.db`, SQLite nativo do Node): busca instantânea que acha também concluídos e itens antigos, sem acento; bloco **Relacionados** que liga e-mail, tarefa, evento, conversa e pedido a agente; **O que fiz hoje**, com Desfazer que sobrevive a recarregar a página. Guarda só títulos e trechos curtos e apaga tudo com mais de 90 dias.
- Colunas recolhem em lombada, reordenam e maximizam.

---

## Estilo visual

O estilo inteiro está no próprio `index.html`, sem framework, fonte da web nem biblioteca de ícones.

- **Vidro claro:** caixas translúcidas, com desfoque, sobre um fundo de gradientes suaves em azul, lilás e verde. Se o sistema pede menos transparência, as caixas ficam sólidas.
- **Uma cor por coluna:** Agenda azul, Asana rosa, Todoist laranja, E-mail âmbar e Mensagens verde. A cor aparece como um tom no topo da caixa, na lombada quando a coluna está recolhida e, no celular, no fundo da tela, no botão + e na aba ativa.
- **Tema claro e escuro**, com as mesmas variáveis de cor.
- **Fonte do sistema:** SF Pro no Mac, Segoe UI no Windows. O texto cresce com a tela, de 14 a 22 px, para continuar legível em 4K.
- **Cada coluna se ajusta à própria largura**, não só à da tela. Numa coluna estreita, por exemplo, os botões de um convite descem para baixo do título.
- **Sem animações** quando o sistema pede menos movimento.

Para mudar as cores, edite as variáveis no começo do `<style>` (`:root` para o claro e `[data-theme=dark]` para o escuro). A cor de cada coluna fica em `.panel[data-p=agenda]{--c:…}` e nas linhas vizinhas.

---

## Experimente sem nenhuma conta

```sh
node demo.mjs        # http://127.0.0.1:8090/
```

A demonstração serve o mesmo `index.html` com dados inventados, que se ajustam ao dia de hoje. As ações respondem "ok" sem gravar nada, e os pedidos a agentes recebem uma resposta fixa depois de alguns segundos.

## Adapte para as suas ferramentas

Não usa Gmail, Asana ou Beeper? Cada coluna é uma função no servidor que entrega um formato simples, e dá para trocar a ferramenta por trás sem mexer na página: Outlook no lugar do Gmail, Linear ou Notion no lugar do Asana, qualquer servidor MCP, ou outro sistema de agentes no lugar do OpenBot.

- **[Guia de adaptação](docs/ADAPTAR.md):** formato de cada coluna, receitas com MCP, API e programas locais, como criar uma coluna nova e como ligar outros agentes.
- **`conectores/mcp.mjs`:** cliente MCP mínimo. `node conectores/mcp.mjs URL TOKEN` lista as ferramentas de qualquer servidor MCP por HTTP.

## Como rodar com as suas contas

Requisitos: Node 22.13 ou mais novo (usa `node:sqlite`), mais as integrações que você quiser usar. O que ficar sem configurar mostra o erro só na própria coluna.

| Integração | O que precisa |
|---|---|
| Agenda e Gmail | um servidor MCP do Google Workspace (`POS_GOOGLE_MCP`) e o token dele |
| Todoist | token da API num arquivo (`TODOIST_TOKEN_FILE`) |
| Asana | token pessoal (`ASANA_ACCESS_TOKEN`) |
| Mensagens | o CLI `beeper-agent` no PATH |
| Hábitos | chave da API do Habitify num arquivo (`HABITIFY_KEY_FILE`) |
| Agentes | OpenBot instalado na mesma máquina (`OPENBOT_DIR`) |
| Áudio | comando `transcrever` (transcrição local) no PATH |

```sh
npm install          # só o gerador de QR do login público
cp exemplo.env .env  # preencha
set -a; . ./.env; set +a; node server.mjs
```

O painel abre em `http://127.0.0.1:8091/`. Deixe-o só na rede privada (por exemplo, Tailscale). Para abrir pela internet, ponha um proxy (Caddy, nginx) que marque o pedido com `X-POS-Public: 1`. Aí o painel exige senha e código do autenticador (`auth.mjs`), cadastrados pela rede privada em `/auth/setup`.

Para o cartão do chat, rode `node cartao.mjs` e mostre o HTML que ele imprime num cartão de página do OpenBot.

## Organização

| Arquivo | Papel |
|---|---|
| `server.mjs` | API (`/api/...`), integrações, cache e entrega da página |
| `banco.mjs` | mini banco (`node:sqlite`): busca, vínculos, diário com Desfazer e preferências |
| `index.html` | a página inteira: estilo, esqueleto e scripts num arquivo só |
| `demo.mjs` e `demo/` | demonstração com dados inventados e as figuras dos agentes |
| `conectores/mcp.mjs` | cliente MCP por HTTP, para ligar outras ferramentas |
| `docs/ADAPTAR.md` | guia para adaptar o painel às suas ferramentas (também em [inglês](docs/ADAPT.en.md) e [espanhol](docs/ADAPTAR.es.md)) |
| `auth.mjs` | login do endereço público (senha + TOTP) e chave do cartão |
| `cartao.mjs` | cartão do chat do OpenBot (`node cartao.mjs`, `novo`, `desligar`) |
| `avatares.mjs` | desenha as figuras dos agentes com o código do próprio OpenBot |
| `pwa/` | manifesto do app; coloque ali os ícones PNG (192, 512, 512 com máscara e apple-touch-icon) |
| `dashboard/resumo.mjs` | resumo em texto para um cartão de dashboard |
| `shot.mjs` | capturas de tela para conferência (Chrome sem janela) |

## Segurança

- Nenhum segredo fica no código. Tokens e chaves vêm de variáveis de ambiente ou de arquivos fora do Git (veja `.gitignore`).
- A página não carrega nada de fora, e conteúdo externo entra só como texto. E-mails abrem num quadro sem scripts, e as imagens passam pelo próprio servidor.
- Ações de escrita exigem o cabeçalho `X-POS`, contra pedidos vindos de outros sites. Mensagens a pessoas só saem por clique explícito, com o texto à vista.
- Pedidos que mudam vários itens de uma vez sempre mostram a lista antes, seja o painel fazendo, seja o agente.

Feito em português do Brasil, para uso pessoal.
