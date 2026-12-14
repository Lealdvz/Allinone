# AppMensagens

O projeto tem dois jeitos de juntar os mensageiros:

| | Programa para Windows (`desktop/`) | App web com servidor (`web/` + `servidor/`) |
|---|---|---|
| Como conecta | Abre o WhatsApp Web, o Telegram Web etc., cada um na sua aba | Pontes Matrix num servidor seu |
| Precisa de servidor | Não | Sim, ligado o tempo todo |
| Onde usa | Só no computador onde está instalado | Qualquer navegador, inclusive no celular |

## Programa para Windows

Cada serviço (WhatsApp, Telegram, Instagram e Messenger) abre a versão web oficial numa aba. O login é
o de sempre (no WhatsApp, ler o QR code) e fica guardado só neste computador. O Signal fica de fora porque
não tem versão web.
A engrenagem, no pé da barra lateral (ou **Configurações…**, no ícone da bandeja), abre as configurações e mostra
o nome do aplicativo, a versão e o ano.
Discord, Slack e Microsoft Teams também abrem em aba, mas não vêm na primeira abertura: adicione pelo botão
**+**. O Teams abre o endereço de conta corporativa ou de estudante (teams.microsoft.com); no Slack, o login
por e-mail funciona, mas "Entrar com o Google" esbarra no mesmo bloqueio do Google a navegadores embutidos.
Na tela de login do Instagram e do Messenger, o Windows pode abrir "Escolher uma chave de acesso": é a
Meta oferecendo login por passkey. Cancele para entrar com senha.

**Google Chat (GC):** o Google recusa login dentro de navegadores embutidos. Por isso o programa abre o
Google Chat no navegador padrão do Windows (Chrome ou Edge; se o padrão for outro, o Edge) em modo app e encaixa a janela dele na aba,
sem barra de título: na tela, fica igual às outras abas. O navegador usa um perfil só do programa, guardado em
`%APPDATA%\AppMensagens\navegador`, então o login é feito uma vez dentro da aba e não se mistura com o seu
navegador do dia a dia. As notificações do Chat entram em "Todas", como as dos outros serviços: o programa abre o navegador com um
canal de depuração por pipe (`--remote-debugging-pipe`, sem porta de rede que outro programa alcance), copia
cada notificação das páginas do Chat e libera as notificações para elas. Os limites:
- o contador da aba vem do título da página;
- microfone e câmera ficam liberados para o Chat e o Meet; as janelas de chamada do Meet abrem no navegador padrão;
- funciona só no Windows, com Edge ou Chrome instalado; sem eles, o botão abre o Chat no navegador padrão.

Em quem já tinha o programa instalado, a aba aparece pelo **＋ → Adicionar Google Chat**.

- **Instalar:** gere o instalador (abaixo) e rode `desktop\dist\AppMensagens Setup 0.18.2.exe`. O Windows
  pode avisar que o editor é desconhecido, porque o instalador não tem assinatura digital.
