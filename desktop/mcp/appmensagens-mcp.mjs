#!/usr/bin/env node
// Servidor MCP do AppMensagens: deixa o Claude ler e enviar mensagens pelas contas abertas no programa.
// Fala MCP por stdio (JSON-RPC, uma mensagem por linha) e repassa cada ferramenta para a ponte local do
// programa (ponte-mcp.js), que confere a regra de acesso de cada conta. Sem dependências: só Node 18+.
//
// Registrar no Claude Code:
//   claude mcp add appmensagens --scope user -- node C:\caminho\para\desktop\mcp\appmensagens-mcp.mjs
//
// A pasta de dados do programa é %APPDATA%\AppMensagens (no Mac, ~/Library/Application Support/AppMensagens); outra pode ser dada em APPMENSAGENS_DADOS.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

const VERSAO = "0.16.0";
const PROTOCOLOS = ["2025-06-18", "2025-03-26", "2024-11-05"];
const dados = process.platform === "darwin" ? join(homedir(), "Library", "Application Support") : (process.env.APPDATA ?? "");
const pasta = process.env.APPMENSAGENS_DADOS || join(dados, "AppMensagens");

const conta = { type: "string", description: 'Id da conta, como "whatsapp-1" (veja listar_contas).' };
const conversa = { type: "string", description: "Nome da conversa como aparece na lista do serviço (veja listar_conversas)." };
const limite = { type: "integer", minimum: 1, maximum: 100, description: "Quantas mensagens devolver (padrão 30)." };

const FERRAMENTAS = [
    {
        name: "listar_contas",
        description:
            "Lista as contas abertas no AppMensagens (WhatsApp, Telegram, Instagram, Messenger, Google Chat, Discord, Slack, Teams), " +
            "com o uso marcado (empresarial ou particular), o número do WhatsApp logado e se o Claude tem acesso. " +
            "Use primeiro, para saber o id da conta certa. No WhatsApp, só a conta empresarial é liberada; a particular só com " +
            "autorização que a própria pessoa dá no programa.",
        inputSchema: { type: "object", properties: {}, additionalProperties: false },
        annotations: { title: "Listar contas", readOnlyHint: true },
    },
    {
        name: "listar_conversas",
        description: "Lê a lista de conversas de uma conta: nome, prévia da última mensagem e quantas não lidas.",
        inputSchema: { type: "object", properties: { conta }, required: ["conta"], additionalProperties: false },
        annotations: { title: "Listar conversas", readOnlyHint: true },
    },
    {
        name: "mensagens_recebidas",
        description:
            "Mensagens recebidas guardadas pelo programa (copiadas das notificações), só das contas liberadas, " +
            "da mais antiga para a mais nova.",
        inputSchema: {
            type: "object",
            properties: {
                conta: { ...conta, description: "Só desta conta (opcional)." },
                apenas_nao_lidas: { type: "boolean", description: "Só as ainda não lidas." },
                limite,
            },
            additionalProperties: false,
        },
        annotations: { title: "Mensagens recebidas", readOnlyHint: true },
    },
    {
        name: "ler_conversa",
        description:
            "Abre uma conversa na aba da conta (sem trocar a aba que a pessoa está vendo) e lê as últimas mensagens. " +
            "Atenção: abrir a conversa marca as mensagens dela como lidas no serviço.",
        inputSchema: { type: "object", properties: { conta, conversa, limite }, required: ["conta", "conversa"], additionalProperties: false },
        annotations: { title: "Ler conversa", readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    {
        name: "enviar_mensagem",
        description:
            "Envia uma mensagem de texto numa conversa, pela conta indicada. O programa confere que a conversa aberta tem o " +
            "nome pedido antes de digitar; se não tiver, nada é enviado. Só envie o que a pessoa aprovou.",
        inputSchema: {
            type: "object",
            properties: { conta, conversa, texto: { type: "string", description: "Texto da mensagem. Quebras de linha viram linhas da mesma mensagem." } },
            required: ["conta", "conversa", "texto"],
            additionalProperties: false,
        },
        annotations: { title: "Enviar mensagem", readOnlyHint: false, destructiveHint: true, openWorldHint: true },
    },
];

function lerPonte() {
    try {
        const { porta, chave } = JSON.parse(readFileSync(join(pasta, "mcp.json"), "utf8"));
        if (Number.isInteger(porta) && typeof chave === "string") return { porta, chave };
    } catch {
        // cai no erro abaixo
    }
    throw new Error("O AppMensagens não está aberto (ou é uma versão sem o acesso do Claude). Abra o programa e tente de novo.");
}

async function chamarPrograma(ferramenta, argumentos) {
    const { porta, chave } = lerPonte();
    let resposta;
    try {
        resposta = await fetch(`http://127.0.0.1:${porta}/chamar`, {
            method: "POST",
            headers: { Authorization: `Bearer ${chave}`, "Content-Type": "application/json" },
            body: JSON.stringify({ ferramenta, argumentos }),
            signal: AbortSignal.timeout(90_000),
        });
    } catch {
        throw new Error("Não consegui falar com o AppMensagens. Ele pode ter sido fechado; abra o programa e tente de novo.");
    }
    const corpo = await resposta.json().catch(() => ({ erro: `Resposta inválida (HTTP ${resposta.status}).` }));
    if (corpo.erro) throw new Error(corpo.erro);
    return corpo.resultado;
}

const enviar = (mensagem) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...mensagem })}\n`);

async function tratar({ id, method, params }) {
    switch (method) {
        case "initialize": {
            const pedido = params?.protocolVersion;
            return {
                protocolVersion: PROTOCOLOS.includes(pedido) ? pedido : PROTOCOLOS[0],
                capabilities: { tools: {} },
                serverInfo: { name: "appmensagens", version: VERSAO },
                instructions:
                    "Acesso às contas de mensagens abertas no AppMensagens. Comece por listar_contas. No WhatsApp, use só a conta " +
                    "com uso empresarial; a particular fica bloqueada pelo programa até a pessoa liberar. Antes de enviar_mensagem, " +
                    "mostre o texto e o destinatário à pessoa e espere a aprovação dela.",
            };
        }
        case "ping":
            return {};
        case "tools/list":
            return { tools: FERRAMENTAS };
        case "tools/call": {
            const nome = params?.name;
            if (!FERRAMENTAS.some((f) => f.name === nome)) throw Object.assign(new Error(`Ferramenta desconhecida: ${nome}`), { codigo: -32602 });
            try {
                const resultado = await chamarPrograma(nome, params?.arguments ?? {});
                return { content: [{ type: "text", text: JSON.stringify(resultado, null, 2) }] };
            } catch (erro) {
                return { content: [{ type: "text", text: erro.message }], isError: true };
            }
        }
        default:
            if (id === undefined) return undefined; // notificação (initialized, cancelled...): sem resposta
            throw Object.assign(new Error(`Método desconhecido: ${method}`), { codigo: -32601 });
    }
}

const linhas = createInterface({ input: process.stdin });
linhas.on("line", async (linha) => {
    if (!linha.trim()) return;
    let mensagem;
    try {
        mensagem = JSON.parse(linha);
    } catch {
        return enviar({ id: null, error: { code: -32700, message: "JSON inválido." } });
    }
    const { id } = mensagem;
    try {
        const resultado = await tratar(mensagem);
        if (id !== undefined && resultado !== undefined) enviar({ id, result: resultado });
    } catch (erro) {
        if (id !== undefined) enviar({ id, error: { code: erro.codigo ?? -32603, message: erro.message } });
    }
});
linhas.on("close", () => process.exit(0));
