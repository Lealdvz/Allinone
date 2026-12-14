// Acha, na página do serviço, a conversa de um contato pelo nome, na lista de conversas à esquerda (WhatsApp,
// Telegram, Messenger, Instagram, Google Chat). Se o nome não está à vista, rola a lista procurando, como a
// pessoa faria: a lista só desenha as conversas perto da parte visível. Devolve o centro do nome, em pixels da
// página, para o programa clicar; null se a página ainda não tem tamanho; false se procurou e não achou.
// O texto roda dentro da página: não pode usar nada deste módulo.
const ACHAR_CONVERSA = `(async (nome) => {
    // O mesmo emoji vem às vezes com o seletor de variação (U+FE0F) e às vezes sem, conforme a fonte (aviso ou
    // lista); marcas invisíveis de direção também variam. Comparar sem eles.
    const normalizar = (texto) =>
        (texto ?? "").normalize("NFC").replace(/[\\u200b-\\u200f\\u202a-\\u202e\\u2060-\\u2064\\ufe0e\\ufe0f]/g, "")
            .replace(/\\s+/g, " ").trim().toLocaleLowerCase();
    // Sem emoji nem pontuação: segunda chance, quando o serviço desenha o emoji de outro jeito.
    const base = (texto) => normalizar(texto).replace(/[^\\p{L}\\p{N}]+/gu, " ").trim();
    const alvo = normalizar(nome);
    const alvoBase = base(nome);
    if (!alvo) return false;
    if (!innerWidth || !innerHeight) return null;
    const esperar = (ms) => new Promise((resolver) => setTimeout(resolver, ms));
    // A lista de conversas: a área rolável mais à esquerda (à direita dela fica a conversa aberta, que também
    // rola). Sem lista rolável (poucas conversas), vale a metade esquerda da página.
    let lista = null;
    for (const el of document.querySelectorAll("div, ul, nav, section")) {
        if (el.scrollHeight <= el.clientHeight + 40 || el.clientHeight < 150) continue;
        if (!/(auto|scroll)/.test(getComputedStyle(el).overflowY)) continue;
        const r = el.getBoundingClientRect();
        if (r.left > innerWidth * 0.5 || r.width > innerWidth * 0.75) continue;
        const coluna = Math.round(r.left / 40), daLista = lista && Math.round(lista.getBoundingClientRect().left / 40);
        if (!lista || coluna < daLista || (coluna === daLista && el.clientHeight > lista.clientHeight)) lista = el;
    }
    const achar = () => {
        const achados = [];
        for (const el of (lista ?? document).querySelectorAll("span, div, a, h2, h3, p")) {
            if (el.children.length > 3) continue;
            // O título guarda o nome inteiro, inclusive com emoji, que no texto vira imagem.
            const titulo = el.getAttribute("title");
            const igual = normalizar(titulo) === alvo || normalizar(el.textContent) === alvo;
            if (!igual && !(alvoBase && (base(titulo) === alvoBase || base(el.textContent) === alvoBase))) continue;
            const r = el.getBoundingClientRect();
            if (r.width && r.height && r.left <= innerWidth * 0.5) achados.push({ el, r });
        }
        // Na coluna mais à esquerda, vale o mais alto: a conversa mais recente.
        achados.sort((a, b) => Math.round(a.r.left / 40) - Math.round(b.r.left / 40) || a.r.top - b.r.top);
        return achados[0];
    };
    const ponto = async (achado) => {
        let r = achado.r;
        if (r.top < 0 || r.bottom > innerHeight) {
            achado.el.scrollIntoView({ block: "center" });
            await esperar(300);
            // Ao rolar, a lista redesenha as linhas: o elemento achado pode já ter saído da página (medido, dá 0×0,
            // e o clique caía no alto da lista). Procura de novo.
            const novo = achar();
            if (!novo || novo.r.top < 0 || novo.r.bottom > innerHeight) return false;
            r = novo.r;
        }
        return { x: Math.round(r.left + Math.min(r.width, 120) / 2), y: Math.round(r.top + r.height / 2) };
    };
    let achado = achar();
    if (achado) return ponto(achado);
    if (!lista) return false;
    const inicio = lista.scrollTop;
    lista.scrollTop = 0;
    for (let passo = 0; passo < 60; passo++) {
        await esperar(250); // a lista desenha as conversas da parte nova
        achado = achar();
        if (achado) return ponto(achado);
        const antes = lista.scrollTop;
        lista.scrollTop += lista.clientHeight * 0.8;
        if (lista.scrollTop === antes) {
            await esperar(600); // no fim: a lista pode estar trazendo mais conversas
            if (lista.scrollTop + lista.clientHeight >= lista.scrollHeight - 2) break;
        }
    }
    lista.scrollTop = inicio;
    return false;
})`;

