const { app, BaseWindow, BrowserWindow, WebContentsView, Menu, Tray, dialog, ipcMain, nativeImage, screen, session, shell } = require("electron");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { ACHAR_CONVERSA, LER_CONVERSAS, acharComEspera } = require("./conversa");
const { Encaixe, processoEmPrimeiroPlano } = require("./encaixe");
const { TIPOS, naoLidasDoTitulo } = require("./servicos");

const LARGURA_BARRA = 72;
const ICONE = path.join(__dirname, "icone.png");
/** Aba da caixa de entrada única, com as mensagens de todos os serviços. */
const TODAS = "todas";
const MAXIMO_MENSAGENS = 500;
const ARGUMENTO_OCULTO = "--oculto";

if (!app.requestSingleInstanceLock()) app.quit();

/** @type {BaseWindow} */
let janela;
/** @type {WebContentsView} */
let barra;
/** @type {WebContentsView} */
let caixa;
let bandeja;
let saindo = false;
let novasAnteriores = 0;
/** id da conta -> { conta, view, naoLidas } */
const abas = new Map();
let config;
/** Mensagens copiadas das notificações, da mais antiga para a mais nova. */
let mensagens = [];
/** Mensagens que chegaram depois desta hora contam como novas na aba "Todas". */

// ---------- contas (abas) guardadas entre aberturas ----------

const arquivoConfig = () => path.join(app.getPath("userData"), "contas.json");

const MAXIMO_NOME = 40;
const LADO_IMAGEM = 96;
const imagemValida = (imagem) => typeof imagem === "string" && imagem.length < 200_000 && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(imagem);

const MAXIMO_SEGUNDOS = 3600;
const segundosValidos = (n) => Number.isInteger(n) && n >= 0 && n <= MAXIMO_SEGUNDOS;

function lerConfig() {
    try {
        const lido = JSON.parse(fs.readFileSync(arquivoConfig(), "utf8"));
        const contas = Array.isArray(lido.contas)
            ? lido.contas
                  .filter((c) => c && TIPOS[c.tipo] && /^[a-z]+-\d+$/.test(c.id) && typeof c.nome === "string")
                  .map(({ id, tipo, nome, imagem }) => ({
                      id,
                      tipo,
                      nome: nome.slice(0, MAXIMO_NOME),
                      ...(imagemValida(imagem) ? { imagem } : {}),
                  }))
            : [];
        return {
            contas,
            ativa: typeof lido.ativa === "string" ? lido.ativa : null,
            voltarParaTodas: lido.voltarParaTodas !== false,
            segundosParaVoltar: segundosValidos(lido.segundosParaVoltar) ? lido.segundosParaVoltar : 0,
        };
    } catch {
        const iniciais = Object.entries(TIPOS).filter(([, t]) => !t.opcional);
        return {
            contas: iniciais.map(([tipo, t]) => ({ id: `${tipo}-1`, tipo, nome: t.nome })),
            ativa: null,
            voltarParaTodas: true,
            segundosParaVoltar: 0,
        };
    }
}

function salvarConfig() {
    fs.writeFileSync(arquivoConfig(), JSON.stringify(config, null, 2));
}

// ---------- caixa de entrada "Todas" ----------

const arquivoMensagens = () => path.join(app.getPath("userData"), "mensagens.json");

function lerMensagens() {
    try {
        const lido = JSON.parse(fs.readFileSync(arquivoMensagens(), "utf8"));
        // Arquivo das versões até a 0.6, sem "lida": conta como lida o que chegou antes da última vez que Todas foi aberta.
        const vistasAte = Number(lido.vistasAte) || Date.now();
        mensagens = Array.isArray(lido.mensagens)
            ? lido.mensagens
                  .filter((m) => m && TIPOS[m.tipo])
                  // A 0.12.0 lia o texto escondido do WhatsApp ("5 mensagens não lidas") como nome da conversa.
                  .filter((m) => !/^\d+\s+mensage(m|ns)\s+não\s+lidas?$/i.test(m.titulo ?? ""))
                  .map((m) => ({ ...m, lida: typeof m.lida === "boolean" ? m.lida : m.quando <= vistasAte }))
            : [];
    } catch {
        mensagens = [];
    }
}

let gravacaoPendente;
function salvarMensagens() {
    clearTimeout(gravacaoPendente);
    gravacaoPendente = setTimeout(
        () => fs.writeFile(arquivoMensagens(), JSON.stringify({ mensagens }), () => undefined),
        1000,
    );
}

const textoLimitado = (valor, limite) => (typeof valor === "string" ? valor.slice(0, limite) : "");

