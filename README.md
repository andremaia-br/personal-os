# Personal OS

Painel web único para o dia: **Agenda e Gmail** (várias contas Google), **tarefas do Asana e do Todoist**, **mensagens do Beeper** (WhatsApp, Telegram e outras) e **hábitos do Habitify**, com ação em cada item e pedidos a agentes do [OpenBot](https://github.com/nightly-labs/openbot).

Sem framework, sem build pesado e sem nada de fora na página: um servidor Node (`server.mjs`, só módulos nativos) e uma página única gerada por `build.sh`.

## O que faz

- **Cinco colunas**: Agenda (dia, semana e mês, com arrastar e redimensionar), Asana, Todoist, E-mail e Mensagens. Colunas recolhem em lombada, reordenam e maximizam.
- **Ação em cada item**: concluir, adiar, fazer hoje, responder e-mail, arquivar, marcar como lido, responder conversa, aceitar convite. Quase tudo com **Desfazer**.
- **Barra de comando por coluna** ("Peça algo à Agenda…"):
  - pedidos simples o painel faz sozinho, mostrando antes o plano (Aplicar) e oferecendo Desfazer: eventos de hoje para amanhã, tarefas vencidas para hoje, marcar e-mails/conversas como lidos, arquivar e-mails de um remetente;
  - o resto vai direto ao agente padrão daquela coluna no OpenBot.
- **Agentes**: clique direito em qualquer item para encaminhar a um agente, agentes padrão por coluna, conversa com agentes e canais dentro do painel, figuras dos agentes iguais às do OpenBot.
- **Celular**: abas na base, botão + com captura rápida, puxar para atualizar, instalável como app (PWA).
- **Cartão no chat do OpenBot**: `cartao.mjs` gera um cartão pequeno que abre o painel no painel lateral do OpenBot.
- **Busca e comandos** (Ctrl+K), atalhos de teclado, tema claro e escuro, Meu dia (foco, hábitos e notas), pomodoro e uma tela de automações (rotinas, timers e vigias, só leitura).

## Como rodar

Requisitos: Node 22 ou mais novo (usa `node:sqlite`), e as integrações que você quiser usar:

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
sh build.sh          # gera index.html a partir de src/
cp exemplo.env .env  # preencha
set -a; . ./.env; set +a; node server.mjs
```

O painel abre em `http://127.0.0.1:8091/`. Deixe-o só na rede privada (por exemplo, Tailscale). Para abrir pela internet, ponha um proxy (Caddy, nginx) que marque o pedido com `X-POS-Public: 1`: aí o painel exige senha e código do autenticador (`auth.mjs`), cadastrados pela rede privada em `/auth/setup`.

## Organização

| Arquivo | Papel |
|---|---|
| `server.mjs` | API (`/api/...`), integrações, cache e entrega da página |
| `auth.mjs` | login do endereço público (senha + TOTP) e chave do cartão |
| `src/js/` | página, em módulos numerados (base, quadro, agenda, e-mail, mensagens, gavetas, menus, agentes, preferências, barra de comando) |
| `src/css/` e `src/body.html` | estilo e esqueleto da página |
| `build.sh` | (`sh build.sh`) junta `src/` num `index.html` único, na ordem dos números |
| `pwa/` | manifesto do app; coloque ali os ícones PNG (192, 512, 512 com máscara e apple-touch-icon) |
| `cartao.mjs` | cartão do chat do OpenBot (`node cartao.mjs`, `novo`, `desligar`) |
| `avatares.mjs` | desenha as figuras dos agentes com o código do próprio OpenBot |
| `dashboard/resumo.mjs` | resumo em texto para um cartão de dashboard |
| `shot.mjs` | capturas de tela para conferência (Chrome sem janela) |

## Segurança

- Nenhum segredo fica no código: tokens e chaves vêm de variáveis de ambiente ou arquivos fora do Git (veja `.gitignore`).
- A página não carrega nada de fora; conteúdo externo entra só como texto. E-mails abrem num quadro sem scripts e as imagens passam pelo próprio servidor.
- Ações de escrita exigem o cabeçalho `X-POS` (contra pedidos de outros sites) e o envio a pessoas só acontece por clique explícito, com o texto à vista.

Feito em português do Brasil, para uso pessoal.
