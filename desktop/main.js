const { app, BaseWindow, BrowserWindow, WebContentsView, Menu, Tray, clipboard, dialog, ipcMain, nativeImage, screen, session, shell } = require("electron");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { ACHAR_CONVERSA, ACHAR_PESQUISA, PRIMEIRO_RESULTADO, PONTO_DA_MENSAGEM, BOTAO_REAGIR, EMOJI_DA_REACAO, MAIS_REACOES, ROLAR_SELETOR, TOCAR_AUDIO, LER_CONVERSAS, LER_LISTA_INTEIRA, PARAR_LEITURA, LISTA_NO_TOPO, LER_CONVERSA_ABERTA, acharComEspera, pausa } = require("./conversa");
const { Encaixe, processoEmPrimeiroPlano } = require("./encaixe");
const { ehNumero, ligarNumeros } = require("./numeros");
const { PonteMcp } = require("./ponte-mcp");
const { TIPOS, naoLidasDoTitulo } = require("./servicos");

const LARGURA_BARRA = 72;
const ICONE = path.join(__dirname, "icone.png");
const MAXIMO_MENSAGENS = 500;
const ARGUMENTO_OCULTO = "--oculto";
const NO_MAC = process.platform === "darwin";

// Já aberto: o outro traz a janela dele, e este sai sem criar nada. Com app.quit(), este ainda chegava a abrir
// outra janela e a gravar por cima dos dados do primeiro.
const primeiraInstancia = app.requestSingleInstanceLock();
if (!primeiraInstancia) app.exit(0);

// No Windows, o Chromium para de desenhar a janela que acha estar coberta (pelo navegador, pela janela encaixada do
// Google Chat): as páginas dos serviços paravam no meio, a janela ficava em branco, a lista vinha vazia e os cliques
// da tela única e do Claude não abriam conversa. O programa trabalha nas páginas por trás: elas têm de seguir vivas.
app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");
app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.commandLine.appendSwitch("disable-background-timer-throttling");
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
// Teto, em MB, das imagens já abertas guardadas na placa de vídeo: sem ele, as abas dos serviços, sempre vivas,
// acumulavam centenas de MB. Passando disso, a imagem é aberta de novo quando reaparece.
app.commandLine.appendSwitch("force-gpu-mem-discardable-limit-mb", "64");

/** @type {BaseWindow} */
let janela;
/** @type {WebContentsView} */
let barra;
let bandeja;
let saindo = false;
/** @type {PonteMcp | undefined} */
let ponte;
let novasAnteriores = 0;
/** id da conta -> { conta, view, naoLidas } */
const abas = new Map();
let config;
/** Mensagens copiadas das notificações, da mais antiga para a mais nova. */
let mensagens = [];

// ---------- contas (abas) guardadas entre aberturas ----------

const arquivoConfig = () => path.join(app.getPath("userData"), "contas.json");
// Cópia do que só esta versão guarda (uso de cada conta, número marcado, acesso do Claude, importantes): a versão
// antiga do programa regrava contas.json sem esses campos, e daqui eles voltam.
const arquivoExtras = () => path.join(app.getPath("userData"), "contas-extras.json");

function lerExtras() {
    try {
        const lido = JSON.parse(fs.readFileSync(arquivoExtras(), "utf8"));
        return { contas: lido?.contas && typeof lido.contas === "object" ? lido.contas : {}, importantes: lido?.importantes, ignoradas: lido?.ignoradas };
    } catch {
        return { contas: {}, importantes: undefined, ignoradas: undefined };
    }
}

const MAXIMO_NOME = 40;
const LADO_IMAGEM = 96;
const imagemValida = (imagem) => typeof imagem === "string" && imagem.length < 200_000 && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(imagem);

const MAXIMO_SEGUNDOS = 3600;
const segundosValidos = (n) => Number.isInteger(n) && n >= 0 && n <= MAXIMO_SEGUNDOS;

function lerConfig() {
    try {
        const lido = JSON.parse(fs.readFileSync(arquivoConfig(), "utf8"));
        const extras = lerExtras();
        // Conta sem nenhum dos campos desta versão: foi a versão antiga que regravou; recupera da cópia.
        const comExtras = (c) =>
            c.uso === undefined && c.numeroMarcado === undefined && c.acessoClaude === undefined ? { ...extras.contas[c.id], ...c } : c;
        if (!Array.isArray(lido.importantes) && Array.isArray(extras.importantes)) lido.importantes = extras.importantes;
        if (!Array.isArray(lido.ignoradas) && Array.isArray(extras.ignoradas)) lido.ignoradas = extras.ignoradas;
        const contas = Array.isArray(lido.contas)
            ? lido.contas
                  .filter((c) => c && TIPOS[c.tipo] && /^[a-z]+-\d+$/.test(c.id) && typeof c.nome === "string")
                  .map(comExtras)
                  .map(({ id, tipo, nome, imagem, uso, numeroMarcado, acessoClaude }) => ({
                      id,
                      tipo,
                      nome: nome.slice(0, MAXIMO_NOME),
                      ...(imagemValida(imagem) ? { imagem } : {}),
                      ...(USOS.includes(uso) ? { uso } : {}),
                      ...(typeof numeroMarcado === "string" && /^\d{6,20}$/.test(numeroMarcado) ? { numeroMarcado } : {}),
                      ...(typeof acessoClaude === "boolean" ? { acessoClaude } : {}),
                  }))
            : [];
        return {
            contas,
            ativa: typeof lido.ativa === "string" ? lido.ativa : null,
            // Antes da 0.19, a volta era para a aba Todas: a escolha feita lá continua valendo.
            voltarParaTelaUnica: (lido.voltarParaTelaUnica ?? lido.voltarParaTodas) !== false,
            // Padrão desde a 0.20: o clique na tela única leva à conversa no mensageiro. Quem tinha a opção gravada
            // desligada (o programa grava todas as opções, mesmo sem a pessoa mexer) passa a ter ligada uma vez;
            // depois disso, desligar continua valendo.
            abrirNoMensageiro: (Number(lido.padroes) || 0) < 1 || lido.abrirNoMensageiro !== false,
            padroes: 2,
            mcp: lido.mcp !== false,
            // Conversas marcadas como importantes na tela única ("conta|nome"): ficam sempre no topo.
            importantes: Array.isArray(lido.importantes)
                ? lido.importantes.filter((c) => typeof c === "string" && c.length < 300).slice(0, 300)
                : [],
            // Conversas ignoradas na tela única ("conta|nome"): saem da lista e não contam como novas.
            ignoradas: Array.isArray(lido.ignoradas)
                ? lido.ignoradas.filter((c) => typeof c === "string" && c.length < 300).slice(0, 300)
                : [],
            // Número que o WhatsApp mostra no aviso ("conta|número") -> nome da mesma conversa na lista dele.
            nomesDosNumeros: Object.fromEntries(
                Object.entries(lido.nomesDosNumeros ?? {})
                    .filter(([chave, nome]) => chave.length < 300 && typeof nome === "string" && nome && nome.length <= 200)
                    .slice(-300),
            ),
            // Padrão: 30 segundos sem foco para voltar à tela única. Quem tinha o 0 gravado (o antigo padrão) passa a
            // ter 30 uma vez; depois disso, a escolha da pessoa vale.
            segundosParaVoltar:
                (Number(lido.padroes) || 0) < 2 && !lido.segundosParaVoltar
                    ? 30
                    : segundosValidos(lido.segundosParaVoltar) ? lido.segundosParaVoltar : 30,
        };
    } catch {
        const iniciais = Object.entries(TIPOS).filter(([, t]) => !t.opcional);
        return {
            contas: iniciais.map(([tipo, t]) => ({ id: `${tipo}-1`, tipo, nome: t.nome })),
            ativa: null,
            voltarParaTelaUnica: true,
            abrirNoMensageiro: true,
            padroes: 2,
            mcp: true,
            importantes: [],
            ignoradas: [],
            nomesDosNumeros: {},
            segundosParaVoltar: 30,
        };
    }
}

// ---------- uso de cada conta e acesso do Claude (MCP) ----------

const USOS = ["empresarial", "particular"];

/** Sem escolha da pessoa no menu: WhatsApp só o empresarial; os outros serviços, sim. */
const liberadaPorPadrao = (conta) => conta.tipo !== "whatsapp" || conta.uso === "empresarial";
/** O que a pessoa escolheu no menu da aba, ou a regra padrão. */
const acessoEscolhido = (conta) => conta.acessoClaude ?? liberadaPorPadrao(conta);

/**
 * Regra de acesso do Claude a uma conta, decidida aqui no programa (e não no servidor MCP), para valer seja qual
 * for o cliente que pedir:
 * - WhatsApp: só a conta marcada como empresarial, a menos que a pessoa libere outra no menu da aba. Conta sem
 *   marcação fica bloqueada. Se o número logado mudou desde a marcação, bloqueia até a pessoa marcar de novo.
 * - Demais serviços: liberados, a menos que a pessoa bloqueie no menu da aba.
 */
function acessoDoClaude(conta) {
    const aba = abas.get(conta.id);
    if (!config.mcp) return { liberado: false, motivo: "O acesso do Claude está desligado no ícone da bandeja." };
    if (conta.numeroMarcado && aba?.numero && aba.numero !== conta.numeroMarcado) {
        return {
            liberado: false,
            motivo: `O número logado nesta aba (${aba.numero}) não é o que estava quando ela foi marcada (${conta.numeroMarcado}). Marque o uso da aba de novo.`,
        };
    }
    if (conta.acessoClaude === false) return { liberado: false, motivo: "Bloqueada pela pessoa no menu da aba." };
    if (conta.tipo !== "whatsapp" || conta.acessoClaude === true) return { liberado: true, motivo: "" };
    if (conta.uso === "empresarial") return { liberado: true, motivo: "" };
    return {
        liberado: false,
        motivo:
            conta.uso === "particular"
                ? "WhatsApp particular: só com autorização da pessoa, dada no menu da aba (Acesso do Claude)."
                : "WhatsApp sem uso marcado: marque como empresarial ou particular no menu da aba.",
    };
}

function marcarUso(id, uso) {
    const aba = abas.get(id);
    if (!aba) return;
    if (USOS.includes(uso)) aba.conta.uso = uso;
    else delete aba.conta.uso;
    // Marcar o uso vale para quem está logado agora: a autorização dada antes fica para trás.
    delete aba.conta.acessoClaude;
    if (aba.numero) aba.conta.numeroMarcado = aba.numero;
    else delete aba.conta.numeroMarcado;
    salvarConfig();
    enviarEstado();
}

async function mudarAcessoDoClaude(id, liberar) {
    const aba = abas.get(id);
    if (!aba) return;
    const { conta } = aba;
    if (liberar && conta.tipo === "whatsapp" && conta.uso !== "empresarial") {
        const ok = await confirmar(
            `Deixar o Claude acessar "${conta.nome}"?`,
            `Esta aba ${conta.uso === "particular" ? "está marcada como particular" : "não está marcada como empresarial"}. ` +
                "O Claude poderá ler as conversas dela e enviar mensagens por ela, até você desmarcar esta opção.",
            "Liberar",
        );
        if (!ok) return;
    }
    // Volta para a regra padrão quando ela já dá o mesmo resultado: assim a marcação de uso continua mandando.
    if (liberar === liberadaPorPadrao(conta)) delete conta.acessoClaude;
    else conta.acessoClaude = liberar;
    if (aba.numero) conta.numeroMarcado = aba.numero;
    salvarConfig();
    enviarEstado();
}

/** Número logado no WhatsApp Web, lido do armazenamento da página ("5541999999999:12@c.us"). */
const LER_NUMERO_WHATSAPP = `(() => {
    for (const chave of ["last-wid-md", "last-wid"]) {
        const valor = localStorage.getItem(chave);
        const achado = valor && /(\\d{6,20})[:@]/.exec(valor);
        if (achado) return achado[1];
    }
    return "";
})()`;