function receberNotificacao(aba, dados) {
    const titulo = textoLimitado(dados?.titulo, 200);
    const corpo = textoLimitado(dados?.corpo, 2000);
    if (!titulo && !corpo) return;
    const icone = textoLimitado(dados?.icone, 100_000);
    mensagens.push({
        id: randomUUID(),
        conta: aba.conta.id,
        tipo: aba.conta.tipo,
        nomeConta: aba.conta.nome,
        ref: textoLimitado(dados?.ref, 40),
        titulo,
        corpo,
        icone: /^data:image\/(png|jpeg|webp|gif);base64,/.test(icone) ? icone : "",
        quando: Date.now(),
        lida: false,
    });
    if (mensagens.length > MAXIMO_MENSAGENS) mensagens = mensagens.slice(-MAXIMO_MENSAGENS);
    salvarMensagens();
    enviarEstado();
}

// ---------- leitura das listas de conversas ----------

// Mensagem recém-chegada fica fora da sincronização por um tempo: a lista do serviço pode ainda não mostrar ela.
const CARENCIA = 15_000;
const INTERVALO_LEITURA = 20_000;
const normalizar = (texto) =>
    (texto ?? "").normalize("NFKC").toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const mesmoTexto = (a, b) => {
    const x = normalizar(a);
    const y = normalizar(b);
    return x === y || (x.length >= 4 && y.length >= 4 && (x.includes(y) || y.includes(x)));
};

/** O serviço zerou o contador do título: tudo daquela conta foi lido, no celular ou na própria aba. */
function atualizarNaoLidas(aba, naoLidas) {
    const antes = aba.naoLidas;
    aba.naoLidas = naoLidas;
    if (antes > 0 && naoLidas === 0) {
        const limite = Date.now() - CARENCIA;
        for (const m of mensagens) if (m.conta === aba.conta.id && !m.lida && m.quando < limite) m.lida = true;
        salvarMensagens();
    }
    enviarEstado();
}

/**
 * Confere Todas com a lista de conversas do serviço: conversa sem não lidas marca as mensagens dela como lidas;
 * conversa com não lidas que não está em Todas (chegou com o programa fechado, ou sem notificação) entra.
 */
function sincronizarComLista(aba, leitura) {
    if (!leitura || !Array.isArray(leitura.conversas)) return;
    const conversas = leitura.conversas.slice(0, 80).map((c) => ({
        nome: textoLimitado(c?.nome, 200),
        previa: textoLimitado(c?.previa, 2000),
        naoLidas: Math.max(0, Math.min(9999, Number.parseInt(c?.naoLidas, 10) || 0)),
        silenciada: c?.silenciada === true,
    }));
    aba.leitura = { quando: Date.now(), conversas: conversas.length, comNaoLidas: conversas.filter((c) => c.naoLidas).length };
    const limite = Date.now() - CARENCIA;
    let mudou = false;
    for (const { nome, previa, naoLidas, silenciada } of conversas) {
        if (!nome) continue;
        const daConversa = mensagens.filter((m) => m.conta === aba.conta.id && normalizar(m.titulo) === normalizar(nome));
        if (!naoLidas) {
            for (const m of daConversa) {
                if (!m.lida && m.quando < limite) {
                    m.lida = true;
                    mudou = true;
                }
            }
            continue;
        }
        // Já está em Todas: como não lida, ou com a mesma mensagem (que a pessoa marcou como lida aqui).
        if (daConversa.some((m) => !m.lida || mesmoTexto(m.corpo, previa))) continue;
        mensagens.push({
            id: randomUUID(),
            conta: aba.conta.id,
            tipo: aba.conta.tipo,
            nomeConta: aba.conta.nome,
            ref: "",
            titulo: nome,
            corpo: previa || (naoLidas === 1 ? "1 mensagem não lida" : `${naoLidas} mensagens não lidas`),
            icone: "",
            quando: Date.now(),
            lida: false,
            // Conversa silenciada no serviço entra em Todas, mas não faz piscar a barra de tarefas.
            ...(silenciada ? { silenciada: true } : {}),
        });
        mudou = true;
    }
    if (!mudou) return;
    if (mensagens.length > MAXIMO_MENSAGENS) mensagens = mensagens.slice(-MAXIMO_MENSAGENS);
    salvarMensagens();
    enviarEstado();
}

function lerListas() {
    for (const aba of abas.values()) {
        const leitura = aba.encaixe
            ? aba.encaixe.lerConversas()
            : aba.view?.webContents.executeJavaScript(LER_CONVERSAS).catch(() => null);
        void Promise.resolve(leitura).then((resultado) => abas.get(aba.conta.id) === aba && sincronizarComLista(aba, resultado));
    }
}

