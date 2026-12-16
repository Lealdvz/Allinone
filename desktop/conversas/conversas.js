// Tela única: as conversas do WhatsApp (empresarial e particular) e do Google Chat, numa lista
// só. A conversa abre aqui mesmo, e a resposta sai pela conta certa; a etiqueta diz de onde é cada uma.
const lista = document.getElementById("lista");
const listaVazia = document.getElementById("lista-vazia");
const busca = document.getElementById("busca");
const filtros = document.getElementById("filtros");
const nada = document.getElementById("nada");
const secao = document.getElementById("conversa");
const cabeca = document.getElementById("cabeca");
const caixaMensagens = document.getElementById("mensagens");
const texto = document.getElementById("texto");
const botaoEnviar = document.getElementById("enviar");
const anexoCaixa = document.getElementById("anexo");
const anexoImagem = document.getElementById("anexo-imagem");
const listaMencoes = document.getElementById("mencoes");

let itens = [];
let aberta = null; // { conta, nome }
let abrirNoMensageiro = false; // opção das Configurações: o clique leva à aba do serviço
let conversa = null; // último conteúdo recebido da conversa aberta
// Áudio que mandei tocar: id -> { espera (ms), confirmado }. O WhatsApp só diz que está tocando na próxima
// leitura: até lá (ou até a espera acabar), vale o pedido. Depois, vale o que o WhatsApp mostra: parou, acabou.
const tocandoAqui = new Map();
const ESPERA_PARA_COMECAR = 5000;

/** Mensagem de voz: botão de tocar e pausar (o som sai do WhatsApp, por baixo) e a duração. */
function desenharAudio(audio) {
    const caixa = criar("div", "audio-mensagem");
    const botao = criar("button", "tocar-audio");
    botao.type = "button";
    const barra = criar("span", "barra-audio");
    const tempo = criar("span", "tempo-audio", audio.duracao || "");
    const pedido = tocandoAqui.get(audio.id);
    if (audio.tocando) tocandoAqui.set(audio.id, { espera: 0, confirmado: true });
    // Parou na página: acabou (ou foi pausado lá). Sem ter começado, desiste depois da espera.
    else if (pedido && (pedido.confirmado || pedido.espera < Date.now())) tocandoAqui.delete(audio.id);
    const marcar = () => {
        const tocando = audio.tocando || tocandoAqui.has(audio.id);
        botao.textContent = tocando ? "⏸" : "▶";
        botao.title = tocando ? "Pausar" : "Ouvir";
        caixa.classList.toggle("tocando", tocando);
        // A barra anda com o áudio, quando o WhatsApp diz onde ele está.
        caixa.classList.toggle("com-progresso", audio.progresso !== undefined);
        barra.style.setProperty("--progresso", ((audio.progresso ?? 0) * 100).toFixed(1) + "%");
    };
    botao.addEventListener("click", () => {
        if (audio.tocando || tocandoAqui.has(audio.id)) {
            tocandoAqui.delete(audio.id);
            audio.tocando = false;
        } else {
            tocandoAqui.clear(); // o WhatsApp toca um por vez
            tocandoAqui.set(audio.id, { espera: Date.now() + ESPERA_PARA_COMECAR, confirmado: false });
        }
        marcar();
        window.tela.tocarAudio(aberta.conta, audio.id);
    });
    marcar();
    caixa.append(botao, barra, tempo);
    return caixa;
}
let filtro = "";
/** Mensagens enviadas daqui que ainda não apareceram na conversa: id -> { conta, nome, texto, falhou } */
const pendentes = new Map();
/** O que ficou digitado em cada conversa. */
const rascunhos = new Map();

const normalizar = (valor) => (valor ?? "").replace(/\s+/g, " ").trim().toLocaleLowerCase();
const chave = (conta, nome) => `${conta}|${normalizar(nome)}`;
const mesma = (a, b) => a && b && a.conta === b.conta && normalizar(a.nome) === normalizar(b.nome);

function criar(tag, classe, conteudo) {
    const el = document.createElement(tag);
    if (classe) el.className = classe;
    if (conteudo !== undefined) el.textContent = conteudo;
    return el;
}

function horaCurta(quando) {
    if (!quando) return "";
    const data = new Date(quando);
    const hoje = new Date();
    const ontem = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() - 1);
    if (data.toDateString() === hoje.toDateString()) return data.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
    if (data.toDateString() === ontem.toDateString()) return "Ontem";
    return data.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
}

function iniciais(nome) {
    const partes = (nome ?? "").replace(/[^\p{L}\p{N}\s]/gu, "").trim().split(/\s+/).filter(Boolean);
    return ((partes[0]?.[0] ?? "?") + (partes.length > 1 ? partes.at(-1)[0] : "")).toUpperCase();
}