- **Conversas (balão, abaixo do ☰):** o WhatsApp (todas as contas) e o Google Chat numa tela só, como se fossem
  um aplicativo.
  - **A lista:** a lista inteira de conversas de cada WhatsApp, como no WhatsApp, inclusive o que chegou com o
    programa fechado. Ao abrir o programa e a cada 10 minutos, ele rola por trás a lista da aba (até 200
    conversas), nunca com a aba na sua frente; a cada poucos segundos, lê o alto da lista. Do Google Chat, as
    conversas que a lista dele mostra, sem rolar: escondido, o Chat não redesenha a lista depois de rolar.
    Ao lado de cada uma há uma etiqueta de onde ela é: **Empresarial** ou **Particular** (conforme o uso marcado
    na aba do WhatsApp) ou **Google Chat**.
  - **Ler e responder:** clicar abre a conversa ali mesmo, sem trocar de aba. O programa abre a conversa na aba
    do serviço, por trás, lê as mensagens a cada 2 segundos e responde pela mesma conta. Enter envia, e
    Shift+Enter quebra a linha.
  - **Tiques:** nas suas mensagens do WhatsApp, o estado vem do próprio WhatsApp: 🕓 enviando, ✓ enviada,
    ✓✓ entregue e ✓✓ azul lida.
  - **Ordem:** pela hora, como no WhatsApp, de qualquer conta. Primeiro as conversas importantes; logo abaixo, as
    com mensagem não lida (a silenciada no WhatsApp não sobe); depois as demais. Em cada grupo, a mais recente
    vem primeiro, e a conversa lida continua no lugar da hora da última mensagem.
  - **Importantes:** a estrela (☆), que aparece ao passar o mouse na conversa ou no topo dela, marca a conversa
    como importante. Ela fica sempre no topo da lista, mesmo sem mensagem nova. Entre as importantes, as com mensagem
    nova vêm antes. A marcação fica guardada em `contas.json`.
  - **Menções:** num grupo, digitar `@` abre a lista das pessoas; escolha com as setas e Enter (ou Tab) ou com o
    mouse. A menção chega de verdade no WhatsApp.
  - **Imagens:** cole uma imagem (Ctrl+V) na caixa de digitar; escreva a legenda, se quiser, e envie.
  - **Áudios:** a mensagem de voz aparece com um botão ▶. Ele toca o áudio pelo próprio WhatsApp, por baixo da
    tela única (baixando antes, se preciso); o som sai pelo programa. ⏸ pausa.
  - **Links:** abrem no navegador padrão do Windows. No Google Chat, um link que abriria uma janela nova do Edge
    também vai para o navegador padrão.
  - **Pessoas do grupo:** clique no nome de quem escreveu para Conversar com a pessoa (abre a conversa direta ali
    mesmo), Mencionar ou Copiar o número. Quem não está nos seus contatos aparece como no WhatsApp: "~ Nome" e o
    número. Emojis e reações (👍 2) aparecem como no original.
  - **Filtros e busca:** Tudo, Não lidas, Empresarial, Particular, Google Chat e uma busca por nome.
  - **Mídia:** foto, áudio, vídeo e documento aparecem como aviso. **Abrir no app** abre a aba do serviço já
    naquela conversa.
  - **Leitura no celular:** no WhatsApp, ler pela tela única pode não marcar a conversa como lida no celular,
    porque a aba do WhatsApp fica escondida.
  - **Google Chat:** a leitura é por linhas de texto, sem separar quem escreveu.
  - Os outros serviços não entram nesta tela.