function mostrarLeituraDasListas() {
    const linhas = config.contas.map((c) => {
        const leitura = abas.get(c.id)?.leitura;
        if (!leitura) return `${c.nome}: a lista ainda não foi lida (a página pode estar carregando ou sem login).`;
        const ha = Math.round((Date.now() - leitura.quando) / 1000);
        return leitura.conversas
            ? `${c.nome}: ${leitura.conversas} conversa(s) na lista, ${leitura.comNaoLidas} com não lidas (lida há ${ha} s).`
            : `${c.nome}: não achei a lista de conversas na página (lida há ${ha} s).`;
    });
    void dialog.showMessageBox(janela, {
        type: "info",
        title: "Leitura das listas",
        message: "O que o programa consegue ler da lista de conversas de cada serviço",
        detail: linhas.join("\n") || "Nenhum serviço adicionado.",
    });
}

function marcarTodasComoLidas() {
    for (const m of mensagens) m.lida = true;
    salvarMensagens();
    enviarEstado();
}

function esquecerMensagensDa(conta) {
    mensagens = mensagens.filter((m) => m.conta !== conta);
    salvarMensagens();
}

/** Abre a conversa de um grupo de mensagens de "Todas" (a primeira é a mais recente) e marca todas como lidas. */
function abrirMensagem(ids) {
    const grupo = ids.map((id) => mensagens.find((m) => m.id === id)).filter(Boolean);
    const mensagem = grupo[0];
    const aba = mensagem && abas.get(mensagem.conta);
    if (!aba) return;
    const naoLidas = grupo.filter((m) => !m.lida && m.conta === mensagem.conta);
    if (naoLidas.length) {
        for (const m of naoLidas) m.lida = true;
        salvarMensagens();
    }
    mostrar(aba.conta.id);
    if (aba.encaixe) void aba.encaixe.abrirConversa(mensagem.titulo, mensagem.ref);
    else void abrirConversaNaAba(aba.view.webContents, mensagem.titulo, mensagem.ref);
}

/**
 * Clique de mouse pelo protocolo de depuração da própria aba: a página o recebe como clique real, e ele não
 * depende de a janela estar com o foco (o sendInputEvent do Electron depende).
 */
async function clicarNaPagina(wc, { x, y }) {
    const depurador = wc.debugger;
    const jaLigado = depurador.isAttached();
    try {
        if (!jaLigado) depurador.attach("1.3");
        for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) {
            await depurador.sendCommand("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
        }
    } catch {
        // Aba fechando ou depurador ocupado: a aba já está aberta, só a conversa não.
    } finally {
        if (!jaLigado && depurador.isAttached()) depurador.detach();
    }
}

/**
 * Abre a conversa do contato: clica no nome dele na lista de conversas, como a pessoa clicaria. Sem achar o
 * nome, repete o clique na notificação original, que só existe enquanto a página não recarregou.
 */
async function abrirConversaNaAba(wc, nome, ref) {
    const ponto = nome && (await acharComEspera(() => wc.executeJavaScript(`${ACHAR_CONVERSA}(${JSON.stringify(nome)})`)));
    if (ponto) return clicarNaPagina(wc, ponto);
    if (ref) {
        await wc
            .executeJavaScript(`void window.__appMensagensAbertas?.get(${JSON.stringify(ref)})?.dispatchEvent(new Event("click"))`)
            .catch(() => {});
    }
}

async function limparMensagens() {
    const ok = await confirmar(
        "Limpar a caixa de entrada Todas?",
        "Apaga deste computador a cópia das mensagens. As conversas nos serviços não são tocadas.",
        "Limpar",
    );
    if (!ok) return;
    mensagens = [];
    salvarMensagens();
    enviarEstado();
}

// ---------- abas dos serviços ----------

// Sem os nomes "Electron" e do app no navegador: o WhatsApp Web recusa navegadores que não reconhece.
const agenteDeUsuario = (ses) => ses.getUserAgent().replace(/\s(Electron|AppMensagens|appmensagens-desktop)\/\S+/gi, "");

function prepararSessao(conta) {
    const ses = session.fromPartition(`persist:${conta.id}`);
    ses.setUserAgent(agenteDeUsuario(ses));
    // Notificações e microfone (mensagem de voz). Câmera, localização e o resto ficam negados.
    const permitir = (permissao, tiposDeMidia) =>
        permissao === "notifications" ||
        permissao === "clipboard-sanitized-write" ||
        permissao === "fullscreen" ||
        (permissao === "media" && tiposDeMidia.length > 0 && tiposDeMidia.every((t) => t === "audio"));
    ses.setPermissionRequestHandler((_wc, permissao, responder, detalhes) =>
        responder(permitir(permissao, detalhes?.mediaTypes ?? [])),
    );
    ses.setPermissionCheckHandler((_wc, permissao, _origem, detalhes) =>
        permitir(permissao, detalhes?.mediaType ? [detalhes.mediaType] : []),
    );
    return ses;
}