async function lerNumero(aba) {
    if (aba.conta.tipo !== "whatsapp" || !aba.view) return;
    const numero = await aba.view.webContents.executeJavaScript(LER_NUMERO_WHATSAPP).catch(() => "");
    if (typeof numero !== "string" || !/^\d{6,20}$/.test(numero) || numero === aba.numero) return;
    aba.numero = numero;
    // Marcada antes de o número aparecer (página ainda carregando na hora): fica com o primeiro número lido.
    if ((aba.conta.uso || aba.conta.acessoClaude !== undefined) && !aba.conta.numeroMarcado) {
        aba.conta.numeroMarcado = numero;
        salvarConfig();
    }
    enviarEstado();
}

function reordenar(ids) {
    const atuais = config.contas.map((c) => c.id);
    const valido = ids.length === atuais.length && new Set(ids).size === ids.length && ids.every((id) => atuais.includes(id));
    if (!valido) return enviarEstado();
    config.contas = ids.map((id) => config.contas.find((c) => c.id === id));
    salvarConfig();
    enviarEstado();
}

function moverConta(id, passo) {
    const ids = config.contas.map((c) => c.id);
    const de = ids.indexOf(id);
    const para = de + passo;
    if (de < 0 || para < 0 || para >= ids.length) return;
    [ids[de], ids[para]] = [ids[para], ids[de]];
    reordenar(ids);
}

function salvarConfig() {
    fs.writeFileSync(arquivoConfig(), JSON.stringify(config, null, 2));
    const contas = Object.fromEntries(
        config.contas.map(({ id, uso, numeroMarcado, acessoClaude }) => [id, { uso, numeroMarcado, acessoClaude }]),
    );
    fs.writeFileSync(arquivoExtras(), JSON.stringify({ contas, importantes: config.importantes, ignoradas: config.ignoradas }, null, 2));
}

// ---------- mensagens recebidas (copiadas das notificações) ----------

const arquivoMensagens = () => path.join(app.getPath("userData"), "mensagens.json");

/** O texto que a sincronização com a lista põe quando não há prévia: "1 mensagem não lida", "3 mensagens não lidas". */
const avisoGenerico = (corpo) => /^\d+ mensage(m|ns) não lidas?$/i.test((corpo ?? "").trim());

const iniciaisDoNome = (texto) => (texto ?? "").trim().split(/\s+/).map((p) => p[0] ?? "").join("").toUpperCase();