- **Todas as mensagens (☰):** uma caixa de entrada única. Cada mensagem nova aparece com o selo e a cor
  do serviço de onde veio (WA, TG, IG, FB, GC), e dá para filtrar por serviço. Clicar numa mensagem do WhatsApp
  ou do Google Chat abre a conversa na tela Conversas, para responder ali. Nos outros serviços, abre a aba do
  serviço e a conversa do contato: o programa procura o nome dele na lista de conversas, rolando a lista se
  precisar, e clica nele. Se o nome não estiver na lista (por exemplo, quando a notificação traz um título
  diferente do nome da conversa), repete o clique na notificação original, o que só funciona enquanto a página
  do serviço não recarregou; senão, abre só a aba. A mensagem não lida fica em negrito, com um ponto na cor do serviço, até ser
  clicada; o número no botão ☰ conta as não lidas, e **Marcar todas como lidas** tira o negrito de todas.
  Mensagens seguidas da mesma conversa (como os "2 vídeos", "3 vídeos"... do WhatsApp) viram uma linha só, com
  a mais recente, a quantidade e as anteriores na dica; clicar abre a conversa e marca o grupo inteiro como lido.
  A caixa é montada a partir das notificações dos serviços e, a cada 20 segundos, conferida com a lista de
  conversas de cada aba (mesmo escondida):
  - conversa com não lidas que não está em Todas entra, com a prévia da lista: é o que chegou com o programa
    fechado, ou sem notificação. Entra uma linha por conversa, não cada mensagem, e sem o histórico antigo;
  - conversa que o serviço mostra como lida (lida no celular ou na própria aba) deixa de ficar em negrito;
  - quando o contador do título do serviço cai a zero, todas daquela conta ficam lidas;
  - a lista é lida pela aparência (nome, hora, prévia e contador de cada linha), então depende do serviço:
    Discord e Slack, que não mostram hora na lista, ficam só com as notificações. **Leitura das listas…**, no
    menu do ícone da bandeja, mostra quantas conversas o programa consegue ler em cada serviço;
  - com a prévia do texto desligada no serviço, aparece só o aviso genérico.

  A cada mensagem nova, o botão do programa na barra de tarefas pisca até você voltar para a janela (com a
  janela fechada na bandeja não há botão para piscar; fica o aviso do Windows). Conversa silenciada no serviço
  (o sino cortado na lista do WhatsApp) entra em Todas, mas não faz piscar.

  Ao sair da janela para outro programa, ela volta sozinha para Todas, e você encontra as mensagens novas ao
  voltar. Diálogos do próprio programa e os menus do Google Chat não contam como sair. Para desligar, desmarque
  **Voltar para Todas as mensagens automaticamente** nas configurações (a engrenagem). Ali também se escolhe
  quantos segundos a janela espera sem foco antes de voltar (0 = na hora, até 3600); voltar à janela antes disso
  cancela.

  Para não perder o que chega com o computador ligado, marque **Iniciar com o Windows** no menu do ícone da
  bandeja: o programa abre escondido na bandeja ao entrar no Windows.

  A cópia das últimas 500 mensagens fica em `%APPDATA%\AppMensagens\mensagens.json`. O botão **Limpar**
  apaga essa cópia, e sair de uma conta ou remover a aba apaga as mensagens daquela conta.
- **Não lidas:** o número aparece em cada aba e no título da janela. Vem do título da página do serviço
  ("(3) WhatsApp"), então só funciona nos serviços que mostram o número no título.
- **Notificações:** são as do próprio serviço. Clicar numa delas abre a aba dele.
- **Fechar a janela** deixa o programa na bandeja, perto do relógio, ainda recebendo mensagens. Para
  fechar de vez, use o botão direito no ícone da bandeja e escolha **Sair**.
- **Outra conta do mesmo serviço:** botão **＋**. Cada aba tem o login separado.
- **Ordem dos botões:** arraste um botão da barra para cima ou para baixo. Também dá pelo botão direito,
  em **Mover para cima** e **Mover para baixo**. A ordem fica guardada em `contas.json`.
- **Botão direito numa aba:** renomear, mudar a imagem, mudar a ordem, marcar o uso (empresarial ou
  particular), ligar ou desligar o acesso do Claude, recarregar, sair da conta ou remover a aba.
  - O nome novo aparece embaixo do botão, na dica e na caixa Todas.
  - A imagem é recortada no centro em quadrado e reduzida para 96 px. Ela fica guardada em
    `%APPDATA%\AppMensagens\contas.json`, e o botão mantém um selo pequeno do serviço no canto (WA, GC…).
- Links abrem no navegador padrão. O microfone (mensagem de voz) e as notificações são permitidos. A
  câmera, a localização e o resto ficam bloqueados.

### Acesso do Claude (MCP)

Com o programa aberto, o Claude (Claude Code ou Claude Desktop) pode listar as contas e as conversas, ler as
mensagens e enviar mensagens pelo servidor MCP em `desktop/mcp/appmensagens-mcp.mjs`. Para registrar no
Claude Code:

```bash
claude mcp add appmensagens --scope user -- node C:\Projetos\Allinone\desktop\mcp\appmensagens-mcp.mjs
```

O servidor MCP não tem dependências e só precisa do Node 18 ou mais novo. As ferramentas são
`listar_contas`, `listar_conversas`, `mensagens_recebidas`, `ler_conversa` e `enviar_mensagem`.