function abrirNoNavegador(url) {
    try {
        const { protocol } = new URL(url);
        if (protocol === "https:" || protocol === "http:") void shell.openExternal(url);
    } catch {
        // URL inválida: ignora.
    }
}

/** Área da aba em pixels físicos, relativa ao interior da janela: é o que o Windows usa para a janela encaixada. */
function areaFisica() {
    const { width, height } = janela.getContentBounds();
    const escala = screen.getDisplayMatching(janela.getBounds()).scaleFactor;
    return {
        x: Math.round(LARGURA_BARRA * escala),
        y: 0,
        width: Math.max(0, Math.round((width - LARGURA_BARRA) * escala)),
        height: Math.round(height * escala),
    };
}

const hwndDaJanela = () => Number(janela.getNativeWindowHandle().readBigUInt64LE(0));

function criarAbaEncaixada(conta) {
    const aba = { conta, view: null, encaixe: null, naoLidas: 0 };
    aba.encaixe = new Encaixe({
        url: TIPOS[conta.tipo].url,
        perfil: path.join(app.getPath("userData"), "navegador", conta.id),
        pai: hwndDaJanela,
        origens: TIPOS[conta.tipo].origens ?? [],
        aoNotificar: (dados) => receberNotificacao(aba, dados),
        aoClicar: () => {
            mostrarJanela();
            mostrar(conta.id);
        },
        aoMudarTitulo: (titulo) => atualizarNaoLidas(aba, naoLidasDoTitulo(titulo)),
        aoFalhar: (erro) =>
            void dialog.showMessageBox(janela, { type: "error", message: `Não consegui abrir o ${conta.nome}.`, detail: erro }),
    });
    abas.set(conta.id, aba);
    // Começa já ao abrir o programa, escondido, para as notificações chegarem desde o início.
    if (Encaixe.disponivel()) aba.encaixe.iniciar();
}

function criarAba(conta) {
    if (TIPOS[conta.tipo].encaixado) return criarAbaEncaixada(conta);
    prepararSessao(conta);
    const view = new WebContentsView({
        webPreferences: {
            partition: `persist:${conta.id}`,
            preload: path.join(__dirname, "barra", "preload-servico.js"),
            contextIsolation: true,
            sandbox: true,
            nodeIntegration: false,
            spellcheck: true,
        },
    });
    const wc = view.webContents;
    // Link externo abre no navegador do Windows, não dentro do programa.
    wc.setWindowOpenHandler(({ url }) => {
        abrirNoNavegador(url);
        return { action: "deny" };
    });
    wc.on("page-title-updated", (_evento, titulo) => {
        const aba = abas.get(conta.id);
        if (!aba) return;
        atualizarNaoLidas(aba, naoLidasDoTitulo(titulo));
    });
    wc.on("render-process-gone", (_evento, detalhes) => {
        if (detalhes.reason !== "clean-exit") wc.reload();
    });
    // Uma aba que nunca apareceu fica com a página em 0×0, e a lista de conversas dela não pode ser lida. Por isso
    // cada aba é desenhada uma vez por baixo das outras e só então escondida; depois disso, mantém o tamanho.
    const aba = { conta, view, naoLidas: 0, aquecendo: true };
    janela.contentView.addChildView(view, 0);
    const aquecida = () => {
        if (!aba.aquecendo) return;
        aba.aquecendo = false;
        if (config.ativa !== conta.id) view.setVisible(false);
    };
    wc.once("did-finish-load", () => setTimeout(aquecida, 3000));
    setTimeout(aquecida, 30_000);
    void wc.loadURL(TIPOS[conta.tipo].url);
    abas.set(conta.id, aba);
}

/** @param {{ focar?: boolean }} [opcoes] focar: false para não puxar o teclado (a janela está sem foco). */
function mostrar(id, { focar = true } = {}) {
    const destino = abas.get(id);
    // Sem Edge nem Chrome, o serviço encaixado abre no navegador padrão.
    if (destino?.encaixe && !Encaixe.disponivel()) return abrirNoNavegador(TIPOS[destino.conta.tipo].url);
    if (id !== TODAS && !destino) id = TODAS;
    config.ativa = id;
    for (const [idAba, aba] of abas) {
        aba.view?.setVisible(idAba === id || aba.aquecendo);
        if (aba.encaixe && idAba !== id) aba.encaixe.esconder();
    }
    caixa.setVisible(id === TODAS);
    // A que aparece fica por cima das abas que ainda estão sendo aquecidas.
    janela.contentView.addChildView(id === TODAS ? caixa : destino.view ?? caixa);
    posicionar();
    if (destino?.encaixe && id !== TODAS) destino.encaixe.mostrar(areaFisica());
    if (focar) (id === TODAS ? caixa : abas.get(id).view)?.webContents.focus();
    salvarConfig();
    enviarEstado();
}