function foto({ nome, foto: imagem, cor, sigla }) {
    const el = criar("div", "foto");
    el.style.setProperty("--cor", cor);
    if (imagem) {
        const img = document.createElement("img");
        img.src = imagem;
        img.alt = "";
        el.append(img);
    } else {
        el.textContent = iniciais(nome);
    }
    const servico = criar("span", "servico", sigla);
    el.append(servico);
    return el;
}

const etiqueta = ({ etiqueta: e }) => criar("span", `etiqueta ${e.tipo}`, e.texto);

/** Estrela: marca a conversa como importante, para ela ficar sempre no topo da lista. */
function estrela(conta, nome, importante) {
    const botao = criar("button", importante ? "estrela ligada" : "estrela", importante ? "★" : "☆");
    botao.title = importante ? "Importante: fica sempre no topo. Clique para desmarcar" : "Marcar como importante (fica sempre no topo)";
    botao.setAttribute("aria-label", botao.title);
    botao.setAttribute("aria-pressed", String(importante));
    botao.addEventListener("click", (evento) => {
        evento.stopPropagation();
        window.tela.alternarImportante(conta, nome);
    });
    return botao;
}

/** Ignorar: a conversa (um grupo de avisos, por exemplo) sai da lista e não conta como nova. */
function ignorar(conta, nome, ignorada) {
    const botao = criar("button", ignorada ? "ignorar ligado" : "ignorar", "🔕");
    botao.title = ignorada
        ? "Ignorada: não aparece na lista nem conta como nova. Clique para voltar a mostrar"
        : "Ignorar esta conversa (sai da lista e não conta como nova; volta pelo filtro Ignoradas)";
    botao.setAttribute("aria-label", botao.title);
    botao.setAttribute("aria-pressed", String(ignorada));
    botao.addEventListener("click", (evento) => {
        evento.stopPropagation();
        window.tela.alternarIgnorada(conta, nome);
    });
    return botao;
}

// ---------- lista ----------

function passaNoFiltro(item) {
    // As ignoradas só aparecem no filtro delas.
    if (filtro === "ignoradas") {
        if (!item.ignorada) return false;
    } else if (item.ignorada) return false;
    if (filtro === "naoLidas" && !item.naoLidas) return false;
    if (filtro && filtro !== "naoLidas" && filtro !== "ignoradas" && item.etiqueta.tipo !== filtro) return false;
    const procurado = normalizar(busca.value);
    return !procurado || normalizar(item.nome).includes(procurado) || normalizar(item.previa).includes(procurado);
}

function desenharLista() {
    const visiveis = itens.filter(passaNoFiltro);
    listaVazia.hidden = visiveis.length > 0;
    lista.replaceChildren(
        ...visiveis.map((item) => {
            const li = criar("li", "item");
            li.tabIndex = 0;
            li.dataset.conta = item.conta;
            li.dataset.nome = item.nome;
            if (item.naoLidas) li.classList.add("nao-lida");
            if (item.silenciada) li.classList.add("silenciada");
            if (item.importante) li.classList.add("importante");
            if (mesma(item, aberta)) li.classList.add("aberta");
            const meio = criar("div", "meio");
            const linha1 = criar("div", "linha1");
            linha1.append(
                criar("span", "nome", item.nome),
                ignorar(item.conta, item.nome, Boolean(item.ignorada)),
                estrela(item.conta, item.nome, Boolean(item.importante)),
                criar("span", "hora", horaCurta(item.quando)),
            );
            const linha2 = criar("div", "linha2");
            linha2.append(criar("span", "previa", item.previa || " "), etiqueta(item));
            if (item.naoLidas) linha2.append(criar("span", "contador", item.naoLidas > 99 ? "99+" : String(item.naoLidas)));
            meio.append(linha1, linha2);
            li.append(foto(item), meio);
            li.title = `${item.nome} · ${item.etiqueta.texto}${item.etiqueta.texto === item.nomeConta ? "" : ` (${item.nomeConta})`}`;
            return li;
        }),
    );
}

function fecharConversa() {
    tirarAnexo();
    escolhidas.clear();
    guardarRascunho();
    aberta = null;
    conversa = null;
    window.tela.fechar();
    desenharLista();
    desenharConversa();
}