**Quais contas o Claude acessa.** Quem decide é o programa, não o Claude:
- **WhatsApp:** marque cada aba pelo botão direito, em **Uso desta conta** → **Empresarial** ou
  **Particular**. O Claude só acessa a empresarial.
  - A particular e a aba sem marcação ficam bloqueadas. Para liberar uma delas, marque
    **Acesso do Claude (MCP)** no menu da aba; o programa pede confirmação. Desmarque para bloquear de novo.
  - O menu mostra o número logado em cada aba (lido do WhatsApp Web), para saber qual é qual.
  - A marcação fica presa a esse número. Se outro número entrar na aba, o acesso é bloqueado até você
    marcar o uso de novo.
- **Outros serviços:** liberados, a menos que você desmarque **Acesso do Claude (MCP)** na aba.
- **Tudo de uma vez:** no ícone da bandeja, **Permitir acesso do Claude (MCP)** liga ou desliga o acesso a
  todas as contas.

**Como funciona por dentro.** O programa abre uma ponte só em `127.0.0.1`, com uma chave nova a cada
abertura. A porta e a chave ficam em `%APPDATA%\AppMensagens\mcp.json`, e o arquivo é apagado ao sair. Ler
uma conversa abre a conversa na aba dela sem trocar a aba que está na tela, e isso marca a conversa como lida
no serviço. Antes de enviar, o programa confere que a conversa aberta tem o nome pedido; se não tiver, nada
é enviado. No Google Chat, ler e enviar também funcionam, pelo canal de depuração do Edge.

Desenvolver e gerar o instalador:

```bash
cd desktop
npm install
node node_modules/electron/install.js   # baixa o Electron, se o npm bloquear o script de instalação
npm start                               # abre o programa
npm run instalador                      # gera desktop/dist/AppMensagens Setup <versão>.exe
```

## App web com servidor

Caixa de entrada única, no navegador, para **WhatsApp, Telegram, Instagram, Messenger e Signal**.

## Como funciona

```
 navegador (PC ou celular)
        │  http://seu-servidor:8080
        ▼
 ┌───────────── web (nginx) ─────────────┐
 │  app web da caixa de entrada          │
 │  /_matrix → Synapse                   │
 └───────────────────────────────────────┘
        │
 Synapse (servidor Matrix) ── Postgres
        │
 pontes mautrix ── whatsapp · telegram · instagram · messenger · signal
        │
 servidores oficiais de cada serviço (como se fosse mais um "aparelho conectado")
```

Os sites do WhatsApp e dos outros serviços não deixam ser abertos dentro de outra página. Por isso o app
não os "embute". Cada **ponte** (mautrix) entra na sua conta como um aparelho conectado e transforma
cada conversa numa sala Matrix. O app web lê todas essas salas e mostra tudo junto. Você responde dali, e
a ponte entrega a mensagem no serviço de origem.

| Pasta | O que é |
|---|---|
| `servidor/` | `docker-compose.yml` (Synapse, Postgres, pontes e web) e `configurar.mjs`, que prepara tudo na primeira vez |
| `web/` | O app (TypeScript + Vite + matrix-js-sdk), servido pelo nginx no Docker |

## Subir o servidor

Pré-requisitos: **Docker Desktop** e **Node.js 20+**.

```powershell
cd servidor
copy .env.exemplo .env      # e preencha DOMINIO, ADMIN_USUARIO e POSTGRES_PASSWORD
npm install
node configurar.mjs         # gera e ajusta as configs do Synapse e das pontes
docker compose up -d --build
docker compose exec synapse register_new_matrix_user -c /data/homeserver.yaml -u admin -a http://localhost:8008
```

Use no último comando o mesmo usuário de `ADMIN_USUARIO`. Depois abra **http://localhost:8080** e entre.

> **`DOMINIO` não muda depois.** Ele faz parte de todos os IDs (`@admin:DOMINIO`). Para trocar, apague
> `servidor/dados/` e recomece do zero. O `configurar.mjs` recusa a troca para proteger os dados.

