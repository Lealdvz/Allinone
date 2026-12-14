// Ponte local entre o programa e o servidor MCP (mcp/appmensagens-mcp.mjs), que o Claude usa para ler e
// enviar mensagens. Escuta só em 127.0.0.1, numa porta escolhida pelo sistema, e exige uma chave nova a cada
// abertura do programa. A porta e a chave ficam em mcp.json, na pasta de dados do programa, que só o usuário do
// Windows lê. A regra de quais contas o Claude pode usar fica no programa (main.js), não aqui nem no MCP.
const http = require("node:http");
const fs = require("node:fs");
const { randomBytes, timingSafeEqual } = require("node:crypto");

const MAXIMO_PEDIDO = 64 * 1024;

class PonteMcp {
    /**
     * @param {object} opcoes
     * @param {string} opcoes.arquivo caminho do mcp.json
     * @param {(ferramenta: string, argumentos: object) => Promise<unknown>} opcoes.executar
     */
    constructor({ arquivo, executar }) {
        this.arquivo = arquivo;
        this.executar = executar;
        this.chave = randomBytes(32).toString("hex");
        this.servidor = null;
        // Uma operação por vez: duas ao mesmo tempo clicariam e digitariam na mesma página.
        this.fila = Promise.resolve();
    }

    iniciar() {
        this.servidor = http.createServer((pedido, resposta) => void this.atender(pedido, resposta));
        this.servidor.listen(0, "127.0.0.1", () => {
            const { port } = this.servidor.address();
            fs.writeFileSync(this.arquivo, JSON.stringify({ porta: port, chave: this.chave, pid: process.pid }), { mode: 0o600 });
        });
    }

    parar() {
        this.servidor?.close();
        try {
            fs.rmSync(this.arquivo, { force: true });
        } catch {
            // Sem o arquivo, o MCP só avisa que o programa está fechado.
        }
    }

    autorizado(pedido) {
        const recebida = Buffer.from(/^Bearer (\w+)$/.exec(pedido.headers.authorization ?? "")?.[1] ?? "");
        const esperada = Buffer.from(this.chave);
        return recebida.length === esperada.length && timingSafeEqual(recebida, esperada);
    }

    async atender(pedido, resposta) {
        const responder = (status, corpo) => {
            resposta.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
            resposta.end(JSON.stringify(corpo));
        };
        if (pedido.method !== "POST" || pedido.url !== "/chamar") return responder(404, { erro: "Caminho desconhecido." });
        if (!this.autorizado(pedido)) return responder(401, { erro: "Chave inválida." });
        let texto = "";
        for await (const pedaco of pedido) {
            texto += pedaco;
            if (texto.length > MAXIMO_PEDIDO) return responder(413, { erro: "Pedido grande demais." });
        }
        let corpo;
        try {
            corpo = JSON.parse(texto);
        } catch {
            return responder(400, { erro: "JSON inválido." });
        }
        const { ferramenta, argumentos } = corpo ?? {};
        if (typeof ferramenta !== "string") return responder(400, { erro: "Falta a ferramenta." });
        const vez = this.fila.then(() => this.executar(ferramenta, argumentos && typeof argumentos === "object" ? argumentos : {}));
        this.fila = vez.catch(() => undefined);
        try {
            responder(200, { resultado: await vez });
        } catch (erro) {
            responder(200, { erro: erro instanceof Error ? erro.message : String(erro) });
        }
    }
}

module.exports = { PonteMcp };
