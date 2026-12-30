// Canal de depuração com o navegador encaixado, pelo --remote-debugging-pipe: duas pontas de pipe herdadas
// pelo processo (3: o navegador lê, 4: o navegador escreve), sem porta de rede que outro programa alcance.
// Cada mensagem é um JSON terminado por \0.
const { ACHAR_CONVERSA, LER_CONVERSAS, LER_LISTA_INTEIRA, LER_NAVEGACAO_GOOGLECHAT, acharComEspera } = require("./conversa");

const BINDING = "__appMensagensCdp";

// Roda dentro das páginas do serviço, antes dos scripts delas: copia cada notificação para as mensagens recebidas.
// O mesmo que barra/preload-servico.js faz nas abas do Electron, avisando pelo binding do canal.
// Só nas origens do serviço: as extensões internas do navegador também têm páginas e service workers.
const copiador = (origens) => `(() => {
    const avisar = globalThis.${BINDING};
    if (!avisar || globalThis.__appMensagensAbertas || !${JSON.stringify(origens)}.includes(location.origin)) return;
    const abertas = new Map();
    globalThis.__appMensagensAbertas = abertas;
    let sequencia = 0;
    const fotoComoDataUrl = async (url) => {
        if (typeof url !== "string" || !url) return "";
        try {
            const arquivo = await (await fetch(url)).blob();
            if (arquivo.size > 60000 || !arquivo.type.startsWith("image/")) return "";
            const bytes = new Uint8Array(await arquivo.arrayBuffer());
            let binario = "";
            for (let i = 0; i < bytes.length; i += 8192) binario += String.fromCharCode(...bytes.subarray(i, i + 8192));
            return "data:" + arquivo.type + ";base64," + btoa(binario);
        } catch {
            return "";
        }
    };
    const copiar = (titulo, opcoes, ref) => {
        const o = opcoes ?? {};
        void fotoComoDataUrl(o.icon).then((icone) =>
            avisar(JSON.stringify({ tipo: "nova", ref, titulo: String(titulo ?? ""), corpo: String(o.body ?? ""), icone })),
        );
    };
    const Original = globalThis.Notification;
    if (Original && typeof window !== "undefined") {
        globalThis.Notification = class Notification extends Original {
            constructor(titulo, opcoes) {
                super(titulo, opcoes);
                const ref = "n" + Date.now() + "-" + ++sequencia;
                abertas.set(ref, this);
                if (abertas.size > 200) abertas.delete(abertas.keys().next().value);
                this.addEventListener("click", () => avisar(JSON.stringify({ tipo: "clicou" })));
                copiar(titulo, opcoes, ref);
            }
        };
    }
    const registro = globalThis.ServiceWorkerRegistration?.prototype;
    if (registro?.showNotification) {
        const mostrarOriginal = registro.showNotification;
        registro.showNotification = function (titulo, opcoes) {
            copiar(titulo, opcoes, "");
            return mostrarOriginal.call(this, titulo, opcoes);
        };
    }
})();`;

class CanalCdp {
    /**
     * @param {import("node:child_process").ChildProcess} processo navegador aberto com --remote-debugging-pipe
     * @param {object} opcoes
     * @param {string[]} opcoes.origens origens do serviço: recebem a permissão de notificação
     * @param {(dados: object, sessao: string) => void} opcoes.aoNotificar
     * @param {() => void} opcoes.aoClicar
     */
    constructor(processo, opcoes) {
        this.opcoes = opcoes;
        this.copiador = copiador(opcoes.origens);
        this.escrita = processo.stdio[3];
        this.proximoId = 0;
        this.pendentes = new Map();
        this.paginas = new Set();
        this.levados = new Set(); // janelas novas já entregues ao navegador padrão ou trazidas para a tela
        this.pedidos = new Map(); // endereço clicado que abriu cada janela nova
        this.recebido = "";
        this.escrita.on("error", () => {});
        processo.stdio[4].on("error", () => {});
        processo.stdio[4].on("data", (pedaco) => this.receber(pedaco));
    }