function abrirItem(li) {
    if (!li) return;
    if (abrirNoMensageiro) {
        const { conta, nome } = li.dataset;
        if (aberta) fecharConversa();
        window.tela.abrir(conta, nome);
        return;
    }
    guardarRascunho();
    aberta = { conta: li.dataset.conta, nome: li.dataset.nome };
    conversa = null;
    tirarAnexo();
    escolhidas.clear();
    fecharMencoes();
    window.tela.abrir(aberta.conta, aberta.nome);
    texto.value = rascunhos.get(chave(aberta.conta, aberta.nome)) ?? "";
    desenharLista();
    desenharConversa({ rolar: true });
    ajustarAltura();
    texto.focus();
}

lista.addEventListener("click", (evento) => abrirItem(evento.target.closest(".item")));

// Aberta de fora (pelo programa): o programa já pediu a conversa, aqui só passa a mostrá-la.
window.tela.aoAbrirDeFora(({ conta, nome }) => {
    guardarRascunho();
    aberta = { conta, nome };
    conversa = null;
    tirarAnexo();
    escolhidas.clear();
    fecharMencoes();
    texto.value = rascunhos.get(chave(conta, nome)) ?? "";
    desenharLista();
    desenharConversa({ rolar: true });
    ajustarAltura();
    texto.focus();
});
lista.addEventListener("keydown", (evento) => {
    const atual = evento.target.closest(".item");
    if (!atual) return;
    if (evento.key === "Enter") abrirItem(atual);
    if (evento.key === "ArrowDown") (atual.nextElementSibling ?? atual).focus();
    if (evento.key === "ArrowUp") (atual.previousElementSibling ?? atual).focus();
});
busca.addEventListener("input", desenharLista);

// ---------- largura da lista ----------
// A divisória entre a lista e a conversa: arrastar alarga ou estreita a lista; duplo clique volta ao normal. A
// largura fica guardada para a próxima vez.
const lado = document.getElementById("lado");
const divisoria = document.getElementById("divisoria");
const LARGURA_NORMAL = 380;
const LARGURA_MINIMA = 300;
const MINIMO_DA_CONVERSA = 360;
const larguraValida = (largura) => Math.round(Math.max(LARGURA_MINIMA, Math.min(largura, innerWidth - MINIMO_DA_CONVERSA)));
function porLargura(largura, guardar = true) {
    lado.style.width = larguraValida(largura) + "px";
    divisoria.setAttribute("aria-valuenow", String(larguraValida(largura)));
    if (guardar) localStorage.setItem("larguraDaLista", String(larguraValida(largura)));
}
porLargura(Number(localStorage.getItem("larguraDaLista")) || LARGURA_NORMAL, false);
divisoria.addEventListener("pointerdown", (evento) => {
    if (evento.button !== 0) return;
    evento.preventDefault();
    divisoria.setPointerCapture(evento.pointerId);
    document.body.classList.add("arrastando");
    const inicio = { x: evento.clientX, largura: lado.getBoundingClientRect().width };
    const mover = (e) => porLargura(inicio.largura + e.clientX - inicio.x, false);
    const soltar = (e) => {
        divisoria.removeEventListener("pointermove", mover);
        document.body.classList.remove("arrastando");
        porLargura(inicio.largura + e.clientX - inicio.x);
    };
    divisoria.addEventListener("pointermove", mover);
    divisoria.addEventListener("pointerup", soltar, { once: true });
    divisoria.addEventListener("pointercancel", soltar, { once: true });
});
divisoria.addEventListener("dblclick", () => porLargura(LARGURA_NORMAL));
divisoria.addEventListener("keydown", (evento) => {
    const passo = evento.shiftKey ? 80 : 20;
    if (evento.key === "ArrowRight") porLargura(lado.getBoundingClientRect().width + passo);
    else if (evento.key === "ArrowLeft") porLargura(lado.getBoundingClientRect().width - passo);
    else if (evento.key === "Home") porLargura(LARGURA_NORMAL);
    else return;
    evento.preventDefault();
});
// A janela encolheu: a lista não pode tomar o lugar da conversa.
addEventListener("resize", () => porLargura(Number(localStorage.getItem("larguraDaLista")) || LARGURA_NORMAL, false));
// A janela voltou sozinha para cá (tempo das Configurações): pesquisa vazia e filtro "Tudo", com todas as conversas.
window.tela.aoVoltarAoComeco(() => {
    busca.value = "";
    filtro = "";
    for (const b of filtros.children) b.classList.toggle("ligado", b.dataset.filtro === "");
    lista.scrollTop = 0;
    desenharLista();
});
filtros.addEventListener("click", (evento) => {
    const botao = evento.target.closest("button[data-filtro]");
    if (!botao) return;
    filtro = botao.dataset.filtro;
    for (const b of filtros.children) b.classList.toggle("ligado", b === botao);
    desenharLista();
});

