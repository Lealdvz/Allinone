const lista = document.getElementById("contas");
const todas = document.getElementById("todas");

document.getElementById("adicionar").addEventListener("click", () => window.appMensagens.adicionar());
document.getElementById("configuracoes").addEventListener("click", () => window.appMensagens.configuracoes());
todas.addEventListener("click", () => window.appMensagens.selecionar("todas"));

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

window.appMensagens.aoMudarEstado(({ contas, ativa, novas }) => {
    todas.className = ativa === "todas" ? "conta ativa" : "conta";
    todas.replaceChildren("☰", ...(novas ? [contador(novas)] : []));
    todas.title = novas ? `Todas as mensagens · ${novas} não lida(s)` : "Todas as mensagens";
    lista.replaceChildren(
        ...contas.map((conta) => {
            const botao = document.createElement("button");
            botao.dataset.id = conta.id;
            botao.className = conta.id === ativa ? "conta ativa" : "conta";
            botao.style.setProperty("--cor", conta.cor);
            const servico = conta.renomeada ? ` (${conta.nomeServico})` : "";
            botao.title = `${conta.nome}${servico}${conta.naoLidas ? ` · ${conta.naoLidas} não lida(s)` : ""}\nBotão direito: renomear, mudar a imagem, recarregar, sair, remover`;
            if (conta.imagem) {
                // Com imagem, o selo do serviço fica no canto, para continuar dando para saber qual é.
                const imagem = document.createElement("img");
                imagem.src = conta.imagem;
                imagem.alt = "";
                const selo = document.createElement("span");
                selo.className = "selo";
                selo.textContent = conta.sigla;
                botao.classList.add("com-imagem");
                botao.append(imagem, selo);
            } else {
                botao.textContent = conta.sigla;
            }
            if (conta.naoLidas) botao.append(contador(conta.naoLidas));
            if (!conta.renomeada) return botao;
            const item = document.createElement("div");
            item.className = "item";
            const rotulo = document.createElement("span");
            rotulo.className = "rotulo";
            rotulo.textContent = conta.nome;
            item.append(botao, rotulo);
            return item;
        }),
    );
});