    async iniciar() {
        for (const origin of this.opcoes.origens) {
            await this.enviar("Browser.setPermission", { permission: { name: "notifications" }, setting: "granted", origin });
        }
        // Microfone e câmera para as chamadas: o navegador encaixado não consegue mostrar a pergunta de permissão
        // (a janelinha dela fica em branco) e a chamada travava em "Clique em Permitir". As chamadas do Google Chat
        // rodam no Google Meet.
        const chamadas = this.opcoes.origens.some((o) => o.endsWith(".google.com")) ? ["https://meet.google.com"] : [];
        for (const origin of [...this.opcoes.origens, ...chamadas]) {
            await this.enviar("Browser.grantPermissions", { origin, permissions: ["audioCapture", "videoCapture", "notifications"] }).catch(() => {});
        }
        await this.enviar("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
        // Para ver as janelas novas que um link abre (e mandá-las para o navegador padrão).
        await this.enviar("Target.setDiscoverTargets", { discover: true });
    }

    /**
     * Link aberto em janela nova (target=_blank, window.open): fecha a janela do navegador encaixado e entrega o
     * endereço a aoAbrirLink, que abre no navegador padrão do Windows. A primeira página é a do serviço; páginas
     * do próprio serviço e o login do Google continuam no navegador encaixado, em janela trazida para a tela.
     */
    vigiarJanela(info) {
        if (info.type !== "page") return;
        this.principal ??= info.targetId;
        if (info.targetId === this.principal) return this.manterNoServico(info);
        let endereco;
        try {
            endereco = new URL(info.url);
        } catch {
            return;
        }
        if (endereco.protocol !== "https:" && endereco.protocol !== "http:") return;
        if (this.opcoes.origens.some((origem) => endereco.origin === origem)) return this.trazerParaTela(info.targetId);
        // O login do Google fica no navegador encaixado. As chamadas (Google Meet) vão para o navegador padrão,
        // como os links: lá a pergunta de microfone e câmera aparece e a chamada ganha janela própria.
        // Um link que só passou pelo login a caminho de outro site também vai, com o endereço que foi clicado.
        let url = info.url;
        if (endereco.hostname === "accounts.google.com") {
            const pedido = this.pedidos.get(info.targetId);
            if (!pedido || new URL(pedido).hostname === "accounts.google.com") return this.trazerParaTela(info.targetId);
            url = pedido;
        }
        if (this.levados.has(info.targetId)) return;
        this.levados.add(info.targetId);
        void this.enviar("Target.closeTarget", { targetId: info.targetId }).catch(() => {});
        this.opcoes.aoAbrirLink?.(url);
    }

    /** O navegador encaixado nasce fora da tela, e as janelas novas dele também: esta precisa aparecer. */
    async trazerParaTela(targetId) {
        if (this.levados.has(targetId)) return;
        this.levados.add(targetId);
        const { windowId } = await this.enviar("Browser.getWindowForTarget", { targetId });
        await this.enviar("Browser.setWindowBounds", { windowId, bounds: { left: 120, top: 80, width: 1000, height: 720 } });
        await this.enviar("Target.activateTarget", { targetId });
    }

    enviar(method, params = {}, sessionId) {
        const id = ++this.proximoId;
        const mensagem = sessionId ? { id, method, params, sessionId } : { id, method, params };
        return new Promise((resolver, rejeitar) => {
            this.pendentes.set(id, { resolver, rejeitar });
            this.escrita.write(JSON.stringify(mensagem) + "\0");
        });
    }

    receber(pedaco) {
        this.recebido += pedaco.toString("utf8");
        let fim;
        while ((fim = this.recebido.indexOf("\0")) >= 0) {
            const texto = this.recebido.slice(0, fim);
            this.recebido = this.recebido.slice(fim + 1);
            let mensagem;
            try {
                mensagem = JSON.parse(texto);
            } catch {
                continue;
            }
            if (mensagem.id && this.pendentes.has(mensagem.id)) {
                const { resolver, rejeitar } = this.pendentes.get(mensagem.id);
                this.pendentes.delete(mensagem.id);
                if (mensagem.error) rejeitar(new Error(mensagem.error.message));
                else resolver(mensagem.result);
            } else if (mensagem.method) {
                void this.evento(mensagem).catch(() => {});
            }
        }
    }

    /**
     * Sem login, o Google Chat manda para a propaganda do Google Workspace, e o "Fazer login" de lá leva ao cadastro
     * de empresa, sem botão de voltar no modo app. A página principal que cai no Workspace vai direto ao login do
     * Google, que depois volta ao Chat.
     */
    manterNoServico(info) {
        if (!this.opcoes.login) return;
        let endereco;
        try {
            endereco = new URL(info.url);
        } catch {
            return;
        }
        if (endereco.hostname !== "workspace.google.com") return;
        const sessao = this.sessaoDe?.get(info.targetId);
        if (!sessao || this.levandoAoLogin === info.url) return;
        this.levandoAoLogin = info.url;
        void this.enviar("Page.navigate", { url: this.opcoes.login }, sessao).catch(() => {});
    }

    async evento({ method, params, sessionId }) {
        // Chega antes da janela que ele anuncia.
        if (method === "Page.windowOpen") return void (this.ultimoPedido = params.url);
        if (method === "Target.targetCreated" && params.targetInfo.type === "page" && this.principal && this.ultimoPedido) {
            if (/^https?:/.test(this.ultimoPedido)) this.pedidos.set(params.targetInfo.targetId, this.ultimoPedido);
            this.ultimoPedido = "";
        }
        if (method === "Target.targetCreated" || method === "Target.targetInfoChanged") return this.vigiarJanela(params.targetInfo);
        if (method === "Target.attachedToTarget") return this.preparar(params);
        if (method === "Target.detachedFromTarget") return void this.paginas.delete(params.sessionId);
        if (method === "Runtime.bindingCalled" && params.name === BINDING) {
            let dados;
            try {
                dados = JSON.parse(params.payload);
            } catch {
                return;
            }
            if (dados?.tipo === "nova") this.opcoes.aoNotificar(dados, sessionId);
            else if (dados?.tipo === "clicou") this.opcoes.aoClicar();
        }
    }

    /** Cada página, quadro e service worker do navegador: põe o copiador antes de os scripts dele rodarem. */
    async preparar({ sessionId, targetInfo, waitingForDebugger }) {
        const s = sessionId;
        // Sem esperar as respostas: numa janela aberta por link, o navegador só responde depois de liberada, e esperar
        // antes de liberar deixava a janela parada, "Sem título", fora da tela. A ordem de envio é respeitada.
        const mandar = (metodo, parametros = {}) => void this.enviar(metodo, parametros, s).catch(() => {});
        if (targetInfo.type === "tab") {
            // Nas versões novas, cada aba é um alvo acima da página: é preciso descer até ela.
            mandar("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
        } else if (targetInfo.type === "page" || targetInfo.type === "iframe") {
            if (targetInfo.type === "page") {
                this.paginas.add(s);
                (this.sessaoDe ??= new Map()).set(targetInfo.targetId, s);
                this.manterNoServico(targetInfo);
            }
            mandar("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
            // O binding só aparece nos contextos com o domínio Runtime ligado.
            mandar("Runtime.enable");
            mandar("Runtime.addBinding", { name: BINDING });
            mandar("Page.enable");
            mandar("Page.addScriptToEvaluateOnNewDocument", { source: this.copiador, runImmediately: true });
        } else if (
            (targetInfo.type === "service_worker" || targetInfo.type === "worker") &&
            this.opcoes.origens.some((origem) => targetInfo.url.startsWith(origem + "/"))
        ) {
            // Aqui se espera: liberar o service worker junto com estes comandos derrubava a página inteira.
            try {
                await this.enviar("Runtime.enable", {}, s);
                await this.enviar("Runtime.addBinding", { name: BINDING }, s);
                await this.enviar("Runtime.evaluate", { expression: this.copiador }, s);
            } catch {
                // sem o copiador, o service worker segue funcionando
            }
        }
        if (waitingForDebugger) mandar("Runtime.runIfWaitingForDebugger");
    }

    /** Clica no nome do contato na lista de conversas de uma das páginas abertas. Diz se achou. */
    async clicarConversa(nome) {
        let sessao;
        const ponto = await acharComEspera(async () => {
            let resposta = null; // null: nenhuma página pronta ainda; false: procurou e não achou
            for (const s of this.paginas) {
                const valor = (
                    await this.enviar(
                        "Runtime.evaluate",
                        { expression: `${ACHAR_CONVERSA}(${JSON.stringify(nome)})`, returnByValue: true, awaitPromise: true },
                        s,
                    ).catch(() => null)
                )?.result?.value;
                if (valor) {
                    sessao = s;
                    return valor;
                }
                if (valor === false) resposta = false;
            }
            return resposta;
        });
        if (ponto) {
            const s = sessao;
            const { x, y } = ponto;
            await this.enviar("Input.dispatchMouseEvent", { type: "mouseMoved", x, y }, s).catch(() => {});
            await this.enviar("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 }, s).catch(() => {});
            await this.enviar("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 }, s).catch(() => {});
            return true;
        }
        return false;
    }

    /** Lê a lista de conversas (veja LER_CONVERSAS) da página que tiver uma; com limite, a lista inteira. */
    async lerConversas(limite) {
        // A coluna do meio só é a lista na tela Início; dentro de uma conversa, ela é a própria conversa, e as
        // mensagens viravam "conversas". Fora da Início, vale a coluna da esquerda (o negrito diz mensagem nova).
        const navegacao = await this.avaliar(LER_NAVEGACAO_GOOGLECHAT).catch(() => null);
        if (navegacao?.conversas?.length && !navegacao.naInicio) return navegacao;
        const expression = limite ? `${LER_LISTA_INTEIRA}(${Number(limite)})` : LER_CONVERSAS;
        let resposta = null;
        for (const s of this.paginas) {
            const valor = (
                await this.enviar("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, s).catch(() => null)
            )?.result?.value;
            if (valor?.conversas?.length) return valor;
            resposta ??= valor ?? null;
        }
        return navegacao?.conversas?.length ? navegacao : resposta;
    }

    /**
     * Avalia uma expressão (pode devolver promessa) nas páginas do serviço e devolve o primeiro valor que não for
     * null. Guarda a página que respondeu: os comandos de entrada seguintes vão para ela.
     */
    async avaliar(expression) {
        for (const s of this.paginas) {
            const valor = (
                await this.enviar("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, s).catch(() => null)
            )?.result?.value;
            if (valor !== undefined && valor !== null) {
                this.sessaoUsada = s;
                return valor;
            }
        }
        return null;
    }

    /** Comando de entrada (Input.*) na página que respondeu por último a avaliar. */
    entrada(metodo, parametros) {
        if (!this.sessaoUsada || !this.paginas.has(this.sessaoUsada)) return Promise.reject(new Error("A página do serviço não está pronta."));
        return this.enviar(metodo, parametros, this.sessaoUsada);
    }

    /** Repete o clique na notificação original: o próprio serviço abre a conversa. */
    clicar(ref, sessionId) {
        const expression = `globalThis.__appMensagensAbertas?.get(${JSON.stringify(ref)})?.dispatchEvent(new Event("click"))`;
        return this.enviar("Runtime.evaluate", { expression }, sessionId).catch(() => {});
    }
}

module.exports = { CanalCdp };