window.tela.aoMudarLista((dados) => {
    itens = dados.itens ?? [];
    abrirNoMensageiro = Boolean(dados.abrirNoMensageiro);
    desenharLista();
    // A estrela do cabeçalho acompanha a da lista.
    if (aberta && !secao.hidden) desenharCabeca(conversa && mesma(conversa, aberta) ? conversa : cabecalhoProvisorio());
});

// ---------- conversa ----------

function desenharCabeca(dados) {
    const meio = criar("div", "meio");
    const sub = criar("div", "sub");
    sub.append(etiqueta(dados));
    if (dados.etiqueta.texto !== dados.nomeConta) sub.append(criar("span", "", dados.nomeConta));
    meio.append(criar("div", "nome", dados.nome), sub);
    const abrirAba = criar("button", "abrir-aba", "Abrir no app");
    abrirAba.title = "Abre a aba do serviço nesta conversa, para ver fotos, áudios e o resto";
    abrirAba.addEventListener("click", () => window.tela.abrirNaAba(dados.conta));
    const importante = Boolean(itens.find((i) => mesma(i, dados))?.importante);
    const estaIgnorada = Boolean(itens.find((i) => mesma(i, dados))?.ignorada);
    cabeca.replaceChildren(foto(dados), meio, ignorar(dados.conta, dados.nome, estaIgnorada), estrela(dados.conta, dados.nome, importante), abrirAba);
}

