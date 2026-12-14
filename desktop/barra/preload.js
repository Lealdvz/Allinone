const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("appMensagens", {
    aoMudarEstado: (funcao) => ipcRenderer.on("estado", (_evento, estado) => funcao(estado)),
    selecionar: (id) => ipcRenderer.send("selecionar", id),
    menuDaConta: (id) => ipcRenderer.send("menu-da-conta", id),
    reordenar: (ids) => ipcRenderer.send("reordenar", ids),
    adicionar: () => ipcRenderer.send("adicionar"),
    configuracoes: () => ipcRenderer.send("configuracoes"),
});
