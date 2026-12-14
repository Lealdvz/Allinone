const lista = document.getElementById("contas");
const todas = document.getElementById("todas");
const conversas = document.getElementById("conversas");
const iconeConversas = conversas.querySelector("svg");

document.getElementById("adicionar").addEventListener("click", () => window.appMensagens.adicionar());
document.getElementById("configuracoes").addEventListener("click", () => window.appMensagens.configuracoes());
todas.addEventListener("click", () => window.appMensagens.selecionar("todas"));
conversas.addEventListener("click", () => window.appMensagens.selecionar("conversas"));

function contador(numero) {
    const elemento = document.createElement("span");
    elemento.className = "contador";
    elemento.textContent = numero > 99 ? "99+" : String(numero);
    return elemento;
}

lista.addEventListener("click", (evento) => {
    const botao = evento.target.closest("button[data-id]");
    if (botao) window.appMensagens.selecionar(botao.dataset.id);
});

lista.addEventListener("contextmenu", (evento) => {
    const botao = evento.target.closest("button[data-id]");
    if (!botao) return;
    evento.preventDefault();
    window.appMensagens.menuDaConta(botao.dataset.id);
});

// ---------- arrastar um botão para mudar a ordem ----------

/** Item (botão, ou botão com o nome embaixo) sendo arrastado. */
let arrastado = null;
let ordemAntes = "";
/** Estado que chegou durante o arrasto: é desenhado quando ele termina, para não sumir com o item da mão. */
let estadoPendente = null;

const ordemAtual = () => [...lista.children].map((item) => item.dataset.conta);

lista.addEventListener("dragstart", (evento) => {
    const item = evento.target.closest?.("[data-conta]");
    if (!item) return;
    arrastado = item;
    ordemAntes = ordemAtual().join();
    evento.dataTransfer.effectAllowed = "move";
    evento.dataTransfer.setData("text/plain", item.dataset.conta);
    // A classe entra depois: o Chromium tira a "foto" do item arrastado no início, e ela deve sair sem o apagado.
    requestAnimationFrame(() => item.classList.add("arrastando"));
});

lista.addEventListener("dragover", (evento) => {
    if (!arrastado) return;
    evento.preventDefault();
    evento.dataTransfer.dropEffect = "move";
    // O item vai antes do primeiro cujo meio está abaixo do ponteiro.
    const depois = [...lista.children].find((item) => {
        if (item === arrastado) return false;
        const r = item.getBoundingClientRect();
        return evento.clientY < r.top + r.height / 2;
    });
    if (depois !== arrastado.nextElementSibling) lista.insertBefore(arrastado, depois ?? null);
});

lista.addEventListener("drop", (evento) => {
    if (arrastado) evento.preventDefault();
});

lista.addEventListener("dragend", () => {
    if (!arrastado) return;
    arrastado.classList.remove("arrastando");
    arrastado = null;
    const ordem = ordemAtual();
    if (ordem.join() !== ordemAntes) window.appMensagens.reordenar(ordem);
    if (estadoPendente) desenhar(estadoPendente);
    estadoPendente = null;
});

window.appMensagens.aoMudarEstado((estado) => {
    if (arrastado) estadoPendente = estado;
    else desenhar(estado);
});

function desenhar({ contas, ativa, novas, conversas: naoLidasConversas }) {
    todas.className = ativa === "todas" ? "conta ativa" : "conta";
    todas.replaceChildren("☰", ...(novas ? [contador(novas)] : []));
    todas.title = novas ? `Todas as mensagens · ${novas} não lida(s)` : "Todas as mensagens";
    conversas.className = ativa === "conversas" ? "conta ativa" : "conta";
    conversas.replaceChildren(iconeConversas, ...(naoLidasConversas ? [contador(naoLidasConversas)] : []));
    conversas.title = `Conversas: WhatsApp e Google Chat numa tela só${naoLidasConversas ? ` · ${naoLidasConversas} com não lidas` : ""}`;
    lista.replaceChildren(
        ...contas.map((conta) => {
            const botao = document.createElement("button");
            botao.dataset.id = conta.id;
            botao.className = conta.id === ativa ? "conta ativa" : "conta";
            botao.style.setProperty("--cor", conta.cor);
            const servico = conta.renomeada ? ` (${conta.nomeServico})` : "";
            const uso = conta.uso ? `\nUso: ${conta.uso}` : "";
            const claude = `\nClaude: ${conta.acessoClaude ? "pode acessar" : "sem acesso"}`;
            botao.title = `${conta.nome}${servico}${conta.naoLidas ? ` · ${conta.naoLidas} não lida(s)` : ""}${uso}${claude}\nArraste para mudar a ordem. Botão direito: renomear, uso, acesso do Claude, recarregar, sair, remover`;
            if (conta.imagem) {
                // Com imagem, o selo do serviço fica no canto, para continuar dando para saber qual é.
                const imagem = document.createElement("img");
                imagem.src = conta.imagem;
                imagem.alt = "";
                imagem.draggable = false;
                const selo = document.createElement("span");
                selo.className = "selo";
                selo.textContent = conta.sigla;
                botao.classList.add("com-imagem");
                botao.append(imagem, selo);
            } else {
                botao.textContent = conta.sigla;
            }
            if (conta.naoLidas) botao.append(contador(conta.naoLidas));
            let item = botao;
            if (conta.renomeada) {
                item = document.createElement("div");
                item.className = "item";
                const rotulo = document.createElement("span");
                rotulo.className = "rotulo";
                rotulo.textContent = conta.nome;
                item.append(botao, rotulo);
            }
            item.dataset.conta = conta.id;
            item.draggable = true;
            return item;
        }),
    );
}