/** Texto com os endereços (http, https e www.) virando links. */
function comLinks(texto) {
    const pedaco = document.createDocumentFragment();
    const LINK = /\b(?:https?:\/\/|www\.)[^\s<>"]+/gi;
    let inicio = 0;
    for (const achado of texto.matchAll(LINK)) {
        // Pontuação no fim fica fora do link, como no WhatsApp.
        const endereco = achado[0].replace(/[).,;:!?'"]+$/, "");
        pedaco.append(texto.slice(inicio, achado.index));
        const link = criar("a", "", endereco);
        link.href = endereco.startsWith("www.") ? `https://${endereco}` : endereco;
        link.title = link.href;
        pedaco.append(link);
        inicio = achado.index + endereco.length;
    }
    pedaco.append(texto.slice(inicio));
    return pedaco;
}

// ---------- reagir com emoji (como no WhatsApp: passar o mouse, 😊, escolher) ----------
const REACOES = ["👍", "❤️", "😂", "😮", "😢", "🙏"];
// O "+": mais emojis, por grupo, como no seletor do WhatsApp.
const separar = (texto) => [...new Intl.Segmenter("pt", { granularity: "grapheme" }).segment(texto)].map((s) => s.segment).filter((s) => s.trim());
const GRUPOS = [
    ["Rostos", separar("😀😃😄😁😆😅🤣😂🙂😉😊😇🥰😍🤩😘😋😛😜🤪🤗🤭🤫🤔🤐🙄😏😬😌😔😴😷🤒🤢🥵🥶😵🤯🥳😎🤓🧐😕😟😯😲😳🥺😦😨😰😥😭😱😖😣😞😓😩😫🥱😤😡😠🤬😈💀💩🤡👻🤖🙈🙉🙊")],
    ["Mãos", separar("👋🤚✋🖖👌🤌🤏✌️🤞🤟🤘🤙👈👉👆👇☝️👎✊👊🤛🤜👏🙌👐🤲🤝💪🫡🫶")],
    ["Corações", separar("🧡💛💚💙💜🖤🤍🤎💔❣️💕💞💓💗💖💘💝")],
    ["Objetos e símbolos", separar("🔥✨⭐🌟💯✅❌⚠️❓❗🎉🎊🎂🎁🏆🥇⚽☕🍺🍻🍕🍔🚀💡📌📎📅⏰💰💸📈📉🛠️💻📱👀🎯🙋🤷🤦")],
];
let bandeja = null;

function fecharBandeja() {
    bandeja?.remove();
    bandeja = null;
}

function abrirBandeja(botao, ref) {
    fecharBandeja();
    bandeja = criar("div", "bandeja-reacoes");
    bandeja.setAttribute("role", "menu");
    for (const emoji of REACOES) {
        const opcao = criar("button", "opcao-reacao", emoji);
        opcao.type = "button";
        opcao.title = "Reagir com " + emoji;
        opcao.addEventListener("click", (evento) => {
            evento.stopPropagation();
            fecharBandeja();
            avisar("Reagindo com " + emoji + "…");
            window.tela.reagir(aberta.conta, ref, emoji);
        });
        bandeja.append(opcao);
    }
    const mais = criar("button", "opcao-reacao mais-reacoes", "+");
    mais.type = "button";
    mais.title = "Mais emojis";
    mais.addEventListener("click", (evento) => {
        evento.stopPropagation();
        abrirGrade(bandeja, ref);
    });
    bandeja.append(mais);
    document.body.append(bandeja);
    const r = botao.getBoundingClientRect();
    const largura = bandeja.offsetWidth;
    bandeja.style.left = Math.max(8, Math.min(innerWidth - largura - 8, r.left + r.width / 2 - largura / 2)) + "px";
    bandeja.style.top = Math.max(8, r.top - bandeja.offsetHeight - 6) + "px";
}

/** Troca a bandeja pela grade com todos os grupos de emojis. */
function abrirGrade(caixa, ref) {
    caixa.replaceChildren();
    caixa.classList.add("grade-reacoes");
    for (const [titulo, emojis] of GRUPOS) {
        caixa.append(criar("div", "titulo-grupo", titulo));
        const grupo = criar("div", "grupo-reacoes");
        for (const emoji of emojis) {
            const opcao = criar("button", "opcao-reacao", emoji);
            opcao.type = "button";
            opcao.title = "Reagir com " + emoji;
            opcao.addEventListener("click", (evento) => {
                evento.stopPropagation();
                fecharBandeja();
                avisar("Reagindo com " + emoji + "…");
                window.tela.reagir(aberta.conta, ref, emoji);
            });
            grupo.append(opcao);
        }
        caixa.append(grupo);
    }
    // Cabe na janela: sobe se passar do rodapé.
    const r = caixa.getBoundingClientRect();
    if (r.bottom > innerHeight - 8) caixa.style.top = Math.max(8, innerHeight - r.height - 8) + "px";
    if (r.right > innerWidth - 8) caixa.style.left = Math.max(8, innerWidth - r.width - 8) + "px";
}

document.addEventListener("click", (evento) => {
    if (bandeja && !bandeja.contains(evento.target)) fecharBandeja();
});
document.addEventListener("keydown", (evento) => {
    if (evento.key === "Escape") fecharBandeja();
});

/** Aviso curto no rodapé da conversa (resultado da reação). */
let avisoAtual = null;
function avisar(texto, erro = false) {
    avisoAtual?.remove();
    avisoAtual = criar("div", erro ? "aviso-rapido erro" : "aviso-rapido", texto);
    document.body.append(avisoAtual);
    const este = avisoAtual;
    setTimeout(() => este.remove(), erro ? 6000 : 2500);
}
window.tela.aoReagir(({ ok, erro }) => avisar(ok ? "Reação enviada." : erro || "Não consegui reagir.", !ok));

const TIQUES = {
    enviando: ["🕓", "Enviando"],
    enviada: ["✓", "Enviada"],
    entregue: ["✓✓", "Entregue"],
    lida: ["✓✓", "Lida"],
};

function bolhaDe(mensagem, anterior, emGrupo) {
    if (mensagem.separador) return criar("div", "separador", mensagem.separador);
    // Sem autor nem lado (Google Chat): cada linha da conversa, como veio da página.
    if (mensagem.minha === undefined) {
        const linha = criar("div", "bolha linha");
        linha.append(comLinks(mensagem.texto));
        return linha;
    }
    const bolha = criar("div", mensagem.minha ? "bolha minha" : "bolha");
    const seguida = anterior && !anterior.separador && anterior.minha === mensagem.minha && anterior.autor === mensagem.autor;
    if (seguida) bolha.classList.add("seguida");
    // Autor só em grupo: o WhatsApp traz o autor de toda mensagem, e numa conversa a dois ele é sempre o contato.
    if (!mensagem.minha && mensagem.autor && !seguida && emGrupo) {
        const autor = criar("div", "autor", mensagem.autor);
        // Quem não está nos contatos: o nome que a pessoa usa ("~ Vini") e o número, como no WhatsApp.
        if (mensagem.numero) autor.append(criar("span", "numero", mensagem.numero));
        autor.dataset.nome = mensagem.autor;
        autor.dataset.numero = mensagem.numero || mensagem.idAutor || "";
        autor.title = "Opções de " + mensagem.autor;
        bolha.append(autor);
    }
    if (mensagem.citada) bolha.append(criar("div", "citada", mensagem.citada));
    if (mensagem.foto) {
        const imagem = criar("img", "foto-mensagem");
        imagem.src = mensagem.foto;
        imagem.alt = "Foto";
        imagem.title = "Clique para ver no WhatsApp";
        imagem.addEventListener("click", () => window.tela.abrirNaAba(aberta.conta));
        bolha.append(imagem);
        bolha.classList.add("com-foto");
    }
    if (mensagem.audio) bolha.append(desenharAudio(mensagem.audio));
    // Foto sem legenda e áudio: o aviso ("📷 Foto", "🎤 Mensagem de voz") sobra quando a própria mídia aparece.
    else if (!(mensagem.foto && mensagem.texto === "📷 Foto")) bolha.append(comLinks(mensagem.texto));
    const hora = /(\d{1,2}:\d{2})/.exec(mensagem.quando ?? "")?.[1];
    if (hora || mensagem.estado) {
        const rodape = criar("span", "rodape-bolha", hora ?? "");
        // Os tiques do WhatsApp na minha mensagem: ✓ enviada, ✓✓ entregue, ✓✓ azul lida, 🕓 enviando.
        if (mensagem.minha && TIQUES[mensagem.estado]) {
            const [simbolo, titulo] = TIQUES[mensagem.estado];
            const tique = criar("span", `tique ${mensagem.estado}`, simbolo);
            tique.title = titulo;
            rodape.append(tique);
        }
        bolha.append(rodape);
    }
    if (mensagem.reacoes) {
        bolha.classList.add("com-reacoes");
        bolha.append(criar("span", "reacoes", mensagem.reacoes));
    }
    // Reagir: o botão aparece com o mouse em cima do balão (só no WhatsApp, que marca cada mensagem).
    if (mensagem.ref) {
        const botao = criar("button", "botao-reagir", "😊");
        botao.type = "button";
        botao.title = "Reagir";
        botao.addEventListener("click", (evento) => {
            evento.stopPropagation();
            abrirBandeja(botao, mensagem.ref);
        });
        bolha.append(botao);
    }
    return bolha;
}

/** Cabeçalho enquanto a conversa não chegou: o que a lista sabe dela. */
function cabecalhoProvisorio() {
    const item = itens.find((i) => mesma(i, aberta));
    return { ...item, ...aberta, etiqueta: item?.etiqueta ?? { texto: "", tipo: "sem-uso" }, nomeConta: item?.nomeConta ?? "" };
}

function desenharConversa({ rolar = false } = {}) {
    if (!aberta) {
        secao.hidden = true;
        nada.hidden = false;
        return;
    }
    nada.hidden = true;
    secao.hidden = false;
    const noFim = caixaMensagens.scrollHeight - caixaMensagens.scrollTop - caixaMensagens.clientHeight < 80;
    const dados = conversa && mesma(conversa, aberta) ? conversa : null;
    desenharCabeca(dados ?? cabecalhoProvisorio());
    const filhos = [];
    if (!dados || dados.carregando) {
        filhos.push(criar("p", "aviso", "Abrindo a conversa…"));
    } else if (dados.erro) {
        filhos.push(criar("p", "aviso erro", dados.erro));
    } else {
        const autores = new Set(dados.mensagens.filter((m) => !m.minha && m.autor).map((m) => normalizar(m.autor)));
        dados.mensagens.forEach((m, i) => filhos.push(bolhaDe(m, dados.mensagens[i - 1], autores.size > 1)));
        if (!dados.mensagens.length) filhos.push(criar("p", "aviso", "Nenhuma mensagem à vista nesta conversa."));
    }
    for (const [id, p] of pendentes) {
        if (!mesma(p, aberta)) continue;
        const bolha = criar("div", `bolha minha pendente${p.falhou ? " falhou" : ""}`, p.texto);
        bolha.append(criar("span", "rodape-bolha estado", p.falhou ? `não enviada: ${p.falhou} (clique para tirar)` : "enviando…"));
        if (p.falhou) {
            bolha.title = "Clique para tirar";
            bolha.addEventListener("click", () => {
                pendentes.delete(id);
                desenharConversa();
            });
        }
        filhos.push(bolha);
    }
    caixaMensagens.replaceChildren(...filhos);
    botaoEnviar.disabled = Boolean(dados?.erro);
    if (rolar || noFim) caixaMensagens.scrollTop = caixaMensagens.scrollHeight;
}

// ---------- menu da pessoa (clique no nome de quem escreveu) ----------

const menuPessoa = document.getElementById("menu-pessoa");

function fecharMenuPessoa() {
    menuPessoa.hidden = true;
}

function abrirMenuPessoa(autor, x, y) {
    const nome = autor.dataset.nome;
    const numero = autor.dataset.numero;
    const opcao = (rotulo, acao) => {
        const botao = criar("button", "", rotulo);
        botao.setAttribute("role", "menuitem");
        botao.addEventListener("click", () => {
            fecharMenuPessoa();
            acao();
        });
        return botao;
    };
    const opcoes = [
        opcao(`Conversar com ${nome}`, () => {
            if (!aberta) return;
            const conta = aberta.conta;
            guardarRascunho();
            aberta = { conta, nome };
            conversa = null;
            tirarAnexo();
            escolhidas.clear();
            texto.value = "";
            desenharLista();
            desenharConversa({ rolar: true });
            window.tela.conversarCom(conta, { nome, numero });
        }),
        opcao(`Mencionar ${nome}`, () => {
            const fim = texto.value && !/\s$/.test(texto.value) ? " " : "";
            texto.value += `${fim}@${nome} `;
            escolhidas.add(nome);
            ajustarAltura();
            texto.focus();
        }),
    ];
    if (numero) {
        const legivel = /^\d+$/.test(numero) ? `+${numero}` : numero;
        opcoes.push(opcao(`Copiar número (${legivel})`, () => void navigator.clipboard.writeText(legivel)));
    }
    menuPessoa.replaceChildren(...opcoes);
    menuPessoa.hidden = false;
    const { width, height } = menuPessoa.getBoundingClientRect();
    menuPessoa.style.left = `${Math.min(x, innerWidth - width - 8)}px`;
    menuPessoa.style.top = `${Math.min(y, innerHeight - height - 8)}px`;
    menuPessoa.querySelector("button")?.focus();
}

document.addEventListener("mousedown", (evento) => {
    if (!menuPessoa.hidden && !menuPessoa.contains(evento.target)) fecharMenuPessoa();
});
document.addEventListener(
    "keydown",
    (evento) => {
        if (evento.key === "Escape" && !menuPessoa.hidden) {
            fecharMenuPessoa();
            evento.stopImmediatePropagation();
        }
    },
    true,
);

// Link clicado: abre no navegador padrão do Windows, nunca dentro do programa.
caixaMensagens.addEventListener("click", (evento) => {
    const autor = evento.target.closest(".autor[data-nome]");
    if (autor) {
        abrirMenuPessoa(autor, evento.clientX, evento.clientY);
        return;
    }
    const link = evento.target.closest("a[href]");
    if (!link) return;
    evento.preventDefault();
    window.tela.abrirLink(link.href);
});

window.tela.aoMudarConversa((dados) => {
    if (!mesma(dados, aberta)) return;
    const primeira = !conversa || conversa.carregando;
    conversa = dados;
    desenharConversa({ rolar: primeira });
});

window.tela.aoEnviar(({ id, ok, erro }) => {
    const pendente = pendentes.get(id);
    if (!pendente) return;
    if (ok) pendentes.delete(id);
    else pendente.falhou = erro || "erro";
    desenharConversa();
});

// ---------- digitar e enviar ----------

function guardarRascunho() {
    if (aberta) rascunhos.set(chave(aberta.conta, aberta.nome), texto.value);
}

function ajustarAltura() {
    texto.style.height = "auto";
    // Escondida, a caixa não tem altura: fica com a do estilo.
    if (texto.scrollHeight) texto.style.height = `${Math.min(texto.scrollHeight, 140)}px`;
}

function enviar() {
    const mensagem = texto.value.trim();
    if (!aberta || (!mensagem && !anexo) || botaoEnviar.disabled) return;
    const id = crypto.randomUUID();
    const mencoes = [...escolhidas].filter((nome) => mensagem.includes(`@${nome}`));
    const mostrada = anexo ? (mensagem ? `📷 ${mensagem}` : "📷 Foto") : mensagem;
    pendentes.set(id, { ...aberta, texto: mostrada });
    window.tela.enviar({ id, conta: aberta.conta, nome: aberta.nome, texto: mensagem, mencoes, imagem: anexo ?? undefined });
    texto.value = "";
    escolhidas.clear();
    tirarAnexo();
    fecharMencoes();
    rascunhos.delete(chave(aberta.conta, aberta.nome));
    ajustarAltura();
    desenharConversa({ rolar: true });
}

// ---------- imagem colada ----------

const MAXIMO_IMAGEM = 8 * 1024 * 1024;
let anexo = null; // data URL da imagem colada

function tirarAnexo() {
    anexo = null;
    anexoImagem.removeAttribute("src");
    anexoCaixa.hidden = true;
}

texto.addEventListener("paste", (evento) => {
    const arquivo = [...(evento.clipboardData?.items ?? [])].find((i) => i.kind === "file" && i.type.startsWith("image/"))?.getAsFile();
    if (!arquivo || !aberta) return;
    evento.preventDefault();
    if (arquivo.size > MAXIMO_IMAGEM) {
        alert("A imagem passa de 8 MB. Envie pelo app do serviço (botão Abrir no app).");
        return;
    }
    const leitor = new FileReader();
    leitor.onload = () => {
        anexo = String(leitor.result);
        anexoImagem.src = anexo;
        anexoCaixa.hidden = false;
        texto.focus();
    };
    leitor.readAsDataURL(arquivo);
});
document.getElementById("anexo-tirar").addEventListener("click", () => {
    tirarAnexo();
    texto.focus();
});

// ---------- menções com @ ----------

const escolhidas = new Set(); // nomes mencionados no texto que está sendo escrito
let sugestoes = [];
let marcada = 0;

/** Pessoas da conversa aberta: os participantes do cabeçalho do grupo e quem escreveu nela. */
function pessoasDaConversa() {
    if (!conversa || !mesma(conversa, aberta)) return [];
    const nomes = new Map();
    for (const nome of conversa.participantes ?? []) nomes.set(normalizar(nome), nome);
    for (const m of conversa.mensagens ?? []) if (!m.minha && m.autor) nomes.set(normalizar(m.autor), m.autor);
    // Numa conversa a dois não há o que mencionar.
    return nomes.size > 1 ? [...nomes.values()].sort((a, b) => a.localeCompare(b, "pt-BR")) : [];
}

/** O "@algo" logo antes do cursor, se houver. */
function arrobaAntesDoCursor() {
    const antes = texto.value.slice(0, texto.selectionStart);
    const achado = /(^|\s)@([^\s@]*)$/.exec(antes);
    return achado ? { inicio: antes.length - achado[2].length - 1, busca: achado[2] } : null;
}

function fecharMencoes() {
    sugestoes = [];
    listaMencoes.hidden = true;
}

function desenharMencoes() {
    listaMencoes.replaceChildren(
        ...sugestoes.map((nome, i) => {
            const li = criar("li", i === marcada ? "ligada" : "");
            li.setAttribute("role", "option");
            li.setAttribute("aria-selected", String(i === marcada));
            li.append(foto({ nome }), criar("span", "", nome));
            li.addEventListener("mousedown", (evento) => {
                evento.preventDefault();
                escolherMencao(nome);
            });
            return li;
        }),
    );
    listaMencoes.hidden = sugestoes.length === 0;
    listaMencoes.children[marcada]?.scrollIntoView({ block: "nearest" });
}

function atualizarMencoes() {
    const arroba = arrobaAntesDoCursor();
    const pessoas = arroba ? pessoasDaConversa() : [];
    const busca = normalizar(arroba?.busca);
    sugestoes = pessoas.filter((nome) => normalizar(nome).split(" ").some((p) => p.startsWith(busca)) || normalizar(nome).includes(busca)).slice(0, 30);
    marcada = 0;
    desenharMencoes();
}

function escolherMencao(nome) {
    const arroba = arrobaAntesDoCursor();
    if (!arroba) return fecharMencoes();
    const depois = texto.value.slice(texto.selectionStart);
    const novo = `${texto.value.slice(0, arroba.inicio)}@${nome} `;
    texto.value = novo + depois;
    texto.selectionStart = texto.selectionEnd = novo.length;
    escolhidas.add(nome);
    fecharMencoes();
    ajustarAltura();
    texto.focus();
}

texto.addEventListener("input", atualizarMencoes);
texto.addEventListener("click", atualizarMencoes);
texto.addEventListener("blur", () => setTimeout(fecharMencoes, 150));
texto.addEventListener("keydown", (evento) => {
    if (listaMencoes.hidden || !sugestoes.length) return;
    if (evento.key === "ArrowDown" || evento.key === "ArrowUp") {
        marcada = (marcada + (evento.key === "ArrowDown" ? 1 : -1) + sugestoes.length) % sugestoes.length;
        desenharMencoes();
    } else if (evento.key === "Enter" || evento.key === "Tab") {
        escolherMencao(sugestoes[marcada]);
    } else if (evento.key === "Escape") {
        fecharMencoes();
    } else {
        return;
    }
    // A lista de menções fica com a tecla: Enter não envia e Esc não fecha a conversa.
    evento.preventDefault();
    evento.stopImmediatePropagation();
});

texto.addEventListener("input", ajustarAltura);
botaoEnviar.addEventListener("click", enviar);

texto.addEventListener("keydown", (evento) => {
    if (evento.key === "Enter" && !evento.shiftKey && !evento.isComposing) {
        evento.preventDefault();
        enviar();
    }
});

document.addEventListener("keydown", (evento) => {
    if (evento.key === "Escape" && aberta) fecharConversa();
});

desenharConversa();