function posicionar() {
    const { width, height } = janela.getContentBounds();
    const conteudo = { x: LARGURA_BARRA, y: 0, width: Math.max(0, width - LARGURA_BARRA), height };
    barra.setBounds({ x: 0, y: 0, width: LARGURA_BARRA, height });
    caixa.setBounds(conteudo);
    for (const { view } of abas.values()) view?.setBounds(conteudo);
    abas.get(config.ativa)?.encaixe?.posicionar(areaFisica());
}

const naoLidasQueAvisam = () => mensagens.filter((m) => !m.lida && !m.silenciada).length;

function enviarEstado() {
    // O nome e a imagem da conta vêm por último: são os que a pessoa escolheu, por cima dos do serviço.
    const contas = config.contas.map((c) => ({
        ...TIPOS[c.tipo],
        ...c,
        url: undefined,
        origens: undefined,
        nomeServico: TIPOS[c.tipo].nome,
        renomeada: !nomePadrao(c),
        naoLidas: abas.get(c.id)?.naoLidas ?? 0,
    }));
    const total = contas.reduce((soma, c) => soma + c.naoLidas, 0);
    const novas = mensagens.filter((m) => !m.lida).length;
    barra.webContents.send("estado", { contas, ativa: config.ativa, novas });
    caixa.webContents.send("mensagens", {
        mensagens: mensagens.map((m) => ({ ...m, ...TIPOS[m.tipo], url: undefined, origens: undefined })),
        contas,
    });
    janela.setTitle(total ? `(${total}) AppMensagens` : "AppMensagens");
    bandeja?.setToolTip(total ? `AppMensagens: ${total} não lida(s)` : "AppMensagens");
    // Pisca o botão na barra de tarefas a cada mensagem nova em Todas, menos das conversas silenciadas no serviço.
    // O contador do título não entra: ele também conta as silenciadas. Para de piscar quando a janela ganha o foco.
    const paraAvisar = naoLidasQueAvisam();
    if (paraAvisar > novasAnteriores && !janela.isFocused()) janela.flashFrame(true);
    novasAnteriores = paraAvisar;
}

function adicionarConta(tipo) {
    let n = 1;
    while (config.contas.some((c) => c.id === `${tipo}-${n}`)) n++;
    const conta = { id: `${tipo}-${n}`, tipo, nome: n === 1 ? TIPOS[tipo].nome : `${TIPOS[tipo].nome} ${n}` };
    config.contas.push(conta);
    criarAba(conta);
    salvarConfig();
    mostrar(conta.id);
}

async function confirmar(mensagem, detalhe, botao) {
    const { response } = await dialog.showMessageBox(janela, {
        type: "warning",
        buttons: [botao, "Cancelar"],
        defaultId: 1,
        cancelId: 1,
        message: mensagem,
        detail: detalhe,
    });
    return response === 0;
}

async function sairDaConta(id) {
    const aba = abas.get(id);
    if (!aba) return;
    const ok = await confirmar(
        `Sair da conta em "${aba.conta.nome}"?`,
        "O login desta aba é apagado deste computador. Para voltar, será preciso entrar de novo (no WhatsApp, ler o QR code).",
        "Sair da conta",
    );
    if (!ok) return;
    esquecerMensagensDa(id);
    if (aba.encaixe) {
        await aba.encaixe.apagarPerfil();
        aba.naoLidas = 0;
        if (config.ativa === id) aba.encaixe.mostrar(areaFisica());
        else aba.encaixe.iniciar();
    } else {
        await aba.view.webContents.session.clearStorageData();
        void aba.view.webContents.loadURL(TIPOS[aba.conta.tipo].url);
    }
    enviarEstado();
}

async function removerAba(id) {
    const aba = abas.get(id);
    if (!aba) return;
    const ok = await confirmar(
        `Remover a aba "${aba.conta.nome}"?`,
        "A aba some e o login dela é apagado deste computador.",
        "Remover",
    );
    if (!ok) return;
    if (aba.encaixe) await aba.encaixe.descartar();
    if (aba.view) {
        await aba.view.webContents.session.clearStorageData();
        janela.contentView.removeChildView(aba.view);
        aba.view.webContents.close();
    }
    abas.delete(id);
    esquecerMensagensDa(id);
    config.contas = config.contas.filter((c) => c.id !== id);
    mostrar(config.ativa === id ? TODAS : config.ativa);
}