function lerMensagens() {
    try {
        const lido = JSON.parse(fs.readFileSync(arquivoMensagens(), "utf8"));
        // Arquivo das versões até a 0.6, sem "lida": conta como lida o que chegou antes da última vez que a antiga aba Todas foi aberta.
        const vistasAte = Number(lido.vistasAte) || Date.now();
        mensagens = Array.isArray(lido.mensagens)
            ? lido.mensagens
                  .filter((m) => m && TIPOS[m.tipo])
                  // A 0.12.0 lia o texto escondido do WhatsApp ("5 mensagens não lidas") como nome da conversa.
                  .filter((m) => !/^\d+\s+mensage(m|ns)\s+não\s+lidas?$/i.test(m.titulo ?? ""))
                  // Google Chat: o aviso genérico ("1 mensagem não lida") só vem da leitura da lista, que volta a criá-lo
                  // se a conversa seguir com mensagem nova. Os da leitura antiga (que pegava "Google Drive", dos Apps,
                  // e avisos soltos como conversa) saem aqui.
                  .filter((m) => !(m.tipo === "googlechat" && !m.ref && avisoGenerico(m.corpo)))
                  // Até a 0.21.0, a foto ainda sem carregar fazia as iniciais dela ("MD") virarem o nome da conversa,
                  // e o nome de verdade virar a prévia.
                  .filter((m) => !(!m.ref && /^\p{Lu}{1,3}$/u.test(m.titulo ?? "") && iniciaisDoNome(m.corpo).startsWith(m.titulo)))
                  // Até a 0.22.4, o mesmo com a letra da foto de quem não tem nome salvo ("T") e o número.
                  .filter((m) => !(!m.ref && /^\p{Lu}{1,3}$/u.test(m.titulo ?? "") && ehNumero(m.corpo)))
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

/** O nome da conversa na lista do serviço, quando o aviso traz só o número dela. */
function nomeNaLista(aba, titulo) {
    if (aba.conta.tipo !== "whatsapp" || !ehNumero(titulo)) return titulo;
    const nome = config.nomesDosNumeros[chaveDaConversa(aba.conta.id, titulo)];
    // Contato renomeado ou apagado no WhatsApp: o nome de antes não vale mais.
    const naLista = (n) => (aba.conversas ?? []).some((c) => normalizar(c.nome) === normalizar(n));
    return nome && naLista(nome) && !naLista(titulo) ? nome : titulo;
}

/** Junta à conversa da lista os avisos que chegaram só com o número dela. Devolve true se juntou algum. */
function juntarNumeros(aba) {
    if (aba.conta.tipo !== "whatsapp") return false;
    const daConta = mensagens.filter((m) => m.conta === aba.conta.id);
    if (!daConta.some((m) => m.ref && ehNumero(m.titulo))) return false;
    let aprendeu = false;
    for (const [numero, nome] of ligarNumeros(daConta, (aba.conversas ?? []).map((c) => c.nome))) {
        const chave = chaveDaConversa(aba.conta.id, numero);
        if (config.nomesDosNumeros[chave] === nome) continue;
        config.nomesDosNumeros[chave] = nome;
        aprendeu = true;
    }
    let juntou = false;
    for (const m of daConta) {
        const nome = nomeNaLista(aba, m.titulo);
        if (nome === m.titulo) continue;
        const [de, para] = [m.titulo, nome].map((n) => chaveDaConversa(aba.conta.id, n));
        for (const lista of ["importantes", "ignoradas"]) {
            if (!config[lista].includes(de)) continue;
            config[lista] = [...new Set(config[lista].map((c) => (c === de ? para : c)))];
            aprendeu = true;
        }
        m.titulo = nome;
        juntou = true;
    }
    if (aprendeu) salvarConfig();
    return juntou;
}

function receberNotificacao(aba, dados) {
    const titulo = nomeNaLista(aba, textoLimitado(dados?.titulo, 200));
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
    atividade.set(chaveDaConversa(aba.conta.id, titulo), Date.now());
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
 * Confere as mensagens recebidas com a lista de conversas do serviço: conversa sem não lidas marca as mensagens dela como lidas;
 * conversa com não lidas que não está nelas (chegou com o programa fechado, ou sem notificação) entra.
 */
function sincronizarComLista(aba, leitura) {
    if (!leitura || !Array.isArray(leitura.conversas)) return;
    const conversas = leitura.conversas.slice(0, LIMITE_LISTA_INTEIRA).map((c) => ({
        nome: textoLimitado(c?.nome, 200),
        previa: textoLimitado(c?.previa, 2000),
        naoLidas: Math.max(0, Math.min(9999, Number.parseInt(c?.naoLidas, 10) || 0)),
        silenciada: c?.silenciada === true,
        hora: textoLimitado(c?.hora, 40),
    }));
    aba.leitura = { quando: Date.now(), conversas: conversas.length, comNaoLidas: conversas.filter((c) => c.naoLidas).length };
    guardarListaDaTelaUnica(aba, conversas, leitura.inteira === true);
    const limite = Date.now() - CARENCIA;
    let mudou = juntarNumeros(aba);
    const porConversa = Map.groupBy(mensagens.filter((m) => m.conta === aba.conta.id), (m) => normalizar(m.titulo));
    for (const { nome, previa, naoLidas, silenciada } of conversas) {
        if (!nome) continue;
        const daConversa = porConversa.get(normalizar(nome)) ?? [];
        if (!naoLidas) {
            for (const m of daConversa) {
                if (!m.lida && m.quando < limite) {
                    m.lida = true;
                    mudou = true;
                }
            }
            continue;
        }
        // Já está nas recebidas: como não lida, ou com a mesma mensagem (que a pessoa marcou como lida aqui).
        if (daConversa.some((m) => !m.lida || mesmoTexto(m.corpo, previa))) continue;
        const nova = {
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
            // Conversa silenciada no serviço entra nas recebidas, mas não faz piscar a barra de tarefas.
            ...(silenciada ? { silenciada: true } : {}),
        };
        mensagens.push(nova);
        porConversa.set(normalizar(nome), [...daConversa, nova]);
        mudou = true;
    }
    if (mudou) juntarNumeros(aba); // a conversa que acabou de entrar pode ser a de um aviso só com o número
    if (!mudou) return;
    if (mensagens.length > MAXIMO_MENSAGENS) mensagens = mensagens.slice(-MAXIMO_MENSAGENS);
    salvarMensagens();
    enviarEstado();
}

/** Com limite, a lista inteira (rolando a lista da aba por trás); sem, só o que a aba mostra agora. */
const lerLista = async (aba, limite) =>
    aba.encaixe
        ? juntarNavegacao(aba, await aba.encaixe.lerConversas(limite))
        : aba.view?.webContents.executeJavaScript(limite ? `${LER_LISTA_INTEIRA}(${limite})` : LER_CONVERSAS).catch(() => null);

/**
 * Google Chat fora da tela Início: só vem a coluna da esquerda, com nome e negrito (mensagem nova), sem prévia nem
 * hora. Fica o que já se sabia de cada conversa, com a lida ou não lida da coluna; a conversa que a lista ainda não
 * conhecia entra só se tiver mensagem nova (as antigas, lidas, não sobem). O resto da última leitura fica como está.
 */
function juntarNavegacao(aba, leitura) {
    if (!leitura?.navegacao) return leitura;
    const conhecidas = new Map((aba.conversas ?? []).map((c) => [normalizar(c.nome), c]));
    const conversas = [];
    for (const c of leitura.conversas) {
        const antes = conhecidas.get(normalizar(c.nome));
        // Sem a hora de antes: ela é da mensagem anterior, e a coluna não mostra a da nova.
        if (antes) conversas.push({ ...antes, hora: "", naoLidas: c.naoLidas ? Math.max(antes.naoLidas, 1) : 0 });
        else if (c.naoLidas) conversas.push(c);
    }
    return { conversas };
}

/**
 * A tela única mostra a lista inteira de cada WhatsApp, inclusive o que chegou com o programa fechado. A leitura de
 * 20 s só vê o alto da lista; a inteira rola a lista da aba, por isso roda ao abrir e a cada 10 minutos, e nunca
 * com a aba na frente da pessoa, para a lista não correr sob o mouse. O Google Chat (navegador encaixado) fica de
 * fora: escondido, ele não redesenha a lista depois de rolar, e as leituras seguintes vinham vazias.
 */
const LIMITE_LISTA_INTEIRA = 200;
const INTERVALO_LISTA_INTEIRA = 10 * 60_000;
function hojeLeListaInteira(aba) {
    if (!daTelaUnica(aba) || aba.encaixe || (aba.listaInteiraEm && Date.now() - aba.listaInteiraEm < INTERVALO_LISTA_INTEIRA)) return false;
    return !naFrente(aba);
}

/** A aba está à vista da pessoa: nada pode rolar a lista dela. */
const naFrente = (aba) => config.ativa === aba.conta.id && janela?.isVisible() && !janela.isMinimized();

/** A aba acabou de aparecer: a leitura que estiver rolando a lista dela para, e recomeça quando a aba sair da frente. */
function pararLeituraNaFrente() {
    const aba = abas.get(config.ativa);
    if (aba?.view && naFrente(aba)) void aba.view.webContents.executeJavaScript(PARAR_LEITURA).catch(() => undefined);
}

/** @param {(aba: object) => boolean} [filtro] só as abas que passarem (a tela única lê as dela mais vezes). */
function lerListas(filtro = () => true) {
    for (const aba of abas.values()) {
        if (!filtro(aba)) continue;
        void lerNumero(aba);
        // Uma leitura por vez em cada aba, e nunca no meio de um clique da tela única ou do Claude.
        if (aba.lendoLista) continue;
        aba.lendoLista = true;
        let inteira = false;
        void naFila(aba, async () => {
            // Com a pessoa olhando a aba, a lista fica como ela deixou; senão, sem pesquisa e no começo, para ler certo.
            if (!naFrente(aba)) await prepararLista(aba);
            inteira = hojeLeListaInteira(aba); // só agora: na espera da fila, a aba pode ter ido para a frente
            return lerLista(aba, inteira ? LIMITE_LISTA_INTEIRA : 0);
        })
            .then((resultado) => {
                if (inteira && resultado?.inteira) aba.listaInteiraEm = Date.now();
                if (abas.get(aba.conta.id) === aba) sincronizarComLista(aba, resultado);
            })
            .finally(() => (aba.lendoLista = false));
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

function esquecerMensagensDa(conta) {
    mensagens = mensagens.filter((m) => m.conta !== conta);
    salvarMensagens();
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

// ---------- conversa aberta na página do serviço (tela única e Claude) ----------

/** Roda comandos do protocolo de depuração na página da aba (cliques e teclas chegam como reais). */
async function comDepurador(wc, funcao) {
    const depurador = wc.debugger;
    const jaLigado = depurador.isAttached();
    if (!jaLigado) depurador.attach("1.3");
    try {
        return await funcao((metodo, parametros) => depurador.sendCommand(metodo, parametros));
    } finally {
        if (!jaLigado && depurador.isAttached()) depurador.detach();
    }
}

/**
 * A página do serviço, seja aba do Electron, seja o navegador encaixado (Google Chat): avaliar código nela e mandar
 * cliques e teclas, sem mostrar a aba.
 */
function paginaDa(aba) {
    if (aba.encaixe) {
        return {
            avaliar: (expressao) => aba.encaixe.avaliar(expressao),
            comEntrada: (funcao) => funcao((metodo, parametros) => aba.encaixe.entrada(metodo, parametros)),
        };
    }
    const wc = aba.view.webContents;
    return {
        avaliar: (expressao) => wc.executeJavaScript(expressao).catch(() => null),
        comEntrada: (funcao) => comDepurador(wc, funcao),
    };
}

/** Uma operação por vez em cada aba: duas ao mesmo tempo clicariam e digitariam na mesma página. */
function naFila(aba, funcao) {
    const vez = (aba.fila ?? Promise.resolve()).then(funcao);
    aba.fila = vez.catch(() => undefined);
    return vez;
}

async function clicar(enviar, { x, y }) {
    for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) {
        await enviar("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
    }
}

async function tecla(enviar, { shift = false } = {}) {
    const base = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, modifiers: shift ? 8 : 0 };
    await enviar("Input.dispatchKeyEvent", { type: "keyDown", ...base, ...(shift ? {} : { text: "\r", unmodifiedText: "\r" }) });
    await enviar("Input.dispatchKeyEvent", { type: "keyUp", ...base });
}

/** Clique feito por eventos dentro da página, no elemento do ponto: vale mesmo com a página escondida. */
const CLICAR_PELA_PAGINA = `((x, y) => {
    const alvo = document.elementFromPoint(x, y);
    if (!alvo) return false;
    for (const tipo of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
        const Evento = tipo.startsWith("pointer") ? PointerEvent : MouseEvent;
        const apertado = tipo.endsWith("down");
        alvo.dispatchEvent(new Evento(tipo, { bubbles: true, cancelable: true, composed: true, view: window, clientX: x, clientY: y, button: 0, buttons: apertado ? 1 : 0, pointerType: "mouse", isPrimary: true }));
    }
    return true;
})`;

const lerConversaAberta = (pagina, nome, limite) =>
    pagina.avaliar(`${LER_CONVERSA_ABERTA}(${JSON.stringify(nome)}, ${limite})`);

const TECLA_DE_COMANDO = NO_MAC ? 4 : 2; // modificador do protocolo: Command no Mac, Ctrl no Windows

/** Ctrl+A e Backspace na caixa com o foco: apaga o que está escrito nela. */
async function apagarTudo(enviar) {
    // Ctrl+A pelo protocolo só seleciona com o comando junto (sem ele, a tecla chega mas não seleciona nada).
    await enviar("Input.dispatchKeyEvent", { type: "keyDown", key: "a", code: "KeyA", windowsVirtualKeyCode: 65, modifiers: TECLA_DE_COMANDO, commands: ["selectAll"] });
    await enviar("Input.dispatchKeyEvent", { type: "keyUp", key: "a", code: "KeyA", windowsVirtualKeyCode: 65, modifiers: TECLA_DE_COMANDO });
    await enviar("Input.dispatchKeyEvent", { type: "keyDown", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
    await enviar("Input.dispatchKeyEvent", { type: "keyUp", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
}

/** Digita o nome na pesquisa de conversas do WhatsApp e devolve o ponto do resultado, ou null. */
async function pesquisarConversa(pagina, nome) {
    const caixa = await pagina.avaliar(ACHAR_PESQUISA + "()");
    if (!caixa) return null;
    // Número de quem não está nos contatos: se o formatado não achar, tenta só os dígitos.
    const digitos = nome.replace(/\D/g, "");
    const buscas = [nome.replace(/^~\s*/, "")];
    if (/^\+?[\d\s().-]{8,}$/.test(nome.trim())) buscas.push(digitos);
    for (const busca of buscas) {
        if (!(await limparPesquisa(pagina))) return null;
        const vazia = (await pagina.avaliar(ACHAR_PESQUISA + "()")) ?? caixa;
        await pagina.comEntrada(async (enviar) => {
            await clicar(enviar, vazia);
            await enviar("Input.insertText", { text: busca });
        }).catch(() => undefined);
        // Os resultados chegam aos poucos: procura por até uns 4 segundos.
        for (let i = 0; i < 16; i++) {
            await pausa(250);
            const ponto = await pagina.avaliar(`${ACHAR_CONVERSA}(${JSON.stringify(nome)}, false, true)`);
            if (ponto) return ponto;
        }
    }
    // O número achou a conversa, mas com o nome do contato salvo: abre essa, e quem chamou passa a usar o nome novo.
    if (buscas.length > 1) {
        for (let i = 0; i < 8; i++) {
            const outro = await pagina.avaliar(PRIMEIRO_RESULTADO + "()");
            if (outro?.nome) return outro;
            await pausa(250);
        }
    }
    await limparPesquisa(pagina);
    return null;
}

/**
 * Tira o texto da pesquisa, para a lista voltar a mostrar todas as conversas, e confere que saiu: com texto na
 * pesquisa, a lista mostra só os resultados, e a leitura e a procura de conversas saem erradas. Tenta Ctrl+A e
 * Backspace, depois Backspace letra a letra, depois Esc. Devolve true se a pesquisa ficou vazia.
 */
async function limparPesquisa(pagina) {
    let mexeu = false;
    for (let tentativa = 0; tentativa < 4; tentativa++) {
        const caixa = await pagina.avaliar(ACHAR_PESQUISA + "()");
        if (!caixa?.texto) break;
        mexeu = true;
        await pagina.comEntrada(async (enviar) => {
            await clicar(enviar, caixa);
            await apagarTudo(enviar);
            if (tentativa >= 1) {
                for (let i = 0; i < caixa.texto.length + 2; i++) {
                    await enviar("Input.dispatchKeyEvent", { type: "keyDown", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
                    await enviar("Input.dispatchKeyEvent", { type: "keyUp", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
                }
            }
            if (tentativa >= 2) await teclaEsc(enviar);
        }).catch(() => undefined);
        await pausa(250);
    }
    const vazia = !(await pagina.avaliar(ACHAR_PESQUISA + "()"))?.texto;
    // Com o foco na pesquisa, o WhatsApp mostra "Pesquisas recentes" no lugar da lista: tira o foco dela.
    if (mexeu || (await pagina.avaliar("document.activeElement?.tagName === \"INPUT\""))) {
        await pagina.comEntrada((enviar) => teclaEsc(enviar)).catch(() => undefined);
        await pagina.avaliar("document.activeElement?.blur?.(), true");
        await pausa(250);
    }
    return vazia;
}

async function teclaEsc(enviar) {
    await enviar("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await enviar("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
}

/**
 * Deixa a lista do WhatsApp como ela é de verdade antes de ler ou procurar: sem texto na pesquisa (que filtra a
 * lista) e rolada até o começo (a página só tem as conversas que estão à vista). Rode dentro de naFila.
 */
async function prepararLista(aba) {
    if (aba.encaixe || aba.conta.tipo !== "whatsapp") return;
    const pagina = paginaDa(aba);
    // Primeiro o painel no lugar (a pesquisa à vista), depois a pesquisa vazia, e a lista no começo de novo.
    if (await pagina.avaliar(LISTA_NO_TOPO + "()")) await pausa(300);
    await limparPesquisa(pagina);
    if (await pagina.avaliar(LISTA_NO_TOPO + "()")) await pausa(300);
}

/**
 * Abre a conversa na aba (sem trocar a aba que a pessoa está vendo) e devolve o que está na tela. Se ela já está
 * aberta, só lê. Rode dentro de naFila.
 */
async function abrirConversa(aba, nomePedido, limite) {
    let nome = nomePedido;
    const pagina = paginaDa(aba);
    let tela = await lerConversaAberta(pagina, nome, limite);
    if (!tela?.confere) {
        await prepararLista(aba);
        // No WhatsApp, só o que está à vista: a conversa antiga (fora da parte carregada da lista) vem pela pesquisa,
        // bem mais rápido do que rolar a lista inteira.
        const rolar = Boolean(aba.encaixe);
        let ponto = await acharComEspera(() => pagina.avaliar(`${ACHAR_CONVERSA}(${JSON.stringify(nome)}, ${rolar})`), rolar ? 10 : 3);
        let pesquisou = false;
        // A lista ficou rolada para baixo: a conversa recente não está desenhada. Volta ao começo e procura de novo.
        if (!ponto && !aba.encaixe && (await pagina.avaliar(LISTA_NO_TOPO + "()"))) {
            ponto = await acharComEspera(() => pagina.avaliar(`${ACHAR_CONVERSA}(${JSON.stringify(nome)}, false)`), 4);
        }
        if (!ponto && !aba.encaixe) {
            ponto = await pesquisarConversa(pagina, nome);
            pesquisou = Boolean(ponto);
            if (ponto?.nome) nome = ponto.nome; // o número virou contato salvo
        }
        if (!ponto) {
            const estado = await pagina.avaliar("JSON.stringify({ largura: innerWidth, altura: innerHeight, estado: document.visibilityState, texto: document.body.innerText.replace(/\\s+/g, ' ').slice(0, 160) })");
            const pesquisa = JSON.stringify(await pagina.avaliar(ACHAR_PESQUISA + "()"));
            throw new Error(`Não achei a conversa "${nome}" na lista de "${aba.conta.nome}". (página: ${estado}; pesquisa: ${pesquisa})`);
        }
        // A lista se reordena quando chega mensagem: a posição achada há pouco pode já ser de outra conversa. Por
        // isso a posição é procurada de novo logo antes de cada clique, e, se abriu outra conversa, tenta de novo.
        const acharDeNovo = async () =>
            (pesquisou ? null : await pagina.avaliar(`${ACHAR_CONVERSA}(${JSON.stringify(nome)}, false)`)) ?? ponto;
        for (let tentativa = 0; tentativa < 3 && !tela?.confere; tentativa++) {
            if (tentativa > 0) ponto = await acharDeNovo();
            await pagina.comEntrada((enviar) => clicar(enviar, ponto)).catch(() => undefined);
            for (let i = 0; i < 24 && !tela?.confere; i++) {
                await pausa(i < 12 ? 150 : 300);
                // O clique de verdade não chegou (página escondida, como o Google Chat no Edge): clica pela página.
                if (i === 4) {
                    ponto = await acharDeNovo();
                    await pagina.avaliar(`${CLICAR_PELA_PAGINA}(${ponto.x}, ${ponto.y})`);
                }
                tela = await lerConversaAberta(pagina, nome, limite);
                // Abriu outra conversa: não adianta esperar, clica de novo na posição atual.
                if (!tela?.confere && tela?.titulo && i >= 8) break;
            }
        }
        if (pesquisou) await limparPesquisa(pagina);
    }
    if (!tela?.confere) {
        // Sem leitura nenhuma: diz como está a página (tamanho e visibilidade), para achar a causa.
        const estado = await pagina.avaliar("JSON.stringify({ largura: innerWidth, altura: innerHeight, estado: document.visibilityState, texto: document.body.innerText.replace(/\\s+/g, ' ').slice(0, 160) })");
        throw new Error(`Cliquei em "${nome}", mas a conversa aberta é "${tela?.titulo || "desconhecida"}". Nada foi feito.${estado ? ` (página: ${estado})` : ""}`);
    }
    return nome === nomePedido ? tela : { ...tela, renomeada: nome };
}

/**
 * Opção da lista de menção que o serviço abre ao digitar "@": o nome da pessoa, logo acima da caixa de digitar e
 * fora das mensagens. Devolve o centro dela, ou null.
 */
const ACHAR_MENCAO = `((nome, cx, cy) => {
    const normalizar = (t) => (t ?? "").replace(/\\s+/g, " ").trim().replace(/^~\\s*/, "").toLocaleLowerCase();
    const alvo = normalizar(nome);
    let melhor = null;
    for (const el of document.querySelectorAll("span[title], div[title], span[dir]")) {
        const texto = normalizar(el.getAttribute("title")) || normalizar(el.textContent);
        if (texto !== alvo) continue;
        if (el.closest('[data-id^="true_"], [data-id^="false_"], [data-pre-plain-text], header')) continue;
        // Nome de autor dentro de uma linha de mensagem: não é a lista de menção.
        if (el.closest('[role="row"]')?.querySelector('[data-pre-plain-text], [data-id]')) continue;
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height || r.bottom > cy + 4 || r.top < cy - 500 || r.left < innerWidth * 0.25) continue;
        if (!melhor || r.bottom > melhor.bottom) melhor = r;
    }
    return melhor && { x: Math.round(melhor.left + Math.min(melhor.width, 120) / 2), y: Math.round(melhor.top + melhor.height / 2) };
})`;

/** Escreve o texto na caixa já focada: Shift+Enter nas quebras de linha. */
async function escrever(enviar, texto) {
    for (const [i, linha] of texto.split(/\r?\n/).entries()) {
        if (i > 0) await tecla(enviar, { shift: true });
        if (linha) await enviar("Input.insertText", { text: linha });
    }
}

/**
 * Escreve o texto com as menções de verdade: para cada "@Nome", digita "@" e o primeiro nome e escolhe a pessoa na
 * lista do serviço. Sem achar a lista, o nome fica escrito por inteiro, como texto.
 */
async function escreverComMencoes(pagina, enviar, texto, mencoes, caixa) {
    const nomes = [...new Set(mencoes)].filter(Boolean).sort((a, b) => b.length - a.length);
    if (!nomes.length) return escrever(enviar, texto);
    const escapar = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const MENCAO = new RegExp(`@(${nomes.map(escapar).join("|")})`, "g");
    let inicio = 0;
    let comerEspaco = false;
    for (const achado of texto.matchAll(MENCAO)) {
        let antes = texto.slice(inicio, achado.index);
        if (comerEspaco) antes = antes.replace(/^ /, "");
        await escrever(enviar, antes);
        const nome = achado[1];
        const semTil = nome.replace(/^~\s*/, "");
        const primeiro = semTil.split(" ")[0];
        await enviar("Input.insertText", { text: `@${primeiro}` });
        let ponto = null;
        for (let i = 0; i < 6 && !ponto; i++) {
            await pausa(250);
            ponto = await pagina.avaliar(`${ACHAR_MENCAO}(${JSON.stringify(nome)}, ${caixa.x}, ${caixa.y})`);
        }
        if (ponto) {
            await clicar(enviar, ponto);
            await pausa(250);
            comerEspaco = true; // o serviço já põe o espaço depois da menção
        } else {
            await enviar("Input.insertText", { text: semTil.slice(primeiro.length) });
            comerEspaco = false;
        }
        inicio = achado.index + achado[0].length;
    }
    let resto = texto.slice(inicio);
    if (comerEspaco) resto = resto.replace(/^ /, "");
    await escrever(enviar, resto);
}

/** Digita e envia na conversa aberta (tela de abrirConversa). Rode dentro de naFila. Diz se a mensagem apareceu. */
async function digitarEEnviar(aba, nome, tela, texto, mencoes = []) {
    if (!tela.caixa) throw new Error(`Não achei a caixa de digitar na conversa "${tela.titulo}". Nada foi enviado.`);
    const pagina = paginaDa(aba);
    await pagina.comEntrada(async (enviar) => {
        await clicar(enviar, tela.caixa);
        await pausa(200);
        await escreverComMencoes(pagina, enviar, texto, mencoes, tela.caixa);
        await pausa(300);
        await tecla(enviar);
    });
    await pausa(1200);
    const depois = await lerConversaAberta(pagina, nome, 8);
    const ultima = normalizar(texto.split(/\r?\n/).at(-1));
    return Boolean(depois?.mensagens?.some((m) => normalizar(m.texto).includes(ultima)));
}

/** Sinais de que um anexo entrou: caixas de digitar (a da legenda) e imagens blob: na página e nos iframes. */
const SINAIS_DE_ANEXO = `(() => {
    const docs = [document];
    for (const q of document.querySelectorAll("iframe")) {
        try { if (q.contentDocument) docs.push(q.contentDocument); } catch {}
    }
    let caixas = 0, imagens = 0;
    for (const d of docs) {
        caixas += d.querySelectorAll('[contenteditable="true"]').length;
        imagens += [...d.querySelectorAll("img")].filter((i) => i.src.startsWith("blob:") && i.getBoundingClientRect().width > 0).length;
    }
    return caixas * 1000 + imagens;
})()`;

/**
 * Cola a imagem na caixa de digitar do ponto (x, y), como um Ctrl+V: um evento de colar com o arquivo. Desce para
 * dentro do iframe quando a caixa está num (Google Chat).
 */
const COLAR_IMAGEM = `((base64, tipo, x, y) => {
    let doc = document, px = x, py = y;
    let alvo = doc.elementFromPoint(px, py);
    if (alvo?.tagName === "IFRAME" && alvo.contentDocument) {
        const r = alvo.getBoundingClientRect();
        doc = alvo.contentDocument; px -= r.left; py -= r.top;
        alvo = doc.elementFromPoint(px, py);
    }
    alvo = alvo?.closest('[contenteditable="true"], textarea') ?? doc.activeElement;
    if (!alvo) return false;
    const janela = doc.defaultView;
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const arquivo = new janela.File([bytes], "imagem." + (tipo.split("/")[1] || "png"), { type: tipo });
    const dados = new janela.DataTransfer();
    dados.items.add(arquivo);
    alvo.focus();
    alvo.dispatchEvent(new janela.ClipboardEvent("paste", { clipboardData: dados, bubbles: true, cancelable: true, composed: true }));
    return true;
})`;

/** Cola a imagem na conversa aberta e envia, com a legenda. Rode dentro de naFila. Diz se a mensagem apareceu. */
async function colarImagemEEnviar(aba, nome, tela, imagem, legenda, mencoes = []) {
    if (!tela.caixa) throw new Error(`Não achei a caixa de digitar na conversa "${tela.titulo}". Nada foi enviado.`);
    const [, tipo, base64] = /^data:(image\/[a-z+]+);base64,(.+)$/s.exec(imagem) ?? [];
    if (!base64) throw new Error("Imagem inválida. Nada foi enviado.");
    const pagina = paginaDa(aba);
    await pagina.comEntrada((enviar) => clicar(enviar, tela.caixa));
    await pausa(200);
    const antes = await pagina.avaliar(SINAIS_DE_ANEXO);
    const entrou = async () => {
        for (let i = 0; i < 10; i++) {
            await pausa(300);
            if ((await pagina.avaliar(SINAIS_DE_ANEXO)) !== antes) return true;
        }
        return false;
    };
    await pagina.avaliar(`${COLAR_IMAGEM}(${JSON.stringify(base64)}, ${JSON.stringify(tipo)}, ${tela.caixa.x}, ${tela.caixa.y})`);
    let colou = await entrou();
    if (!colou && aba.view) {
        // A página não aceitou o colar de mentira: cola de verdade, pela área de transferência.
        clipboard.writeImage(nativeImage.createFromDataURL(imagem));
        aba.view.webContents.paste();
        colou = await entrou();
    }
    if (!colou) throw new Error("Não consegui colar a imagem na conversa. Nada foi enviado; use o botão Abrir no app.");
    await pausa(600);
    await pagina.comEntrada(async (enviar) => {
        // A caixa da legenda já vem com o foco, na tela de prévia do anexo.
        if (legenda) await escreverComMencoes(pagina, enviar, legenda, mencoes, tela.caixa);
        await pausa(300);
        await tecla(enviar);
    });
    await pausa(2500);
    const depois = await lerConversaAberta(pagina, nome, 4);
    return Boolean(depois?.mensagens?.at(-1)?.minha);
}

// ---------- operações do Claude (MCP) ----------

/** Conta que o Claude pediu, já conferida pela regra de acesso. */
function contaParaClaude(id) {
    const conta = config.contas.find((c) => c.id === id);
    if (!conta) throw new Error(`Conta "${id}" não existe. Use listar_contas para ver as contas.`);
    const { liberado, motivo } = acessoDoClaude(conta);
    if (!liberado) throw new Error(`Sem acesso a "${conta.nome}": ${motivo}`);
    const aba = abas.get(id);
    if (!aba) throw new Error(`A aba "${conta.nome}" não está aberta.`);
    return aba;
}

const textoDoArgumento = (valor, nome, limite) => {
    const texto = typeof valor === "string" ? valor.trim() : "";
    if (!texto) throw new Error(`Falta "${nome}".`);
    if (texto.length > limite) throw new Error(`"${nome}" passa de ${limite} caracteres.`);
    return texto;
};

function listaDeContasParaClaude() {
    return config.contas.map((c) => {
        const aba = abas.get(c.id);
        const { liberado, motivo } = acessoDoClaude(c);
        return {
            conta: c.id,
            servico: TIPOS[c.tipo].nome,
            nome: c.nome,
            uso: c.uso ?? "não definido",
            numero: aba?.numero ?? null,
            acesso: liberado ? "liberado" : "bloqueado",
            ...(liberado ? { naoLidas: naoLidasDaAba(aba) } : { motivo }),
        };
    });
}

async function executarParaClaude(ferramenta, argumentos) {
    const limite = Math.max(1, Math.min(100, Number.parseInt(argumentos.limite, 10) || 30));
    switch (ferramenta) {
        case "listar_contas":
            return listaDeContasParaClaude();
        case "listar_conversas": {
            const aba = contaParaClaude(argumentos.conta);
            const leitura = await naFila(aba, () => lerLista(aba));
            if (!leitura) throw new Error(`A página de "${aba.conta.nome}" ainda não carregou (ou está sem login).`);
            return leitura.conversas;
        }
        case "mensagens_recebidas": {
            const liberadas = new Set(config.contas.filter((c) => acessoDoClaude(c).liberado).map((c) => c.id));
            if (argumentos.conta !== undefined) contaParaClaude(argumentos.conta);
            return mensagens
                .filter((m) => liberadas.has(m.conta) && (argumentos.conta === undefined || m.conta === argumentos.conta))
                .filter((m) => !argumentos.apenas_nao_lidas || !m.lida)
                .slice(-limite)
                .map((m) => ({
                    conta: m.conta,
                    nomeConta: m.nomeConta,
                    conversa: m.titulo,
                    texto: m.corpo,
                    quando: new Date(m.quando).toISOString(),
                    lida: m.lida,
                }));
        }
        case "ler_conversa": {
            const aba = contaParaClaude(argumentos.conta);
            const nome = textoDoArgumento(argumentos.conversa, "conversa", 200);
            const tela = await naFila(aba, () => abrirConversa(aba, nome, limite));
            return { conversa: tela.titulo, mensagens: tela.mensagens };
        }
        case "enviar_mensagem": {
            const aba = contaParaClaude(argumentos.conta);
            const nome = textoDoArgumento(argumentos.conversa, "conversa", 200);
            const texto = textoDoArgumento(argumentos.texto, "texto", 4000);
            return naFila(aba, async () => {
                const tela = await abrirConversa(aba, nome, 5);
                const apareceu = await digitarEEnviar(aba, nome, tela, texto);
                return {
                    conta: aba.conta.id,
                    conversa: tela.titulo,
                    enviada: apareceu ? "sim" : "não confirmada (a mensagem não apareceu na conversa ainda; confira com ler_conversa)",
                };
            });
        }
        default:
            throw new Error(`Ferramenta desconhecida: ${ferramenta}`);
    }
}

// ---------- tela única de conversas (WhatsApp e Google Chat juntos) ----------

/** Aba da tela única: as conversas do WhatsApp (todas as contas) e do Google Chat. */
const CONVERSAS = "conversas";
const TIPOS_DA_TELA_UNICA = new Set(["whatsapp", "googlechat"]);
const daTelaUnica = (aba) => TIPOS_DA_TELA_UNICA.has(aba.conta.tipo);
const UM_DIA = 24 * 60 * 60 * 1000;

/**
 * Com a tela única na frente, as abas dela ficam visíveis por baixo, cobertas: página escondida não recebe clique
 * nem tecla (o Chromium descarta), e a conversa não abriria.
 */
// As abas do WhatsApp ficam sempre desenhadas, por baixo da que está à vista (seja a tela única, o Google
// Chat ou outra aba): escondida, a página para de montar a lista e as mensagens, e nem a tela única nem o Claude
// conseguem abrir uma conversa. O Google Chat não entra (é uma janela à parte, encaixada).
const porBaixoDaTelaUnica = (aba) => daTelaUnica(aba) && Boolean(aba.view);

const chaveDaConversa = (conta, nome) => `${conta}|${normalizar(nome)}`;
/** Conversa -> quando teve novidade por último (mensagem, contador que subiu, prévia que mudou). */
const atividade = new Map();
/** Conversa -> não lidas que o serviço ainda mostrava quando a pessoa abriu na tela única. */
const vistas = new Map();
/** Conversa -> quando a pessoa abriu na tela única. */
const abertasAqui = new Map();
/** Conversa aberta na tela única: { conta, nome }. */
let aberta = null;
let ultimaConversaEnviada = "";
/** @type {WebContentsView} */
let unificada;

/** A etiqueta que diz de onde é a conversa: no WhatsApp, empresarial ou particular. */
function etiquetaDa(conta) {
    if (conta.tipo === "googlechat") return { texto: "Google Chat", tipo: "gc" };
    if (conta.uso === "empresarial") return { texto: "Empresarial", tipo: "empresarial" };
    if (conta.uso === "particular") return { texto: "Particular", tipo: "particular" };
    return { texto: conta.nome, tipo: "sem-uso" };
}

const DIAS = [["dom", "sun"], ["seg", "mon"], ["ter", "tue"], ["qua", "wed"], ["qui", "thu"], ["sex", "fri"], ["sáb", "sab", "sat"]];
const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
/**
 * O período que cabe na hora que a lista do serviço mostra: "10:46" é aquele minuto; "Ontem", "sexta-feira",
 * "12/12/2026" e "12 de dez." são o dia inteiro. Devolve [começo, fim] em milissegundos, ou null.
 */
function periodoDaLista(texto) {
    const t = (texto ?? "").trim().toLocaleLowerCase();
    const agora = Date.now();
    const hoje = new Date(agora);
    const dia = (ano, mes, d) => [new Date(ano, mes, d).getTime(), new Date(ano, mes, d + 1).getTime() - 1];
    const diasAtras = (n) => dia(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() - n);
    // Sem o ano, a data que ainda não chegou é do ano passado.
    const semAno = (mes, d) => {
        const periodo = dia(hoje.getFullYear(), mes, d);
        return periodo[0] > agora ? dia(hoje.getFullYear() - 1, mes, d) : periodo;
    };
    let achado = /^(\d{1,2}):(\d{2})(?: ?([ap])\.? ?m)?/.exec(t);
    if (achado) {
        const hora = achado[3] ? (Number(achado[1]) % 12) + (achado[3] === "p" ? 12 : 0) : Number(achado[1]);
        let minuto = new Date(agora).setHours(hora, Number(achado[2]), 0, 0);
        // Logo depois da meia-noite, a lista ainda mostra a hora de ontem ("23:58").
        if (minuto > agora + 5 * 60_000) minuto -= UM_DIA;
        return [minuto, minuto + 59_999];
    }
    if (/^(agora|now)$/.test(t)) return [agora - 60_000, agora];
    if (/^(hoje|today)$/.test(t)) return diasAtras(0);
    if (/^(ontem|yesterday)$/.test(t)) return diasAtras(1);
    if (t === "anteontem") return diasAtras(2);
    achado = /^(\d+) ?(min|m|h|d|sem|w)\.?$/.exec(t);
    if (achado) {
        const unidade = { min: 60_000, m: 60_000, h: 60 * 60_000, d: UM_DIA, sem: 7 * UM_DIA, w: 7 * UM_DIA }[achado[2]];
        const fim = agora - Number(achado[1]) * unidade;
        return [fim - unidade, fim];
    }
    achado = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/.exec(t);
    if (achado) {
        const [d, mes] = [Number(achado[1]), Number(achado[2]) - 1];
        return achado[3] ? dia(achado[3].length === 2 ? 2000 + Number(achado[3]) : Number(achado[3]), mes, d) : semAno(mes, d);
    }
    achado = /^(\d{1,2}) de (\p{L}{3})/u.exec(t);
    if (achado && MESES.includes(achado[2])) return semAno(MESES.indexOf(achado[2]), Number(achado[1]));
    const semana = DIAS.findIndex((nomes) => nomes.some((n) => t.startsWith(n)));
    if (semana >= 0) return diasAtras((hoje.getDay() - semana + 7) % 7 || 7);
    return null;
}

/**
 * Quando foi a última mensagem da conversa. Manda a hora que o serviço mostra; o que o programa já sabia (o instante
 * da notificação, por exemplo) só fica se couber nela, porque desempata dentro do mesmo minuto ou dia. Sem isso, a
 * posição na lista desempata: ela já vem da mais recente para a mais antiga.
 */
function quandoFoi(hora, posicao, { antes, mudou, primeira }) {
    const agora = Date.now();
    const periodo = periodoDaLista(hora);
    if (!periodo) {
        if (antes === undefined) return primeira ? agora - posicao * 60_000 : agora;
        return mudou ? agora : antes;
    }
    const cabe = (quando) => quando >= periodo[0] - 60_000 && quando <= periodo[1] + 60_000; // relógios um pouco diferentes
    if (mudou && cabe(agora)) return agora;
    if (antes !== undefined && cabe(antes)) return antes;
    return Math.min(periodo[1], agora) - posicao;
}

/**
 * Guarda a lista lida do serviço e nota o que mudou nela, para ordenar a tela única pela novidade. A leitura de
 * 20 s só traz o alto da lista: o resto da última leitura inteira fica, abaixo dele.
 */
function guardarListaDaTelaUnica(aba, conversas, inteira) {
    if (!daTelaUnica(aba)) return;
    const antes = new Map((aba.conversas ?? []).map((c) => [normalizar(c.nome), c]));
    conversas.forEach((c, posicao) => {
        if (!c.nome) return;
        const chave = chaveDaConversa(aba.conta.id, c.nome);
        const anterior = antes.get(normalizar(c.nome));
        const primeira = !aba.conversas || inteira;
        const mudou = anterior ? c.naoLidas > anterior.naoLidas || Boolean(c.previa && c.previa !== anterior.previa) : !primeira;
        atividade.set(chave, quandoFoi(c.hora, posicao, { antes: atividade.get(chave), mudou, primeira }));
        // Lida no celular ou na própria aba: o desconto de "vista aqui" não vale mais.
        if (!c.naoLidas) vistas.delete(chave);
    });
    if (inteira || !aba.conversas) aba.conversas = conversas;
    else {
        const noAlto = new Set(conversas.map((c) => normalizar(c.nome)));
        aba.conversas = [...conversas, ...aba.conversas.filter((c) => !noAlto.has(normalizar(c.nome)))].slice(0, LIMITE_LISTA_INTEIRA);
    }
    // O Google Chat tira o número do ícone da lista (veja naoLidasDaAba): o estado inteiro vai junto.
    if (aba.conta.tipo === "googlechat") enviarEstado();
    else enviarListaUnificada();
}

/**
 * Ignora uma conversa na tela única, ou volta a mostrar: grupo que só traz avisos (merges, robôs) sai da lista, não
 * conta como nova nem faz piscar a barra de tarefas. Aparece no filtro "Ignoradas", para desfazer.
 */
function alternarIgnorada(contaId, nome) {
    if (!abas.has(contaId)) return;
    const chave = chaveDaConversa(contaId, nome);
    config.ignoradas = config.ignoradas.includes(chave)
        ? config.ignoradas.filter((c) => c !== chave)
        : [...config.ignoradas, chave].slice(-300);
    salvarConfig();
    enviarEstado();
}
const ignorada = (contaId, nome) => config.ignoradas.includes(chaveDaConversa(contaId, nome));

/** Marca ou desmarca uma conversa como importante na tela única. */
function alternarImportante(contaId, nome) {
    if (!abas.has(contaId)) return;
    const chave = chaveDaConversa(contaId, nome);
    config.importantes = config.importantes.includes(chave)
        ? config.importantes.filter((c) => c !== chave)
        : [...config.importantes, chave].slice(-300);
    salvarConfig();
    enviarListaUnificada();
}

function listaUnificada() {
    const agora = Date.now();
    const itens = [];
    for (const conta of config.contas) {
        const aba = abas.get(conta.id);
        if (!aba || !daTelaUnica(aba)) continue;
        const etiqueta = etiquetaDa(conta);
        const base = { conta: conta.id, nomeConta: conta.nome, etiqueta, cor: TIPOS[conta.tipo].cor, sigla: TIPOS[conta.tipo].sigla };
        const daConta = mensagens.filter((m) => m.conta === conta.id && m.titulo);
        const fotos = new Map(daConta.filter((m) => m.icone).map((m) => [normalizar(m.titulo), m.icone])); // fica a mais recente
        const fotoDe = (nome) => fotos.get(normalizar(nome)) ?? "";
        const vistosNaLista = new Set();
        for (const c of aba.conversas ?? []) {
            if (!c.nome) continue;
            const chave = chaveDaConversa(conta.id, c.nome);
            vistosNaLista.add(normalizar(c.nome));
            const naoLidas = Math.max(0, c.naoLidas - (vistas.get(chave) ?? 0));
            const importante = config.importantes.includes(chave);
            const ignorada = config.ignoradas.includes(chave);
            // A lista inteira do serviço, como no WhatsApp: lidas ou não, com o programa aberto ou fechado.
            itens.push({ ...base, nome: c.nome, previa: c.previa, naoLidas, silenciada: c.silenciada, quando: atividade.get(chave) ?? 0, foto: fotoDe(c.nome), importante, ignorada });
        }
        // Mensagem que chegou por notificação de conversa que a lista do serviço ainda não mostrou.
        for (let i = daConta.length - 1; i >= 0; i--) {
            const m = daConta[i];
            if (m.quando <= agora - UM_DIA || vistosNaLista.has(normalizar(m.titulo))) continue;
            // Google Chat: o aviso genérico só veio da lista; fora dela, não é conversa (ou já passou).
            if (conta.tipo === "googlechat" && !m.ref && avisoGenerico(m.corpo)) continue;
            vistosNaLista.add(normalizar(m.titulo));
            const importante = config.importantes.includes(chaveDaConversa(conta.id, m.titulo));
            const ignorada = config.ignoradas.includes(chaveDaConversa(conta.id, m.titulo));
            itens.push({ ...base, nome: m.titulo, previa: m.corpo, naoLidas: m.lida ? 0 : 1, quando: m.quando, foto: m.icone ?? "", importante, ignorada });
        }
    }
    // Pela data e hora, a mais recente em cima, de qualquer conta, lida ou não. Só as importantes (estrela) ficam
    // antes; as ignoradas, no fim (a tela só mostra no filtro "Ignoradas").
    return itens.sort((a, b) => Number(a.ignorada) - Number(b.ignorada) || Number(b.importante) - Number(a.importante) || b.quando - a.quando);
}

/**
 * Só com a tela única à frente e com alguma mudança: cada envio remonta a lista inteira, com as fotos, e as leituras
 * de poucos em poucos segundos quase nunca trazem novidade. Ao voltar para ela, mostrar() envia o que mudou.
 */
let ultimaListaEnviada = "";
function enviarListaUnificada() {
    if (!unificada || unificada.webContents.isLoading() || config.ativa !== CONVERSAS) return;
    const dados = { itens: listaUnificada(), aberta, abrirNoMensageiro: config.abrirNoMensageiro };
    const texto = JSON.stringify(dados);
    if (texto === ultimaListaEnviada) return;
    ultimaListaEnviada = texto;
    unificada.webContents.send("lista", dados);
}

/** A pessoa viu a conversa: ela deixa de contar como não lida na tela única. */
function marcarComoVista(aba, nome) {
    const contaId = aba.conta.id;
    const chave = chaveDaConversa(contaId, nome);
    abertasAqui.set(chave, Date.now());
    const naLista = aba.conversas?.find((c) => normalizar(c.nome) === normalizar(nome));
    vistas.set(chave, naLista?.naoLidas ?? 0);
    let mudou = false;
    for (const m of mensagens) {
        if (m.conta === contaId && !m.lida && normalizar(m.titulo) === normalizar(nome)) {
            m.lida = true;
            mudou = true;
        }
    }
    if (mudou) salvarMensagens();
}

/** Opção "Abrir a conversa na aba do mensageiro": o clique na tela única leva à aba do serviço, já na conversa. */
async function abrirNoMensageiro(contaId, nome) {
    const aba = abas.get(contaId);
    if (!aba || !daTelaUnica(aba)) return;
    aberta = null;
    mostrar(contaId);
    const naAba = () => config.ativa === contaId && abas.get(contaId) === aba;
    if (!naAba()) return; // sem Chrome nem Edge, o Google Chat abriu no navegador padrão
    try {
        await naFila(aba, async () => {
            const tela = await abrirConversa(aba, nome, 5);
            // A pesquisa pode ter ficado com o teclado: ele vai para a caixa de mensagem.
            if (tela.caixa && naAba()) await paginaDa(aba).comEntrada((enviar) => clicar(enviar, tela.caixa)).catch(() => undefined);
        });
        marcarComoVista(aba, nome);
        enviarEstado();
    } catch (erro) {
        // O motivo fica no terminal, para achar a causa (sem mensagens: só o estado da página e da pesquisa).
        console.error(`[abrir no mensageiro] ${contaId}: ${erro?.message ?? erro}`);
        if (!naAba()) return;
        void dialog.showMessageBox(janela, {
            type: "warning",
            message: `Não consegui abrir a conversa "${nome}".`,
            detail: `Procure por ela na lista da aba "${aba.conta.nome}".`,
        });
    }
}

/** A pessoa abriu uma conversa na tela única: abre na aba do serviço, por trás, e mostra aqui. */
function abrirNaTelaUnica(contaId, nome) {
    const aba = abas.get(contaId);
    if (!aba || !daTelaUnica(aba)) return;
    aberta = { conta: contaId, nome };
    ultimaConversaEnviada = "";
    marcarComoVista(aba, nome);
    const guardada = conversasLidas.get(chaveDaConversa(contaId, nome));
    unificada.webContents.send("conversa", guardada ?? { ...cabecalhoDa(aba, nome), carregando: true, mensagens: [] });
    enviarEstado();
    void atualizarConversaAberta();
}

/** Última leitura de cada conversa aberta na tela única: aparece na hora ao abrir de novo. */
const conversasLidas = new Map();
function guardarLeitura(chave, conteudo) {
    conversasLidas.delete(chave);
    conversasLidas.set(chave, conteudo);
    if (conversasLidas.size > 60) conversasLidas.delete(conversasLidas.keys().next().value);
}

const cabecalhoDa = (aba, nome) => ({
    conta: aba.conta.id,
    nome,
    nomeConta: aba.conta.nome,
    etiqueta: etiquetaDa(aba.conta),
    cor: TIPOS[aba.conta.tipo].cor,
    sigla: TIPOS[aba.conta.tipo].sigla,
    foto: mensagens.findLast((m) => m.conta === aba.conta.id && m.icone && normalizar(m.titulo) === normalizar(nome))?.icone ?? "",
});

/** Lê de novo a conversa aberta (e reabre na aba do serviço, se a página mudou de conversa). */
async function atualizarConversaAberta() {
    const alvo = aberta;
    const aba = alvo && abas.get(alvo.conta);
    if (!aba) return;
    // Já lendo nesta aba (a releitura de 2 em 2 s, por exemplo): lê de novo assim que acabar, sem esperar a próxima
    // rodada. Antes, o clique numa conversa nova era ignorado nesse caso e ela demorava a aparecer.
    if (aba.atualizandoTelaUnica) {
        aba.relerTelaUnica = true;
        return;
    }
    aba.atualizandoTelaUnica = true;
    let conteudo;
    try {
        const tela = await naFila(aba, () => abrirConversa(aba, alvo.nome, 60));
        if (tela.renomeada) {
            renomearConversa(alvo.conta, alvo.nome, tela.renomeada);
            return;
        }
        conteudo = { ...cabecalhoDa(aba, alvo.nome), mensagens: tela.mensagens, participantes: tela.participantes ?? [], podeEnviar: Boolean(tela.caixa) };
    } catch (erro) {
        conteudo = { ...cabecalhoDa(aba, alvo.nome), mensagens: [], erro: erro instanceof Error ? erro.message : String(erro) };
    } finally {
        aba.atualizandoTelaUnica = false;
        if (aba.relerTelaUnica) {
            aba.relerTelaUnica = false;
            setImmediate(() => void atualizarConversaAberta());
        }
    }
    if (!conteudo.erro) guardarLeitura(chaveDaConversa(alvo.conta, alvo.nome), conteudo);
    if (aberta !== alvo) return;
    const texto = JSON.stringify(conteudo);
    if (texto === ultimaConversaEnviada) return;
    ultimaConversaEnviada = texto;
    unificada.webContents.send("conversa", conteudo);
}

/**
 * A conversa guardada com o número agora tem o nome do contato salvo no WhatsApp: as notificações, a estrela e
 * as marcas dela passam para o nome novo, e a tela única abre a conversa com esse nome.
 */
function renomearConversa(contaId, antigo, novo) {
    const de = chaveDaConversa(contaId, antigo);
    const para = chaveDaConversa(contaId, novo);
    for (const lista of ["importantes", "ignoradas"]) {
        if (!config[lista].includes(de)) continue;
        config[lista] = [...new Set(config[lista].map((c) => (c === de ? para : c)))];
        salvarConfig();
    }
    for (const mapa of [atividade, abertasAqui, vistas]) {
        if (mapa.has(de)) {
            if (!mapa.has(para)) mapa.set(para, mapa.get(de));
            mapa.delete(de);
        }
    }
    let mudou = false;
    for (const m of mensagens) {
        if (m.conta === contaId && normalizar(m.titulo) === normalizar(antigo)) {
            m.titulo = novo;
            mudou = true;
        }
    }
    if (mudou) salvarMensagens();
    unificada.webContents.send("abrir-aqui", { conta: contaId, nome: novo });
    if (aberta?.conta === contaId && normalizar(aberta.nome) === normalizar(antigo)) abrirNaTelaUnica(contaId, novo);
    enviarListaUnificada();
}

/**
 * "Conversar com" a pessoa que escreveu no grupo: abre a conversa direta dela na tela única. Com a conversa na
 * lista, abre como as outras; sem ela, abre pelo número (o WhatsApp Web recarrega já na conversa nova).
 */
async function conversarCom(contaId, { nome, numero }) {
    const aba = abas.get(contaId);
    if (!aba || !daTelaUnica(aba)) return;
    const semTil = normalizar(nome.replace(/^~\s*/, ""));
    const naLista = aba.conversas?.find((c) => normalizar(c.nome) === normalizar(nome) || normalizar(c.nome) === semTil);
    const avisar = (nomeAberto) => unificada.webContents.send("abrir-aqui", { conta: contaId, nome: nomeAberto });
    if (naLista) {
        avisar(naLista.nome);
        return abrirNaTelaUnica(contaId, naLista.nome);
    }
    const digitos = (numero ?? "").replace(/\D/g, "");
    const erro = (texto) => unificada.webContents.send("conversa", { ...cabecalhoDa(aba, nome), mensagens: [], erro: texto });
    if (!aba.view || digitos.length < 8 || digitos.length > 15) {
        return erro(`Não achei a conversa com ${nome} nem o número dela. Abra pelo app (botão Abrir no app).`);
    }
    try {
        const titulo = await naFila(aba, async () => {
            await aba.view.webContents.loadURL(`https://web.whatsapp.com/send?phone=${digitos}`);
            const pagina = paginaDa(aba);
            for (let i = 0; i < 60; i++) {
                await pausa(500);
                const tela = await lerConversaAberta(pagina, "", 3);
                if (tela?.caixa && tela.titulo) return tela.titulo;
            }
            return null;
        });
        if (!titulo) return erro(`O WhatsApp não abriu a conversa com ${nome}. Tente pelo app (botão Abrir no app).`);
        avisar(titulo);
        abrirNaTelaUnica(contaId, titulo);
    } catch (falha) {
        erro(falha instanceof Error ? falha.message : String(falha));
    }
}

async function enviarNaTelaUnica({ id, conta, nome, texto, mencoes = [], imagem }) {
    const aba = abas.get(conta);
    const responder = (dados) => unificada.webContents.send("envio", { id, ...dados });
    if (!aba || !daTelaUnica(aba)) return responder({ ok: false, erro: "Conta não encontrada." });
    try {
        const apareceu = await naFila(aba, async () => {
            const tela = await abrirConversa(aba, nome, 5);
            if (imagem) return colarImagemEEnviar(aba, nome, tela, imagem, texto, mencoes);
            return digitarEEnviar(aba, nome, tela, texto, mencoes);
        });
        responder({ ok: true, confirmada: apareceu });
        atividade.set(chaveDaConversa(conta, nome), Date.now());
        abertasAqui.set(chaveDaConversa(conta, nome), Date.now());
    } catch (erro) {
        responder({ ok: false, erro: erro instanceof Error ? erro.message : String(erro) });
    }
    ultimaConversaEnviada = "";
    void atualizarConversaAberta();
    enviarListaUnificada();
}

const totalDaTelaUnica = () => listaUnificada().reduce((soma, item) => soma + (item.naoLidas && !item.silenciada && !item.ignorada ? 1 : 0), 0);

/** Enquanto a tela única está à vista, a conversa aberta e as listas são relidas mais vezes. */
function vigiarTelaUnica() {
    const aVista = () => config.ativa === CONVERSAS && janela.isVisible() && !janela.isMinimized();
    setInterval(() => aVista() && void atualizarConversaAberta(), 2000);
    setInterval(() => aVista() && lerListas(daTelaUnica), 5000);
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
        login: TIPOS[conta.tipo].login,
        aoNotificar: (dados) => receberNotificacao(aba, dados),
        aoClicar: () => {
            mostrarJanela();
            mostrar(conta.id);
        },
        aoMudarTitulo: (titulo) => atualizarNaoLidas(aba, naoLidasDoTitulo(titulo)),
        // Link clicado no serviço: abre no navegador padrão, não numa janela do navegador encaixado.
        aoAbrirLink: (url) => abrirNoNavegador(url),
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
            // A tela única lê e responde por esta aba enquanto ela está escondida: sem freio de página em segundo plano.
            backgroundThrottling: !TIPOS_DA_TELA_UNICA.has(conta.tipo),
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
        if (config.ativa !== conta.id && !porBaixoDaTelaUnica(aba)) view.setVisible(false);
        else if (porBaixoDaTelaUnica(aba)) acordar(aba);
    };
    wc.once("did-finish-load", () => setTimeout(aquecida, 3000));
    setTimeout(aquecida, 30_000);
    abas.set(conta.id, aba);
    carregarServico(aba);
}

const ESPERA_CARGA = 60_000;
const ESPERA_NOVA_TENTATIVA = 10_000;
const CARGA_INTERROMPIDA = -3; // ERR_ABORTED: outra navegação tomou o lugar, não é falha

/**
 * Abre a página do serviço e tenta de novo se ela falhar ou não começar a chegar: logo depois de o computador voltar
 * da suspensão, a rede ainda não está de pé, e a aba ficava vazia até a pessoa recarregar.
 */
function carregarServico(aba) {
    const wc = aba.view.webContents;
    let espera;
    let repetida = false;
    const agendar = (funcao, ms) => {
        clearTimeout(espera);
        espera = setTimeout(() => !wc.isDestroyed() && funcao(), ms);
    };
    const tentar = () => {
        agendar(() => {
            repetida = true;
            wc.stop();
            tentar();
        }, ESPERA_CARGA);
        wc.loadURL(TIPOS[aba.conta.tipo].url).catch(() => {}); // a falha chega em did-fail-load
    };
    // Só a página que chegou de verdade: a de erro do navegador não passa por aqui.
    wc.on("did-navigate", () => {
        clearTimeout(espera);
        if (!repetida) return;
        repetida = false;
        // A aba foi desenhada ainda vazia: precisa aparecer de novo para o serviço montar a lista.
        wc.once("did-finish-load", () => {
            aba.desenhada = false;
            setTimeout(() => acordar(aba), 3000);
        });
    });
    wc.on("did-fail-load", (_evento, codigo, _descricao, _url, principal) => {
        if (!principal || codigo === CARGA_INTERROMPIDA) return;
        repetida = true;
        agendar(tentar, ESPERA_NOVA_TENTATIVA);
    });
    tentar();
}

/**
 * Aba por baixo da tela única que nunca apareceu na tela: o navegador não monta as linhas da lista nem as
 * mensagens dela (o WhatsApp só monta o que é desenhado), e a tela única não consegue ler nada. Depois de aparecer
 * uma vez, ela segue funcionando por baixo. Por isso vem para a frente por um instante, uma vez só, e volta.
 */
function acordar(aba) {
    if (!aba.view || aba.desenhada || !porBaixoDaTelaUnica(aba) || !janela.isVisible() || janela.isMinimized()) return;
    aba.desenhada = true;
    janela.contentView.addChildView(aba.view); // já está na janela: só passa para a frente
    setTimeout(() => {
        if (!aba.view) return;
        janela.contentView.addChildView(aba.view, 0); // de volta para baixo de tudo
        aba.view.setVisible(config.ativa === aba.conta.id || porBaixoDaTelaUnica(aba) || aba.aquecendo);
    }, 250);
}

/** @param {{ focar?: boolean }} [opcoes] focar: false para não puxar o teclado (a janela está sem foco). */
function mostrar(id, { focar = true } = {}) {
    const destino = abas.get(id);
    // Sem Edge nem Chrome, o serviço encaixado abre no navegador padrão.
    if (destino?.encaixe && !Encaixe.disponivel()) return abrirNoNavegador(TIPOS[destino.conta.tipo].url);
    // A aba que não existe mais (ou a antiga Todas, guardada como a última aberta) vira a tela única.
    if (!destino) id = CONVERSAS;
    // A tela única é página do próprio programa, não de um serviço.
    const painel = id === CONVERSAS ? unificada : null;
    config.ativa = id;
    for (const [idAba, aba] of abas) {
        aba.view?.setVisible(idAba === id || aba.aquecendo || porBaixoDaTelaUnica(aba));
        if (idAba === id && aba.view) aba.desenhada = true;
        if (aba.encaixe && idAba !== id) aba.encaixe.esconder();
    }
    unificada.setVisible(id === CONVERSAS);
    // A que aparece fica por cima das abas que ainda estão sendo aquecidas.
    janela.contentView.addChildView(painel ?? destino.view ?? unificada);
    posicionar();
    if (destino?.encaixe && !painel) destino.encaixe.mostrar(areaFisica());
    if (focar) (painel ?? destino.view)?.webContents.focus();
    pararLeituraNaFrente();
    salvarConfig();
    enviarEstado();
    if (id === CONVERSAS) {
        lerListas(daTelaUnica);
        void atualizarConversaAberta();
    }
}

function posicionar() {
    const { width, height } = janela.getContentBounds();
    // Minimizada, a janela informa 0×0: as áreas zeradas ficavam assim ao restaurar, e a janela aparecia em branco.
    if (!width || !height) return;
    const conteudo = { x: LARGURA_BARRA, y: 0, width: Math.max(0, width - LARGURA_BARRA), height };
    barra.setBounds({ x: 0, y: 0, width: LARGURA_BARRA, height });
    unificada.setBounds(conteudo);
    for (const { view } of abas.values()) view?.setBounds(conteudo);
    abas.get(config.ativa)?.encaixe?.posicionar(areaFisica());
}

const naoLidasQueAvisam = () => mensagens.filter((m) => !m.lida && !m.silenciada && !ignorada(m.conta, m.titulo)).length;

/**
 * O número sobre o ícone da aba. Vem do título da página; o Google Chat, porém, não põe nele as mensagens diretas
 * nem os espaços com mensagem nova: ali vale também a lista lida, somando as conversas não lidas.
 */
function naoLidasDaAba(aba) {
    if (!aba) return 0;
    const doTitulo = aba.naoLidas ?? 0;
    if (aba.conta.tipo !== "googlechat") return doTitulo;
    const daLista = (aba.conversas ?? []).reduce((soma, c) => soma + (c.naoLidas > 0 && !ignorada(aba.conta.id, c.nome) ? c.naoLidas : 0), 0);
    return Math.max(doTitulo, daLista);
}

function enviarEstado() {
    // O nome e a imagem da conta vêm por último: são os que a pessoa escolheu, por cima dos do serviço.
    const contas = config.contas.map((c) => ({
        ...TIPOS[c.tipo],
        ...c,
        url: undefined,
        origens: undefined,
        nomeServico: TIPOS[c.tipo].nome,
        renomeada: !nomePadrao(c),
        naoLidas: naoLidasDaAba(abas.get(c.id)),
        numeroMarcado: undefined,
        acessoClaude: acessoDoClaude(c).liberado,
    }));
    const total = contas.reduce((soma, c) => soma + c.naoLidas, 0);
    barra.webContents.send("estado", { contas, ativa: config.ativa, conversas: totalDaTelaUnica() });
    enviarListaUnificada();
    janela.setTitle(total ? `(${total}) AppMensagens` : "AppMensagens");
    bandeja?.setToolTip(total ? `AppMensagens: ${total} não lida(s)` : "AppMensagens");
    // Pisca o botão na barra de tarefas a cada mensagem nova, menos das conversas silenciadas no serviço.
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
    // O próximo login pode ser de outro número: o acesso do Claude fica preso ao número marcado.
    aba.numero = undefined;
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
    mostrar(config.ativa === id ? CONVERSAS : config.ativa);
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
    const posicao = config.contas.findIndex((c) => c.id === id);
    const { conta } = aba;
    Menu.buildFromTemplate([
        { label: "Renomear…", click: () => abrirRenomear(id) },
        { label: "Mudar imagem…", click: () => void escolherImagem(id) },
        ...(aba.conta.imagem ? [{ label: "Remover imagem", click: () => trocarImagem(id, undefined) }] : []),
        { label: "Mover para cima", enabled: posicao > 0, click: () => moverConta(id, -1) },
        { label: "Mover para baixo", enabled: posicao < config.contas.length - 1, click: () => moverConta(id, 1) },
        { type: "separator" },
        {
            label: aba.numero ? `Uso desta conta (${aba.numero})` : "Uso desta conta",
            submenu: [
                { label: "Empresarial", type: "radio", checked: conta.uso === "empresarial", click: () => marcarUso(id, "empresarial") },
                { label: "Particular", type: "radio", checked: conta.uso === "particular", click: () => marcarUso(id, "particular") },
                { label: "Não definido", type: "radio", checked: !conta.uso, click: () => marcarUso(id, undefined) },
            ],
        },
        {
            label: "Acesso do Claude (MCP)",
            type: "checkbox",
            checked: acessoEscolhido(conta),
            click: (item) => void mudarAcessoDoClaude(id, item.checked),
        },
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
    dialogoRenomear.setMenu?.(null); // não existe no Mac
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
        height: 450,
        resizable: false,
        minimizable: false,
        maximizable: false,
        show: false,
        title: "Configurações",
        icon: ICONE,
        autoHideMenuBar: true,
        webPreferences: { preload: path.join(__dirname, "configuracoes", "preload.js"), contextIsolation: true, sandbox: true },
    });
    janelaConfiguracoes.setMenu?.(null); // não existe no Mac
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
            voltarParaTelaUnica: config.voltarParaTelaUnica ? "1" : "0",
            segundosParaVoltar: String(config.segundosParaVoltar),
            abrirNoMensageiro: config.abrirNoMensageiro ? "1" : "0",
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
    // Aberto pelo sistema ao entrar (--oculto no Windows; o Mac não passa argumentos), começa só na bandeja.
    const oculto = NO_MAC ? app.getLoginItemSettings().wasOpenedAtLogin : process.argv.includes(ARGUMENTO_OCULTO);
    janela = new BaseWindow({
        width: 1280,
        height: 820,
        minWidth: 640,
        minHeight: 480,
        title: "AppMensagens",
        icon: ICONE,
        show: !oculto,
    });
    janela.setMenu?.(null);
    // Janela que estava na bandeja e reapareceu: acorda as abas que ficam por baixo da tela única.
    for (const evento of ["show", "restore"]) {
        janela.on(evento, () => {
            posicionar(); // a aba pode ter mudado com a janela minimizada
            pararLeituraNaFrente();
            setTimeout(() => abas.forEach(acordar), 300);
        });
    }

    barra = new WebContentsView({
        webPreferences: { preload: path.join(__dirname, "barra", "preload.js"), contextIsolation: true, sandbox: true },
    });
    barra.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    barra.webContents.on("will-navigate", (evento) => evento.preventDefault());
    janela.contentView.addChildView(barra);
    barra.webContents.on("did-finish-load", enviarEstado);
    void barra.webContents.loadFile(path.join(__dirname, "barra", "index.html"));

    unificada = new WebContentsView({
        webPreferences: { preload: path.join(__dirname, "conversas", "preload.js"), contextIsolation: true, sandbox: true, spellcheck: true },
    });
    unificada.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    unificada.webContents.on("will-navigate", (evento) => evento.preventDefault());
    unificada.setVisible(false);
    janela.contentView.addChildView(unificada);
    unificada.webContents.on("did-finish-load", () => {
        ultimaListaEnviada = "";
        enviarListaUnificada();
        ultimaConversaEnviada = "";
        void atualizarConversaAberta();
    });
    void unificada.webContents.loadFile(path.join(__dirname, "conversas", "index.html"));

    for (const conta of config.contas) criarAba(conta);
    mostrar(config.ativa ?? CONVERSAS);

    janela.on("resize", posicionar);
    // Ao voltar para a janela, o Electron põe o teclado nas abas dele: devolve ao navegador encaixado.
    janela.on("focus", () =>
        setTimeout(() => {
            const ativa = abas.get(config.ativa);
            if (ativa?.encaixe) return ativa.encaixe.focar();
            // Escondido enquanto a janela estava sem foco, o Google Chat pode ter ficado com o teclado.
            for (const aba of abas.values()) aba.encaixe?.liberarTeclado();
            (ativa?.view ?? unificada).webContents.focus();
        }, 0),
    );
    // Ao passar para um monitor com outra escala, a área em pixels físicos muda.
    janela.on("moved", posicionar);
    janela.on("focus", () => janela.flashFrame(false));
    // Volta para a tela única depois do tempo sem foco escolhido nas configurações; voltar à janela antes cancela.
    janela.on("blur", () => {
        clearTimeout(esperaParaVoltar);
        esperaParaVoltar = setTimeout(voltarParaTelaUnicaSeSaiu, Math.max(400, config.segundosParaVoltar * 1000));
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
 * A pessoa foi para outro programa: a janela volta para a tela única. Diálogos do próprio programa (renomear, Configurações,
 * escolher imagem) e o navegador encaixado do Google Chat, com os menus dele, contam como a mesma janela.
 */
let esperaParaVoltar;

function voltarParaTelaUnicaSeSaiu() {
    if (!config.voltarParaTelaUnica || saindo || janela.isFocused()) return;
    if (NO_MAC) {
        if (app.isActive()) return;
    } else {
        const pid = processoEmPrimeiroPlano();
        if (!pid || pid === process.pid) return;
        if ([...abas.values()].some((aba) => aba.encaixe?.processo?.pid === pid)) return;
    }
    if (config.ativa !== CONVERSAS) mostrar(CONVERSAS, { focar: false });
    // De volta ao começo: sem texto na pesquisa e no filtro "Tudo", a lista mostra todas as conversas.
    unificada?.webContents.send("ao-comeco");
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
                label: NO_MAC ? "Iniciar com o Mac" : "Iniciar com o Windows",
                type: "checkbox",
                checked: app.getLoginItemSettings({ args: [ARGUMENTO_OCULTO] }).openAtLogin,
                click: (item) => app.setLoginItemSettings({ openAtLogin: item.checked, args: [ARGUMENTO_OCULTO] }),
            },
            {
                label: "Permitir acesso do Claude (MCP)",
                type: "checkbox",
                checked: config.mcp,
                click: (item) => {
                    config.mcp = item.checked;
                    salvarConfig();
                    enviarEstado();
                },
            },
            { label: "Leitura das listas…", click: () => (mostrarJanela(), mostrarLeituraDasListas()) },
            { type: "separator" },
            { label: "Sair", click: () => app.quit() },
        ]),
    );
    // No Mac, o clique no ícone já abre o menu; a janela volta pelo menu ou pelo Dock.
    if (!NO_MAC) bandeja.on("click", mostrarJanela);
}

// Só a barra lateral fala com o processo principal.
const daBarra = (evento) => evento.sender === barra?.webContents;

ipcMain.on("selecionar", (evento, id) => daBarra(evento) && typeof id === "string" && mostrar(id));
ipcMain.on("menu-da-conta", (evento, id) => daBarra(evento) && typeof id === "string" && menuDaConta(id));
ipcMain.on("reordenar", (evento, ids) => {
    const valido = Array.isArray(ids) && ids.length <= 200 && ids.every((id) => typeof id === "string");
    if (daBarra(evento) && valido) reordenar(ids);
});
ipcMain.on("adicionar", (evento) => daBarra(evento) && menuAdicionar());
ipcMain.on("configuracoes", (evento) => daBarra(evento) && abrirConfiguracoes());
ipcMain.on("configurar", (evento, opcoes) => {
    if (evento.sender !== janelaConfiguracoes?.webContents || !opcoes) return;
    if (typeof opcoes.voltarParaTelaUnica === "boolean") config.voltarParaTelaUnica = opcoes.voltarParaTelaUnica;
    if (segundosValidos(opcoes.segundosParaVoltar)) config.segundosParaVoltar = opcoes.segundosParaVoltar;
    if (typeof opcoes.abrirNoMensageiro === "boolean") config.abrirNoMensageiro = opcoes.abrirNoMensageiro;
    salvarConfig();
    enviarListaUnificada();
});
const abaDoRemetente = (evento) => [...abas.values()].find((a) => a.view?.webContents === evento.sender);

const daTela = (evento) => evento.sender === unificada?.webContents;
const textoValido = (valor, limite) => typeof valor === "string" && valor.trim().length > 0 && valor.length <= limite;
ipcMain.on("tela-abrir", (evento, conta, nome) => {
    if (!daTela(evento) || !textoValido(conta, 60) || !textoValido(nome, 200)) return;
    if (config.abrirNoMensageiro) void abrirNoMensageiro(conta, nome);
    else abrirNaTelaUnica(conta, nome);
});
ipcMain.on("tela-ignorar", (evento, conta, nome) => {
    if (daTela(evento) && textoValido(conta, 60) && textoValido(nome, 200)) alternarIgnorada(conta, nome);
});
ipcMain.on("tela-importante", (evento, conta, nome) => {
    if (daTela(evento) && textoValido(conta, 60) && textoValido(nome, 200)) alternarImportante(conta, nome);
});
ipcMain.on("tela-fechar", (evento) => {
    if (!daTela(evento)) return;
    aberta = null;
    enviarListaUnificada();
});
const IMAGEM_COLADA = /^data:image\/(png|jpeg|gif|webp|bmp);base64,[A-Za-z0-9+/=]+$/;
ipcMain.on("tela-enviar", (evento, pedido) => {
    const imagem = typeof pedido?.imagem === "string" && pedido.imagem.length <= 12_000_000 && IMAGEM_COLADA.test(pedido.imagem) ? pedido.imagem : undefined;
    const texto = typeof pedido?.texto === "string" && pedido.texto.length <= 4000 ? pedido.texto.trim() : null;
    const mencoes = Array.isArray(pedido?.mencoes) ? pedido.mencoes.filter((m) => textoValido(m, 100)).slice(0, 30) : [];
    const valido = textoValido(pedido?.id, 60) && textoValido(pedido?.conta, 60) && textoValido(pedido?.nome, 200) && texto !== null && (texto || imagem);
    if (daTela(evento) && valido) void enviarNaTelaUnica({ id: pedido.id, conta: pedido.conta, nome: pedido.nome, texto, mencoes, imagem });
});
ipcMain.on("tela-conversar", (evento, conta, pessoa) => {
    const numero = typeof pessoa?.numero === "string" && pessoa.numero.length <= 30 ? pessoa.numero : "";
    if (daTela(evento) && textoValido(conta, 60) && textoValido(pessoa?.nome, 100)) void conversarCom(conta, { nome: pessoa.nome, numero });
});
// Áudio da conversa aberta: toca (ou pausa) no WhatsApp, por baixo da tela única; o som sai pelo programa. O clique
// conta como gesto da pessoa, que o navegador exige para tocar som.
ipcMain.on("tela-audio", (evento, conta, id) => {
    const aba = abas.get(conta);
    if (!daTela(evento) || !textoValido(id, 200) || aba?.conta.tipo !== "whatsapp" || !aba.view) return;
    void aba.view.webContents
        .executeJavaScript(`${TOCAR_AUDIO}(${JSON.stringify(id)})`, true)
        .then(() => pausa(700))
        .then(() => atualizarConversaAberta())
        .catch(() => {});
});
// Reação a uma mensagem da conversa aberta na tela única, pelo WhatsApp por baixo: mouse em cima da mensagem,
// botão de reagir e o emoji da bandeja.
// Um emoji só (com modificadores e junções), como os que a tela única oferece.
const ehEmoji = (texto) => typeof texto === "string" && texto.length <= 16 && /^[\p{Extended_Pictographic}\p{Emoji_Component}\u200d\ufe0f\u20e3]+$/u.test(texto) && /\p{Extended_Pictographic}/u.test(texto);
async function reagir(aba, ref, emoji) {
    const pagina = paginaDa(aba);
    const ponto = await pagina.avaliar(`${PONTO_DA_MENSAGEM}(${JSON.stringify(ref)})`);
    if (!ponto) throw new Error("A mensagem saiu da tela do WhatsApp. Abra a conversa de novo e tente outra vez.");
    await pausa(250);
    let botao = null;
    for (let i = 0; i < 8 && !botao; i++) {
        await pagina.comEntrada((enviar) => enviar("Input.dispatchMouseEvent", { type: "mouseMoved", x: ponto.x + (i % 2), y: ponto.y }));
        await pausa(200);
        botao = await pagina.avaliar(`${BOTAO_REAGIR}(${JSON.stringify(ref)})`);
    }
    if (!botao) throw new Error("O WhatsApp não mostrou o botão de reagir nesta mensagem.");
    await pagina.comEntrada((enviar) => clicar(enviar, botao));
    let alvo = null;
    for (let i = 0; i < 10 && !alvo; i++) {
        await pausa(200);
        alvo = await pagina.avaliar(`${EMOJI_DA_REACAO}(${JSON.stringify(emoji)})`);
    }
    // Fora da bandeja rápida: o "+" abre o seletor com todos, que é rolado até o emoji aparecer.
    if (!alvo) {
        const mais = await pagina.avaliar(MAIS_REACOES + "()");
        if (mais) {
            await pagina.comEntrada((enviar) => clicar(enviar, mais));
            await pausa(500);
            for (let passo = 0; passo < 40 && !alvo; passo++) {
                alvo = await pagina.avaliar(`${EMOJI_DA_REACAO}(${JSON.stringify(emoji)})`);
                if (alvo) break;
                if (!(await pagina.avaliar(ROLAR_SELETOR + "()"))) break;
                await pausa(150);
            }
        }
    }
    if (!alvo) {
        await pagina.comEntrada((enviar) => enviar("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 }));
        throw new Error("Não achei o emoji na bandeja de reações do WhatsApp.");
    }
    await pagina.comEntrada((enviar) => clicar(enviar, alvo));
}
ipcMain.on("tela-reagir", (evento, conta, ref, emoji) => {
    const aba = abas.get(conta);
    if (!daTela(evento) || !textoValido(ref, 20) || !ehEmoji(emoji) || aba?.conta.tipo !== "whatsapp" || !aba.view) return;
    void naFila(aba, () => reagir(aba, ref, emoji))
        .then(() => ({ ok: true }), (erro) => ({ ok: false, erro: erro instanceof Error ? erro.message : String(erro) }))
        .then((resposta) => {
            unificada.webContents.send("reacao", { ref, ...resposta });
            return pausa(600).then(() => atualizarConversaAberta());
        });
});
// Link clicado numa mensagem da tela única: navegador padrão do Windows.
ipcMain.on("tela-link", (evento, url) => {
    if (daTela(evento) && textoValido(url, 4000)) abrirNoNavegador(url);
});
// Foto, áudio e o resto que a tela única não mostra: abre a aba do serviço, já na conversa.
ipcMain.on("tela-abrir-aba", (evento, conta) => {
    if (daTela(evento) && typeof conta === "string" && abas.has(conta)) mostrar(conta);
});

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
app.on("activate", () => janela && mostrarJanela()); // clique no Dock do Mac
app.on("before-quit", () => {
    saindo = true;
    ponte?.parar();
    for (const aba of abas.values()) aba.encaixe?.encerrar();
    if (gravacaoPendente) {
        clearTimeout(gravacaoPendente);
        fs.writeFileSync(arquivoMensagens(), JSON.stringify({ mensagens }));
    }
});
app.on("window-all-closed", () => app.quit());

app.whenReady().then(() => {
    if (!primeiraInstancia) return;
    app.setAppUserModelId("com.appmensagens.desktop");
    config = lerConfig();
    lerMensagens();
    novasAnteriores = naoLidasQueAvisam(); // as que já estavam não lidas não fazem piscar
    criarJanela();
    criarBandeja();
    setInterval(lerListas, INTERVALO_LEITURA);
    vigiarTelaUnica();
    ponte = new PonteMcp({ arquivo: path.join(app.getPath("userData"), "mcp.json"), executar: executarParaClaude });
    ponte.iniciar();
});