## Conectar os serviços

No app, clique em **＋ (Conectar serviços)** e depois em **Conectar** no serviço. O app abre a conversa com o
bot da ponte e manda o comando de login:

- **WhatsApp, Telegram e Signal:** o bot manda um QR code. Leia com o celular, em *Aparelhos conectados*.
- **Instagram e Messenger:** o bot pede os cookies da sua sessão no navegador. Siga as instruções dele.

As conversas começam a aparecer em alguns minutos. As pontes trazem as conversas recentes com as últimas
mensagens.

## Desenvolver o app web

```powershell
cd web
npm install
npm run dev        # http://localhost:5173 — repassa /_matrix para http://localhost:8008
npm run build      # checagem de tipos (tsc) + bundle em web/dist
```

Se o Synapse estiver em outro endereço, defina `SYNAPSE_URL` antes do `npm run dev`. Para o Synapse ficar
acessível em `localhost:8008` durante o desenvolvimento, adicione `ports: ["8008:8008"]` ao serviço
`synapse` no compose.

## Publicar o app web no Vercel

O Vercel hospeda **só o app web**. O servidor (Synapse, pontes e Postgres) fica ligado o tempo todo e
guarda dados, então precisa de uma VPS ou do seu PC com Docker. Veja a seção "Acessar de fora de casa".

1. Deixe o servidor acessível por **HTTPS** num domínio seu, ex.: `https://matrix.meudominio.com`. A
   página do Vercel é HTTPS e o navegador bloqueia chamadas a `http://`. O Synapse já libera CORS, então
   o app pode falar com ele de outro domínio.
2. No Vercel: **Add New → Project**, importe este repositório e escolha **`web`** como *Root Directory*.
   O `web/vercel.json` já define a instalação, o build e as regras de rota.
3. Em **Settings → Environment Variables**, crie:
   - `VITE_SERVIDOR` = `https://matrix.meudominio.com` (servidor sugerido no login)
   - `VITE_BOTS` = JSON com o ID completo do bot de cada ponte ligada. O fim do `node configurar.mjs`
     mostra o valor pronto, ex.: `{"whatsapp":"@whatsappbot:meudominio.com"}`. Sem ela, o app não oferece
     conectar nenhum serviço: ele não adivinha o nome do bot, porque num servidor sem a ponte esse nome
     pode ser a conta de um estranho.
4. Faça o deploy. Cada `git push` na branch principal publica de novo.

As variáveis `VITE_*` entram no build. Se mudar alguma, faça um novo deploy.

## Acessar de fora de casa (celular no 4G)

O compose publica só a porta HTTP 8080. Para usar fora da sua rede, ponha HTTPS na frente. O jeito mais
simples é um **Cloudflare Tunnel** ou um **Caddy** com o seu domínio, apontando para `web:80`. Nesse caso,
use esse domínio como `DOMINIO` desde o começo.
**Não exponha o 8080 sem HTTPS:** a senha e o token iriam em texto aberto.

## Limites que você precisa conhecer

- **Termos de uso.** Pontes não oficiais podem ir contra os termos do WhatsApp, Instagram e Messenger. O
  risco de bloqueio da conta é baixo, mas existe, principalmente no Instagram e no Messenger.
- **Criptografia.** As mensagens chegam ao *seu* servidor já decifradas pela ponte. Quem controla o
  servidor consegue lê-las. Mantenha-o só seu. O app não usa criptografia Matrix entre ele e o servidor
  (as pontes não a ativam por padrão).
- **WhatsApp.** O celular principal precisa entrar no app de vez em quando (a cada ~14 dias), senão o
  aparelho conectado é desligado.
- **Sessão no navegador.** O token de acesso fica no `localStorage`. Use **Sair** em computador
  compartilhado.
- **Pontes em `:latest`.** O compose usa a versão mais nova de cada ponte. Para algo estável, fixe a tag
  de versão (as tags ficam em dock.mau.dev, no projeto de cada ponte) depois que tudo funcionar.