function menuDaConta(id) {
    const aba = abas.get(id);
    if (!aba) return;
    const recarregar = aba.encaixe
        ? () => {
              aba.encaixe.encerrar();
              if (config.ativa === id) aba.encaixe.mostrar(areaFisica());
              else aba.encaixe.iniciar();
          }
        : () => aba.view.webContents.reload();
    Menu.buildFromTemplate([
        { label: "Renomear…", click: () => abrirRenomear(id) },
        { label: "Mudar imagem…", click: () => void escolherImagem(id) },
        ...(aba.conta.imagem ? [{ label: "Remover imagem", click: () => trocarImagem(id, undefined) }] : []),
        { type: "separator" },
        { label: "Recarregar", click: recarregar },
        { label: "Sair da conta…", click: () => void sairDaConta(id) },
        { type: "separator" },
        { label: "Remover aba…", click: () => void removerAba(id) },
    ]).popup({ window: janela });
}

// ---------- nome e imagem de cada botão ----------

/** Nome dado pelo programa ("WhatsApp", "WhatsApp 2"), e não pela pessoa. */
function nomePadrao(conta) {
    const servico = TIPOS[conta.tipo].nome;
    return conta.nome === servico || (conta.nome.startsWith(`${servico} `) && /^\d+$/.test(conta.nome.slice(servico.length + 1)));
}

let dialogoRenomear = null;
let contaRenomeando = null;

function abrirRenomear(id) {
    const aba = abas.get(id);
    if (!aba) return;
    dialogoRenomear?.close();
    contaRenomeando = id;
    dialogoRenomear = new BrowserWindow({
        parent: janela,
        modal: true,
        // Tamanho da área útil, sem a moldura do Windows: o formulário tem cerca de 175 px de altura.
        useContentSize: true,
        width: 380,
        height: 184,
        resizable: false,
        minimizable: false,
        maximizable: false,
        show: false,
        title: `Renomear ${aba.conta.nome}`,
        icon: ICONE,
        autoHideMenuBar: true,
        webPreferences: { preload: path.join(__dirname, "dialogo", "preload.js"), contextIsolation: true, sandbox: true },
    });
    dialogoRenomear.setMenu(null);
    dialogoRenomear.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    dialogoRenomear.webContents.on("will-navigate", (evento) => evento.preventDefault());
    dialogoRenomear.once("ready-to-show", () => dialogoRenomear?.show());
    dialogoRenomear.on("closed", () => {
        dialogoRenomear = null;
        contaRenomeando = null;
        abas.get(config.ativa)?.encaixe?.focar();
    });
    void dialogoRenomear.loadFile(path.join(__dirname, "dialogo", "index.html"), { query: { nome: aba.conta.nome } });
}

let janelaConfiguracoes = null;

function abrirConfiguracoes() {
    if (janelaConfiguracoes) return janelaConfiguracoes.focus();
    janelaConfiguracoes = new BrowserWindow({
        parent: janela,
        modal: true,
        useContentSize: true,
        width: 470,
        height: 353,
        resizable: false,
        minimizable: false,
        maximizable: false,
        show: false,
        title: "Configurações",
        icon: ICONE,
        autoHideMenuBar: true,
        webPreferences: { preload: path.join(__dirname, "configuracoes", "preload.js"), contextIsolation: true, sandbox: true },
    });
    janelaConfiguracoes.setMenu(null);
    janelaConfiguracoes.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    janelaConfiguracoes.webContents.on("will-navigate", (evento) => evento.preventDefault());
    janelaConfiguracoes.once("ready-to-show", () => janelaConfiguracoes?.show());
    janelaConfiguracoes.on("closed", () => {
        janelaConfiguracoes = null;
        abas.get(config.ativa)?.encaixe?.focar();
    });
    void janelaConfiguracoes.loadFile(path.join(__dirname, "configuracoes", "index.html"), {
        query: {
            versao: require("./package.json").version,
            voltarParaTodas: config.voltarParaTodas ? "1" : "0",
            segundosParaVoltar: String(config.segundosParaVoltar),
        },
    });
}

function renomear(id, nome) {
    const aba = abas.get(id);
    const limpo = typeof nome === "string" ? nome.trim().slice(0, MAXIMO_NOME) : "";
    if (!aba || !limpo) return;
    aba.conta.nome = limpo;
    for (const m of mensagens) if (m.conta === id) m.nomeConta = limpo;
    salvarConfig();
    salvarMensagens();
    enviarEstado();
}

