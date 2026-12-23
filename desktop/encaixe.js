// Abre um serviço no navegador padrão do Windows (Chrome ou Edge) em modo app, com perfil próprio do programa, e encaixa a janela
// dele dentro da janela do AppMensagens. Serve para o Google Chat, que recusa login em navegador embutido.
const { spawn, execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { CanalCdp } = require("./cdp");

let win32;
function api() {
    if (win32) return win32;
    const koffi = require("koffi");
    const user32 = koffi.load("user32.dll");
    win32 = {
        FindWindowExW: user32.func("intptr_t __stdcall FindWindowExW(intptr_t pai, intptr_t depoisDe, const char16_t *classe, const char16_t *titulo)"),
        GetWindowThreadProcessId: user32.func("uint32_t __stdcall GetWindowThreadProcessId(intptr_t janela, _Out_ uint32_t *pid)"),
        GetWindowTextW: user32.func("int __stdcall GetWindowTextW(intptr_t janela, _Out_ uint16_t *texto, int maximo)"),
        IsWindow: user32.func("bool __stdcall IsWindow(intptr_t janela)"),
        IsWindowVisible: user32.func("bool __stdcall IsWindowVisible(intptr_t janela)"),
        SetParent: user32.func("intptr_t __stdcall SetParent(intptr_t janela, intptr_t pai)"),
        GetWindowLongPtrW: user32.func("intptr_t __stdcall GetWindowLongPtrW(intptr_t janela, int indice)"),
        SetWindowLongPtrW: user32.func("intptr_t __stdcall SetWindowLongPtrW(intptr_t janela, int indice, intptr_t valor)"),
        SetWindowPos: user32.func("bool __stdcall SetWindowPos(intptr_t janela, intptr_t depoisDe, int x, int y, int largura, int altura, uint32_t opcoes)"),
        ShowWindow: user32.func("bool __stdcall ShowWindow(intptr_t janela, int modo)"),
        GetWindowRect: user32.func("bool __stdcall GetWindowRect(intptr_t janela, _Out_ int32_t *retangulo)"),
        CreateWindowExW: user32.func(
            "intptr_t __stdcall CreateWindowExW(uint32_t estiloEx, const char16_t *classe, const char16_t *titulo, uint32_t estilo, int x, int y, int largura, int altura, intptr_t pai, intptr_t menu, intptr_t instancia, intptr_t parametro)",
        ),
        DestroyWindow: user32.func("bool __stdcall DestroyWindow(intptr_t janela)"),
        PostMessageW: user32.func("bool __stdcall PostMessageW(intptr_t janela, uint32_t mensagem, uintptr_t w, intptr_t l)"),
        AttachThreadInput: user32.func("int __stdcall AttachThreadInput(uint32_t de, uint32_t para, int juntar)"),
        SetFocus: user32.func("intptr_t __stdcall SetFocus(intptr_t janela)"),
        GetForegroundWindow: user32.func("intptr_t __stdcall GetForegroundWindow()"),
        GetFocus: user32.func("intptr_t __stdcall GetFocus()"),
        IsChild: user32.func("bool __stdcall IsChild(intptr_t pai, intptr_t janela)"),
    };
    return win32;
}

const GWL_STYLE = -16;
const WS_CHILD = 0x40000000;
const WS_CLIPSIBLINGS = 0x04000000;
const WS_CLIPCHILDREN = 0x02000000;
const SEM_MOLDURA = 0x80000000 | 0x00c00000 | 0x00040000 | 0x00020000 | 0x00010000 | 0x00080000; // popup, título, bordas, botões
const SWP_NOZORDER = 0x0004;
const SWP_NOACTIVATE = 0x0010;
const SWP_FRAMECHANGED = 0x0020;
const HWND_TOP = 0;
const WM_CLOSE = 0x0010;
const SW_HIDE = 0;
const SW_SHOW = 5;
// Maior borda e maior barra de título aceitas em volta da página do navegador, em pixels (veja bordasDe).
const BORDA_MAXIMA = 40;
const TOPO_MAXIMO = 160;

/** Navegador escolhido como padrão no Windows: "chrome", "edge" ou "" (outro, ou não deu para ler). */
function navegadorPadrao() {
    try {
        const saida = execFileSync(
            "reg",
            ["query", "HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https\\UserChoice", "/v", "ProgId"],
            { encoding: "utf8", windowsHide: true, timeout: 3000 },
        );
        if (/ChromeHTML/i.test(saida)) return "chrome";
        if (/MSEdgeHTM/i.test(saida)) return "edge";
    } catch {
        // sem a chave: fica a ordem de sempre
    }
    return "";
}

/** Executável do navegador: o padrão do Windows, se for Chrome ou Edge; senão, o que estiver instalado. */
let executavelEscolhido;
function navegadorDoSistema() {
    if (executavelEscolhido !== undefined) return executavelEscolhido; // lido uma vez por abertura do programa
    const pastas = [process.env["ProgramFiles(x86)"], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean);
    const edge = pastas.map((p) => path.join(p, "Microsoft", "Edge", "Application", "msedge.exe"));
    const chrome = pastas.map((p) => path.join(p, "Google", "Chrome", "Application", "chrome.exe"));
    const ordem = navegadorPadrao() === "chrome" ? [...chrome, ...edge] : [...edge, ...chrome];
    executavelEscolhido = ordem.find((caminho) => fs.existsSync(caminho));
    return executavelEscolhido;
}

/** Pasta de perfil de cada navegador: Chrome e Edge não podem dividir a mesma. */
function perfilPara(perfil, executavel) {
    return /chrome\.exe$/i.test(executavel) ? `${perfil}-chrome` : perfil;
}

function tituloDa(janela) {
    const texto = Buffer.alloc(512);
    const tamanho = api().GetWindowTextW(janela, texto, 256);
    return tamanho > 0 ? texto.toString("utf16le", 0, tamanho * 2) : "";
}

/**
 * Janela principal que o processo do navegador abriu: visível e do tamanho de uma janela (não as pequenas de apoio).
 * Não espera o título: ela é pega assim que aparece, para o ícone dela não ficar na barra de tarefas do Windows.
 */
function janelaDoProcesso(pid) {
    const w = api();
    for (let janela = 0; ; ) {
        janela = w.FindWindowExW(0, janela, "Chrome_WidgetWin_1", null);
        if (!janela) return 0;
        const dono = [0];
        if (!w.GetWindowThreadProcessId(janela, dono) || dono[0] !== pid || !w.IsWindowVisible(janela)) continue;
        const r = retangulo(janela);
        if (tituloDa(janela) || (r && r[2] - r[0] >= 200 && r[3] - r[1] >= 150)) return janela;
    }
}

function retangulo(janela) {
    const r = new Int32Array(4);
    return api().GetWindowRect(janela, r) ? r : null;
}

/**
 * Quanto a barra de título e as bordas que o navegador desenha ocupam em volta da página.
 * A página fica na janela filha Chrome_RenderWidgetHostHWND; a diferença entre os dois retângulos são as bordas.
 * A página às vezes não acompanha a mudança de tamanho da janela (tela bloqueada, monitor desligado), e a diferença sai
 * negativa ou enorme. Essa medida não vale (null): usada, encolhia a janela um pouco a cada conferência, até sumir.
 */
function bordasDe(janela) {
    const pagina = api().FindWindowExW(janela, 0, "Chrome_RenderWidgetHostHWND", null);
    const fora = retangulo(janela);
    const dentro = pagina && retangulo(pagina);
    if (!fora || !dentro) return null;
    const bordas = { esquerda: dentro[0] - fora[0], topo: dentro[1] - fora[1], direita: fora[2] - dentro[2], baixo: fora[3] - dentro[3] };
    const cabe = (valor, maximo) => valor >= 0 && valor <= maximo;
    const { esquerda, topo, direita, baixo } = bordas;
    if (!cabe(topo, TOPO_MAXIMO) || ![esquerda, direita, baixo].every((valor) => cabe(valor, BORDA_MAXIMA))) return null;
    return bordas;
}

class Encaixe {
    /**
     * @param {object} opcoes
     * @param {string} opcoes.url endereço aberto em modo app
     * @param {string} opcoes.perfil pasta do perfil do navegador, só deste serviço
     * @param {() => number} opcoes.pai HWND da janela do AppMensagens
     * @param {string[]} opcoes.origens origens do serviço, que podem mostrar notificações
     * @param {(dados: object) => void} opcoes.aoNotificar notificação nova, para as mensagens recebidas
     * @param {() => void} opcoes.aoClicar clique numa notificação do serviço
     * @param {(titulo: string) => void} opcoes.aoMudarTitulo
     * @param {(erro: string) => void} opcoes.aoFalhar
     */
    constructor(opcoes) {
        this.opcoes = opcoes;
        this.processo = null;
        this.janela = 0;
        this.visivel = false;
        this.area = null;
        this.titulo = "";
        this.moldura = 0;
        this.filas = null;
        this.bordas = { esquerda: 0, topo: 0, direita: 0, baixo: 0 };
    }

    static disponivel() {
        return process.platform === "win32" && Boolean(navegadorDoSistema());
    }

    iniciar() {
        if (this.processo) return;
        if (process.platform !== "win32") return this.opcoes.aoFalhar("Neste sistema, o Google Chat abre no navegador padrão, fora do programa.");
        const executavel = navegadorDoSistema();
        if (!executavel) return this.opcoes.aoFalhar("Não achei o Google Chrome nem o Microsoft Edge neste computador.");
        // Perfil próprio: o login fica com o programa, e o processo aberto é o dono da janela que vamos encaixar.
        // A janela nasce fora da tela, para não piscar antes de ser encaixada.
        this.processo = spawn(
            executavel,
            [
                `--app=${this.opcoes.url}`,
                `--user-data-dir=${perfilPara(this.opcoes.perfil, executavel)}`,
                "--no-first-run",
                "--no-default-browser-check",
                "--window-position=-32000,-32000",
                // Escondido, o navegador segue rodando em ritmo normal: a tela única lê e responde por ele.
                "--disable-background-timer-throttling",
                "--disable-renderer-backgrounding",
                "--disable-backgrounding-occluded-windows",
                // Canal por pipe (pontas 3 e 4 abaixo) para copiar as notificações para as mensagens recebidas.
                "--remote-debugging-pipe",
            ],
            { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] },
        );
        const processo = this.processo;
        processo.on("error", (erro) => this.opcoes.aoFalhar(`Não consegui abrir o navegador: ${erro.message}`));
        this.refs = new Map();
        this.canal = new CanalCdp(processo, {
            origens: this.opcoes.origens,
            login: this.opcoes.login,
            aoNotificar: (dados, sessao) => {
                if (dados.ref) {
                    this.refs.set(dados.ref, sessao);
                    if (this.refs.size > 200) this.refs.delete(this.refs.keys().next().value);
                }
                this.opcoes.aoNotificar(dados);
            },
            aoClicar: this.opcoes.aoClicar,
            aoAbrirLink: this.opcoes.aoAbrirLink,
        });
        // Sem o canal o serviço funciona igual na aba; só as mensagens não entram nas recebidas.
        this.canal.iniciar().catch(() => {});
        const inicio = Date.now();
        processo.on("exit", () => {
            if (this.processo !== processo) return;
            this.processo = null;
            this.janela = 0;
            this.soltarFilas();
            // Fechado por dentro (Ctrl+W): reabre se a aba está à vista. Se caiu logo ao abrir, não insiste.
            if (this.visivel && Date.now() - inicio > 10_000) this.iniciar();
        });
        this.procurarJanela(processo, Date.now());
    }

    procurarJanela(processo, inicio) {
        if (this.processo !== processo) return;
        const janela = janelaDoProcesso(processo.pid);
        if (!janela) {
            if (Date.now() - inicio > 30_000) return this.opcoes.aoFalhar("A janela do navegador não apareceu.");
            // Bem rápido no começo: enquanto não é encaixada, a janela aparece na barra de tarefas.
            setTimeout(() => this.procurarJanela(processo, inicio), Date.now() - inicio < 15_000 ? 50 : 300);
            return;
        }
        this.encaixar(janela);
    }

    encaixar(janela) {
        const w = api();
        // Moldura do tamanho da aba: o navegador fica dentro dela, e o Windows corta o que passar da aba.
        if (!this.moldura || !w.IsWindow(this.moldura)) {
            this.moldura = w.CreateWindowExW(0, "STATIC", null, WS_CHILD | WS_CLIPCHILDREN | WS_CLIPSIBLINGS, 0, 0, 0, 0, this.opcoes.pai(), 0, 0, 0);
        }
        if (!this.moldura) return this.opcoes.aoFalhar("Não consegui criar a área do serviço na janela.");
        const estilo = Number(w.GetWindowLongPtrW(janela, GWL_STYLE)) >>> 0;
        w.SetWindowLongPtrW(janela, GWL_STYLE, ((estilo & ~SEM_MOLDURA) | WS_CHILD) >>> 0);
        w.SetParent(janela, this.moldura);
        w.ShowWindow(janela, SW_SHOW);
        // Cada programa tem a sua fila de teclado: sem juntar as duas, o que se digita na aba não chega ao navegador.
        const nosso = w.GetWindowThreadProcessId(this.opcoes.pai(), [0]);
        const deles = w.GetWindowThreadProcessId(janela, [0]);
        this.filas = nosso && deles && w.AttachThreadInput(nosso, deles, 1) ? [nosso, deles] : null;
        this.janela = janela;
        this.aplicar();
        this.focar();
        this.vigiarTitulo();
    }

    /** Lê a lista de conversas da página do serviço; null se o navegador não está aberto. */
    lerConversas(limite) {
        return this.processo && this.canal ? this.canal.lerConversas(limite) : null;
    }

    /**
     * Abre a conversa de uma mensagem recebida: clica no nome do contato na lista de conversas; sem achar,
     * repete o clique na notificação original, que só existe enquanto a página não recarregou.
     */
    async abrirConversa(nome, ref) {
        if (!this.processo || !this.canal) return;
        if (nome && (await this.canal.clicarConversa(nome))) return;
        const sessao = ref && this.refs?.get(ref);
        if (sessao) await this.canal.clicar(ref, sessao);
    }

    /** Avalia uma expressão na página do serviço (veja CanalCdp.avaliar); null se o navegador não está aberto. */
    avaliar(expressao) {
        return this.processo && this.canal ? this.canal.avaliar(expressao) : Promise.resolve(null);
    }

    /** Clique ou tecla na página do serviço, mesmo com a aba escondida. */
    entrada(metodo, parametros) {
        if (!this.processo || !this.canal) return Promise.reject(new Error("O navegador do serviço não está aberto."));
        return this.canal.entrada(metodo, parametros);
    }

    /** Põe o teclado no navegador, quando a aba dele está à vista. */
    focar() {
        if (this.visivel && this.janela && api().IsWindow(this.janela)) api().SetFocus(this.janela);
    }

    soltarFilas() {
        if (this.filas) api().AttachThreadInput(this.filas[0], this.filas[1], 0);
        this.filas = null;
    }

    vigiarTitulo() {
        clearInterval(this.relogio);
        this.relogio = setInterval(() => {
            if (!this.janela || !api().IsWindow(this.janela)) return clearInterval(this.relogio);
            const titulo = tituloDa(this.janela);
            if (titulo !== this.titulo) {
                this.titulo = titulo;
                this.opcoes.aoMudarTitulo(titulo);
            }
            // A página só aparece depois de carregar: confere a moldura de novo até ela existir.
            if (this.visivel) this.aplicar();
        }, 2000);
    }

    /** Área em pixels físicos, relativa ao interior da janela do AppMensagens. */
    posicionar(area) {
        this.area = area;
        this.aplicar();
    }

    mostrar(area) {
        this.visivel = true;
        this.area = area;
        this.iniciar();
        this.aplicar();
        this.focar();
    }

    esconder() {
        this.visivel = false;
        this.aplicar();
        this.liberarTeclado();
    }

    /**
     * Escondido, o navegador não pode ficar com o teclado: com as filas de entrada juntas (veja focar), o foco do
     * Windows pode continuar na janela escondida dele, e o que se digita nas outras abas vai para ela. Devolve o foco
     * à janela do programa.
     */
    liberarTeclado() {
        if (this.visivel || !this.moldura) return;
        const w = api();
        const foco = w.GetFocus();
        if (!foco || (foco !== this.moldura && !w.IsChild(this.moldura, foco))) return;
        const pai = this.opcoes.pai();
        if (pai) w.SetFocus(pai);
    }

    aplicar() {
        if (!this.moldura) return;
        const w = api();
        if (!this.visivel || !this.area) {
            w.ShowWindow(this.moldura, SW_HIDE);
            return;
        }
        const { x, y, width, height } = this.area;
        // Por cima da camada em que o Electron desenha a barra e as abas, que cobre a janela inteira.
        w.SetWindowPos(this.moldura, HWND_TOP, x, y, width, height, SWP_NOACTIVATE);
        if (this.janela && w.IsWindow(this.janela)) {
            this.bordas = bordasDe(this.janela) ?? this.bordas;
            const { esquerda, topo, direita, baixo } = this.bordas;
            // O navegador fica maior que a aba: a barra de título e as bordas dele caem fora e só a página aparece.
            w.SetWindowPos(
                this.janela,
                0,
                -esquerda,
                -topo,
                width + esquerda + direita,
                height + topo + baixo,
                SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED,
            );
        }
        w.ShowWindow(this.moldura, SW_SHOW);
    }

    /** Fecha o navegador como um fechamento normal, para ele não acusar "não foi encerrado corretamente". */
    encerrar() {
        clearInterval(this.relogio);
        const processo = this.processo;
        const janela = this.janela;
        this.processo = null;
        this.janela = 0;
        this.soltarFilas();
        if (!processo || processo.exitCode !== null) return processo;
        const w = api();
        if (janela && w.IsWindow(janela)) {
            // Solta da janela do programa antes de fechar: ela pode ser destruída logo em seguida, ao sair.
            w.ShowWindow(janela, SW_HIDE);
            w.SetParent(janela, 0);
            w.PostMessageW(janela, WM_CLOSE, 0, 0);
            setTimeout(() => processo.exitCode === null && processo.kill(), 5000).unref();
        } else {
            processo.kill();
        }
        return processo;
    }

    /** Fecha o navegador, apaga o perfil e tira a área da janela: para quando o serviço é removido. */
    async descartar() {
        await this.apagarPerfil();
        if (this.moldura) api().DestroyWindow(this.moldura);
        this.moldura = 0;
    }

    /** Fecha o navegador e apaga o perfil (o login) deste serviço. */
    async apagarPerfil() {
        const processo = this.encerrar();
        if (processo && processo.exitCode === null) await new Promise((resolver) => processo.once("exit", resolver));
        for (const pasta of [this.opcoes.perfil, `${this.opcoes.perfil}-chrome`]) {
            await fs.promises.rm(pasta, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
        }
    }
}

/** Processo dono da janela em primeiro plano no Windows; 0 se não der para saber. */
function processoEmPrimeiroPlano() {
    try {
        const w = api();
        const janela = w.GetForegroundWindow();
        if (!janela) return 0;
        const pid = [0];
        w.GetWindowThreadProcessId(janela, pid);
        return pid[0];
    } catch {
        return 0;
    }
}

module.exports = { Encaixe, processoEmPrimeiroPlano };
