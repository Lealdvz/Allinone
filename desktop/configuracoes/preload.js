const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("configuracoes", {
    alterar: (opcoes) => ipcRenderer.send("configurar", opcoes),
});