// Lê a lista de conversas da página: nome, prévia e quantas não lidas cada conversa mostra. Serve para trazer a
// Todas o que chegou com o programa fechado e para saber o que já foi lido (no celular ou na própria aba).
// Inclui os iframes da mesma origem: o Google Chat monta a lista dentro de um. Devolve null se a página ainda não
// tem tamanho; { conversas: [] } se não achou nenhuma linha de conversa.
const LER_CONVERSAS = `(() => {
    if (!innerWidth || !innerHeight) return null;
    const limpar = (texto) => (texto ?? "").replace(/\\s+/g, " ").trim();
    // Uma linha de conversa sempre mostra quando foi a última mensagem.
    const HORA = /^(\\d{1,2}:\\d{2}( ?[ap]\\.? ?m\\.?)?|ontem|anteontem|yesterday|hoje|today|agora|now|(segunda|terça|quarta|quinta|sexta)(-feira)?|sábado|domingo|(seg|ter|qua|qui|sex|sáb|dom)\\.?|(mon|tue|wed|thu|fri|sat|sun)\\w*|\\d{1,2}\\/\\d{1,2}(\\/\\d{2,4})?|\\d{1,2} de \\p{L}+|\\d+ ?(min|h|d|sem|m|w|a|y)\\.?)$/iu;
    const NAO_LIDAS = /(\\d+)\\s*(mensage(m|ns)\\s+não\\s+lidas?|não\\s+lidas?|unread)/i;
    const documentos = [{ doc: document, dx: 0 }];
    for (const quadro of document.querySelectorAll("iframe")) {
        try {
            if (quadro.contentDocument?.body) documentos.push({ doc: quadro.contentDocument, dx: quadro.getBoundingClientRect().left });
        } catch {
            // Iframe de outra origem: não dá para ler.
        }
    }
    const conversas = [];
    for (const { doc, dx } of documentos) {
        const metade = innerWidth * 0.5;
        // A lista: a área rolável mais à esquerda. Sem ela, a metade esquerda da página.
        let lista = null;
        for (const el of doc.querySelectorAll("div, ul, nav, section")) {
            if (el.scrollHeight <= el.clientHeight + 40 || el.clientHeight < 150) continue;
            if (!/(auto|scroll)/.test(getComputedStyle(el).overflowY)) continue;
            const r = el.getBoundingClientRect();
            if (r.left + dx > metade || r.width > innerWidth * 0.75) continue;
            if (!lista || r.left < lista.getBoundingClientRect().left - 20) lista = el;
        }
        const area = lista ? lista.getBoundingClientRect() : { left: 0, width: metade - dx };
        const linhas = [];
        for (const el of (lista ?? doc.body).querySelectorAll("*")) {
            const r = el.getBoundingClientRect();
            if (r.height < 40 || r.height > 120 || r.width < area.width * 0.7 || r.left + dx > metade) continue;
            if (linhas.some((linha) => linha.contains(el))) continue;
            linhas.push(el);
        }
        for (const linha of linhas) {
            // O WhatsApp abre cada linha com um texto escondido para leitor de tela ("5 mensagens não lidas"): ele
            // vem no innerText, mas não é o nome da conversa. Fica de fora, e o número dele vale como contador.
            const escondidos = new Set();
            for (const el of linha.querySelectorAll("*")) {
                const r = el.getBoundingClientRect();
                const texto = limpar(el.textContent);
                if ((r.width <= 1 || r.height <= 1) && texto) escondidos.add(texto);
            }
            let naoLidasNoTexto = 0;
            const textos = (linha.innerText ?? "").split("\\n").map(limpar).filter((t) => {
                if (!t || escondidos.has(t)) return false;
                const achado = NAO_LIDAS.exec(t);
                if (achado && achado[0].length >= t.length - 2) {
                    naoLidasNoTexto = Number(achado[1]);
                    return false;
                }
                return !/^(não lida|unread)$/i.test(t);
            });
            if (!textos.some((t) => HORA.test(t))) continue;
            const partes = textos.filter((t) => !HORA.test(t) && !/^\\d{1,4}\\+?$/.test(t));
            if (!partes.length) continue;
            // O nome: o atributo title guarda o nome inteiro, com emoji; no texto, o emoji vira imagem.
            const titulos = [...linha.querySelectorAll("[title]")].map((e) => limpar(e.getAttribute("title")));
            const nome = titulos.find((t) => t && t.startsWith(partes[0])) ?? partes[0];
            let naoLidas = naoLidasNoTexto;
            for (const el of linha.querySelectorAll("*")) {
                const rotulo = limpar(el.getAttribute("aria-label"));
                const achado = NAO_LIDAS.exec(rotulo);
                if (achado) { naoLidas = Number(achado[1]); break; }
                if (/^(não lida|unread)$/i.test(rotulo)) { naoLidas = 1; break; }
                // O contador: só número, pequeno e com fundo colorido (nele ou em quem o envolve de perto).
                if (el.children.length || !/^\\d{1,4}\\+?$/.test(limpar(el.textContent))) continue;
                const r = el.getBoundingClientRect();
                if (!r.width || r.width > 44 || r.height > 30) continue;
                let comFundo = false;
                for (let a = el, i = 0; a && a !== linha && i < 3; a = a.parentElement, i++) {
                    const fundo = getComputedStyle(a).backgroundColor;
                    if (a.getBoundingClientRect().width <= 60 && fundo && fundo !== "transparent" && !/rgba\\(.*, 0\\)$/.test(fundo)) comFundo = true;
                }
                if (comFundo) { naoLidas = parseInt(limpar(el.textContent), 10); break; }
            }
            const previa = partes.slice(1).find((t) => t !== nome) ?? "";
            // Silenciada: o ícone do sino cortado (data-icon \"muted\" no WhatsApp) ou o rótulo de acessibilidade.
            const silenciada = [...linha.querySelectorAll("[data-icon], [aria-label], [title]")].some(
                (el) =>
                    /mute|silenc/i.test(el.getAttribute("data-icon") ?? "") ||
                    /^((conversa|grupo|chat) )?(silenciad[ao]|muted)$/i.test(limpar(el.getAttribute("aria-label"))) ||
                    /^((conversa|grupo|chat) )?(silenciad[ao]|muted)$/i.test(limpar(el.getAttribute("title"))),
            );
            conversas.push({ nome, previa, naoLidas, silenciada });
            if (conversas.length >= 80) break;
        }
        if (conversas.length) break;
    }
    return { conversas };
})()`;

const pausa = (ms) => new Promise((resolver) => setTimeout(resolver, ms));

/**
 * A aba que estava escondida leva um instante para ganhar tamanho: enquanto `procurar` (que roda
 * ACHAR_CONVERSA na página) devolve null, tenta de novo. false é a resposta final: procurou e não achou.
 */
async function acharComEspera(procurar, tentativas = 10) {
    for (let i = 0; i < tentativas; i++) {
        const ponto = await procurar().catch(() => null);
        if (ponto) return ponto;
        if (ponto === false) return null;
        await pausa(200);
    }
    return null;
}

module.exports = { ACHAR_CONVERSA, LER_CONVERSAS, acharComEspera };