async function escolherImagem(id) {
    const { canceled, filePaths } = await dialog.showOpenDialog(janela, {
        title: "Escolher a imagem do botão",
        properties: ["openFile"],
        filters: [{ name: "Imagens", extensions: ["png", "jpg", "jpeg", "gif", "webp", "bmp", "ico"] }],
    });
    if (canceled || !filePaths[0]) return;
    const original = nativeImage.createFromPath(filePaths[0]);
    if (original.isEmpty()) {
        await dialog.showMessageBox(janela, { type: "error", message: "Não consegui abrir essa imagem.", detail: "Use um arquivo PNG, JPG, GIF, WEBP, BMP ou ICO." });
        return;
    }
    // Recorte quadrado do centro, reduzido: o botão tem 48 px, e 96 px cobrem telas com escala de até 200%.
    const { width, height } = original.getSize();
    const lado = Math.min(width, height);
    const quadrada = original.crop({ x: Math.floor((width - lado) / 2), y: Math.floor((height - lado) / 2), width: lado, height: lado });
    trocarImagem(id, quadrada.resize({ width: LADO_IMAGEM, height: LADO_IMAGEM }).toDataURL());
}

function trocarImagem(id, imagem) {
    const aba = abas.get(id);
    if (!aba) return;
    if (imagemValida(imagem)) aba.conta.imagem = imagem;
    else delete aba.conta.imagem;
    salvarConfig();
    enviarEstado();
}

function menuAdicionar() {
    Menu.buildFromTemplate(
        Object.entries(TIPOS).map(([tipo, t]) => ({ label: `Adicionar ${t.nome}`, click: () => adicionarConta(tipo) })),
    ).popup({ window: janela });
}

// ---------- janela, barra lateral e bandeja ----------

function mostrarJanela() {
    if (janela.isMinimized()) janela.restore();
    janela.show();
    janela.focus();
}

function criarJanela() {
    // Aberto pelo Windows ao entrar (--oculto), começa só na bandeja.
    janela = new BaseWindow({
        width: 1280,
        height: 820,
        minWidth: 640,
        minHeight: 480,
        title: "AppMensagens",
        icon: ICONE,
        show: !process.argv.includes(ARGUMENTO_OCULTO),
    });
    janela.setMenu?.(null);

    barra = new WebContentsView({
        webPreferences: { preload: path.join(__dirname, "barra", "preload.js"), contextIsolation: true, sandbox: true },
    });
    barra.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    barra.webContents.on("will-navigate", (evento) => evento.preventDefault());
    janela.contentView.addChildView(barra);
    barra.webContents.on("did-finish-load", enviarEstado);
    void barra.webContents.loadFile(path.join(__dirname, "barra", "index.html"));

    caixa = new WebContentsView({
        webPreferences: { preload: path.join(__dirname, "caixa", "preload.js"), contextIsolation: true, sandbox: true },
    });
    caixa.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    caixa.webContents.on("will-navigate", (evento) => evento.preventDefault());
    caixa.setVisible(false);
    janela.contentView.addChildView(caixa);
    caixa.webContents.on("did-finish-load", enviarEstado);
    void caixa.webContents.loadFile(path.join(__dirname, "caixa", "index.html"));

    for (const conta of config.contas) criarAba(conta);
    mostrar(config.ativa ?? TODAS);

    janela.on("resize", posicionar);
    // Ao voltar para a janela, o Electron põe o teclado nas abas dele: devolve ao navegador encaixado.
    janela.on("focus", () =>
        setTimeout(() => {
            const ativa = abas.get(config.ativa);
            if (ativa?.encaixe) return ativa.encaixe.focar();
            // Escondido enquanto a janela estava sem foco, o Google Chat pode ter ficado com o teclado.
            for (const aba of abas.values()) aba.encaixe?.liberarTeclado();
            (ativa?.view ?? caixa).webContents.focus();
        }, 0),
    );
    // Ao passar para um monitor com outra escala, a área em pixels físicos muda.
    janela.on("moved", posicionar);
    janela.on("focus", () => janela.flashFrame(false));
    // Volta para Todas depois do tempo sem foco escolhido nas configurações; voltar à janela antes cancela.
    janela.on("blur", () => {
        clearTimeout(esperaParaVoltar);
        esperaParaVoltar = setTimeout(voltarParaTodasSeSaiu, Math.max(400, config.segundosParaVoltar * 1000));
    });
    janela.on("focus", () => clearTimeout(esperaParaVoltar));
    // Fechar só esconde: o programa segue na bandeja recebendo as notificações.
    janela.on("close", (evento) => {
        if (saindo) return;
        evento.preventDefault();
        janela.hide();
    });
}

