const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("tela", {
    aoMudarLista: (funcao) => ipcRenderer.on("lista", (_evento, dados) => funcao(dados)),
    aoMudarConversa: (funcao) => ipcRenderer.on("conversa", (_evento, dados) => funcao(dados)),
    aoAbrirDeFora: (funcao) => ipcRenderer.on("abrir-aqui", (_evento, dados) => funcao(dados)),
    aoVoltarAoComeco: (funcao) => ipcRenderer.on("ao-comeco", () => funcao()),
    aoEnviar: (funcao) => ipcRenderer.on("envio", (_evento, dados) => funcao(dados)),
    abrir: (conta, nome) => ipcRenderer.send("tela-abrir", conta, nome),
    fechar: () => ipcRenderer.send("tela-fechar"),
    alternarImportante: (conta, nome) => ipcRenderer.send("tela-importante", conta, nome),
    alternarIgnorada: (conta, nome) => ipcRenderer.send("tela-ignorar", conta, nome),
    enviar: (pedido) => ipcRenderer.send("tela-enviar", pedido),
    abrirNaAba: (conta) => ipcRenderer.send("tela-abrir-aba", conta),
    reagir: (conta, ref, emoji) => ipcRenderer.send("tela-reagir", conta, ref, emoji),
    aoReagir: (funcao) => ipcRenderer.on("reacao", (_evento, dados) => funcao(dados)),
    tocarAudio: (conta, id) => ipcRenderer.send("tela-audio", conta, id),
    abrirLink: (url) => ipcRenderer.send("tela-link", url),
    conversarCom: (conta, pessoa) => ipcRenderer.send("tela-conversar", conta, pessoa),
});