/**
 * A pessoa foi para outro programa: a janela volta para Todas. Diálogos do próprio programa (renomear, Configurações,
 * escolher imagem) e o navegador encaixado do Google Chat, com os menus dele, contam como a mesma janela.
 */
let esperaParaVoltar;

function voltarParaTodasSeSaiu() {
    if (!config.voltarParaTodas || saindo || config.ativa === TODAS || janela.isFocused()) return;
    const pid = processoEmPrimeiroPlano();
    if (!pid || pid === process.pid) return;
    if ([...abas.values()].some((aba) => aba.encaixe?.processo?.pid === pid)) return;
    mostrar(TODAS, { focar: false });
}

function criarBandeja() {
    bandeja = new Tray(nativeImage.createFromPath(ICONE).resize({ width: 16, height: 16 }));
    bandeja.setToolTip("AppMensagens");
    bandeja.setContextMenu(
        Menu.buildFromTemplate([
            { label: "Abrir AppMensagens", click: mostrarJanela },
            { label: "Configurações…", click: () => (mostrarJanela(), abrirConfiguracoes()) },
            { type: "separator" },
            {
                label: "Iniciar com o Windows",
                type: "checkbox",
                checked: app.getLoginItemSettings({ args: [ARGUMENTO_OCULTO] }).openAtLogin,
                click: (item) => app.setLoginItemSettings({ openAtLogin: item.checked, args: [ARGUMENTO_OCULTO] }),
            },
            { label: "Leitura das listas…", click: () => (mostrarJanela(), mostrarLeituraDasListas()) },
            { type: "separator" },
            { label: "Sair", click: () => app.quit() },
        ]),
    );
    bandeja.on("click", mostrarJanela);
}

// Só a barra lateral fala com o processo principal.
const daBarra = (evento) => evento.sender === barra?.webContents;

ipcMain.on("selecionar", (evento, id) => daBarra(evento) && typeof id === "string" && mostrar(id));
ipcMain.on("menu-da-conta", (evento, id) => daBarra(evento) && typeof id === "string" && menuDaConta(id));
ipcMain.on("adicionar", (evento) => daBarra(evento) && menuAdicionar());
ipcMain.on("configuracoes", (evento) => daBarra(evento) && abrirConfiguracoes());
ipcMain.on("configurar", (evento, opcoes) => {
    if (evento.sender !== janelaConfiguracoes?.webContents || !opcoes) return;
    if (typeof opcoes.voltarParaTodas === "boolean") config.voltarParaTodas = opcoes.voltarParaTodas;
    if (segundosValidos(opcoes.segundosParaVoltar)) config.segundosParaVoltar = opcoes.segundosParaVoltar;
    salvarConfig();
});
const daCaixa = (evento) => evento.sender === caixa?.webContents;
const abaDoRemetente = (evento) => [...abas.values()].find((a) => a.view?.webContents === evento.sender);

ipcMain.on("abrir-mensagem", (evento, ids) => {
    const valido = Array.isArray(ids) && ids.length > 0 && ids.length <= MAXIMO_MENSAGENS && ids.every((id) => typeof id === "string");
    if (daCaixa(evento) && valido) abrirMensagem(ids);
});
ipcMain.on("limpar-mensagens", (evento) => daCaixa(evento) && void limparMensagens());
ipcMain.on("marcar-lidas", (evento) => daCaixa(evento) && marcarTodasComoLidas());
ipcMain.on("renomear", (evento, nome) => {
    if (!dialogoRenomear || evento.sender !== dialogoRenomear.webContents) return;
    renomear(contaRenomeando, nome);
    dialogoRenomear.close();
});
ipcMain.on("notificacao-nova", (evento, dados) => {
    const aba = abaDoRemetente(evento);
    if (aba) receberNotificacao(aba, dados);
});
ipcMain.on("notificacao-clicada", (evento) => {
    const aba = abaDoRemetente(evento);
    if (!aba) return;
    mostrarJanela();
    mostrar(aba.conta.id);
});

app.on("second-instance", () => janela && mostrarJanela());
app.on("before-quit", () => {
    saindo = true;
    for (const aba of abas.values()) aba.encaixe?.encerrar();
    if (gravacaoPendente) {
        clearTimeout(gravacaoPendente);
        fs.writeFileSync(arquivoMensagens(), JSON.stringify({ mensagens }));
    }
});
app.on("window-all-closed", () => app.quit());

app.whenReady().then(() => {
    app.setAppUserModelId("com.appmensagens.desktop");
    config = lerConfig();
    lerMensagens();
    novasAnteriores = naoLidasQueAvisam(); // as que já estavam não lidas não fazem piscar
    criarJanela();
    criarBandeja();
    setInterval(lerListas, INTERVALO_LEITURA);
});
