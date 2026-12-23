// Acha, na página do serviço, a conversa de um contato pelo nome, na lista de conversas à esquerda (WhatsApp,
// Telegram, Messenger, Instagram, Google Chat). Se o nome não está à vista, rola a lista procurando, como a
// pessoa faria: a lista só desenha as conversas perto da parte visível. Devolve o centro do nome, em pixels da
// página, para o programa clicar; null se a página ainda não tem tamanho; false se procurou e não achou.
// O texto roda dentro da página: não pode usar nada deste módulo.
const ACHAR_CONVERSA = `(async (nome, rolar = true, naPesquisa = false) => {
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
    // Altura do título "Mensagens" da pesquisa: o que vem abaixo dele são mensagens, não conversas.
    const abaixoDeMensagens = (el) => {
        const cabeca = [...document.querySelectorAll("div, span, h2, h3")].find(
            (c) => !c.children.length && /^(mensagens|messages)$/i.test(c.textContent.trim()) && c.getBoundingClientRect().left < innerWidth * 0.5,
        );
        return Boolean(cabeca) && el.getBoundingClientRect().top > cabeca.getBoundingClientRect().top;
    };
    const achar = (raiz = lista ?? document) => {
        const achados = [];
        for (const el of raiz.querySelectorAll("span, div, a, h2, h3, p")) {
            // O título (com o nome inteiro no atributo title) pode ter muitos pedaços: na pesquisa, o WhatsApp pinta
            // cada palavra que bateu, e cada uma vira um pedaço ("Hospital de Olhos Sudoeste do Paraná" dá 6).
            if (el.children.length > 3 && el.getAttribute("title") == null) continue;
            // O que está escrito na caixa de pesquisa não é uma conversa.
            if (el.closest('[contenteditable="true"], input')) continue;
            // Na página inteira, nunca dentro da conversa aberta: lá o nome é de quem escreveu a mensagem. (Linha de
            // tabela, role="row", não serve de sinal: no WhatsApp, os resultados da pesquisa também são linhas.)
            if (raiz === document && el.closest('#main, [data-id], [data-pre-plain-text], [role="main"]')) continue;
            // Na pesquisa, só o título de uma conversa: a seção "Mensagens" traz o nome de quem escreveu em grupos.
            if (naPesquisa && (el.getAttribute("title") == null || abaixoDeMensagens(el))) continue;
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
    // O ponto do clique tem de cair na própria linha: no pé da lista, uma faixa (como "Baixar o WhatsApp para
    // Windows") ou a borda da lista pode cobrir a linha, e o clique ia para ela.
    const centro = (r) => ({ x: Math.round(r.left + Math.min(r.width, 120) / 2), y: Math.round(r.top + r.height / 2) });
    const coberto = (el, r) => {
        const { x, y } = centro(r);
        const ali = document.elementFromPoint(x, y);
        const linha = el.closest('[role="listitem"], [role="row"], [role="gridcell"], [role="option"], a, li') ?? el.parentElement;
        return !ali || !(el.contains(ali) || ali.contains(el) || linha?.contains(ali));
    };
    const ponto = async (achado) => {
        let r = achado.r;
        if (r.top < 0 || r.bottom > innerHeight || coberto(achado.el, r)) {
            achado.el.scrollIntoView({ block: "center" });
            await esperar(300);
            // Ao rolar, a lista redesenha as linhas: o elemento achado pode já ter saído da página (medido, dá 0×0,
            // e o clique caía no alto da lista). Procura de novo.
            const novo = achar() ?? (lista ? achar(document) : undefined);
            if (!novo || novo.r.top < 0 || novo.r.bottom > innerHeight || coberto(novo.el, novo.r)) return false;
            r = novo.r;
        }
        return centro(r);
    };
    // Na área escolhida e, sem achar, na metade esquerda da página inteira: no Google Chat com uma conversa aberta,
    // a área rolável escolhida não é a coluna das mensagens diretas e dos espaços.
    let achado = achar() ?? (lista ? achar(document) : undefined);
    if (achado) return ponto(achado);
    if (!lista || !rolar) return false;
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
// as mensagens recebidas o que chegou com o programa fechado e para saber o que já foi lido (no celular ou na própria aba).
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
        // A lista: as áreas roláveis, da mais à esquerda para a direita; vale a primeira com linhas de conversa (com
        // hora). No Google Chat, a mais à esquerda são os atalhos e espaços, sem hora: a lista é a coluna do meio
        // ("Hoje", "Mais antigos"). Sem nenhuma, a metade esquerda da página.
        const candidatas = [];
        for (const el of doc.querySelectorAll("div, ul, nav, section")) {
            if (el.scrollHeight <= el.clientHeight + 40 || el.clientHeight < 150) continue;
            if (!/(auto|scroll)/.test(getComputedStyle(el).overflowY)) continue;
            const r = el.getBoundingClientRect();
            if (r.left + dx > innerWidth * 0.6 || r.width > innerWidth * 0.75) continue;
            if (candidatas.some((c) => c.contains(el))) continue;
            candidatas.push(el);
        }
        candidatas.sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);
        for (const lista of [...candidatas, null]) {
            const area = lista ? lista.getBoundingClientRect() : { left: 0, width: metade - dx };
            const linhas = [];
            for (const el of (lista ?? doc.body).querySelectorAll("*")) {
                const r = el.getBoundingClientRect();
                if (r.height < 40 || r.height > 120 || r.width < area.width * 0.7) continue;
                if (lista ? r.left < area.left - 4 || r.left > area.left + area.width * 0.3 : r.left + dx > metade) continue;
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
                // Foto que ainda não carregou: o WhatsApp mostra as iniciais ("MD" de "Maria DEV CISS") no lugar dela.
                const iniciais = (t) => t.split(" ").map((p) => p[0] ?? "").join("").toUpperCase();
                if (partes.length > 1 && /^\\p{Lu}{1,3}$/u.test(partes[0]) && iniciais(partes[1]).startsWith(partes[0])) partes.shift();
                if (!partes.length) continue;
                // O nome: o atributo title guarda o nome inteiro, com emoji; no texto, o emoji vira imagem.
                const titulos = [...linha.querySelectorAll("[title]")].map((e) => limpar(e.getAttribute("title")));
                // Contato sem foto e sem nome salvo: a letra da foto ("T") vem antes do número. A letra não tem title.
                if (partes.length > 1 && /^\\p{Lu}{1,3}$/u.test(partes[0]) && !titulos.includes(partes[0])) {
                    // O número pode vir com marcas invisíveis de direção num dos dois lados.
                    const semMarcas = (t) => t.replace(/[\\u200b-\\u200f\\u202a-\\u202e\\u2066-\\u2069]/g, "");
                    if (titulos.some((t) => semMarcas(t) === semMarcas(partes[1]))) partes.shift();
                }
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
                // A hora da última mensagem, como a lista mostra ("10:46", "Ontem", "12/12/2026"): ordena a tela única.
                const hora = textos.find((t) => HORA.test(t)) ?? "";
                conversas.push({ nome, previa, naoLidas, silenciada, hora });
                if (conversas.length >= 80) break;
            }
            if (conversas.length) break;
        }
        if (conversas.length) break;
    }
    return { conversas };
})()`;

// Google Chat: a coluna da esquerda (mensagens diretas e espaços) fica sempre à vista, em qualquer tela do Chat; a
// lista com hora e prévia (coluna do meio) só existe na tela Início. Na coluna da esquerda, a conversa com mensagem
// nova vem em negrito. Devolve as conversas dela, com naoLidas 1 (negrito) ou 0, e se a página está na tela Início.
const LER_NAVEGACAO_GOOGLECHAT = `(() => {
    if (!innerWidth || !innerHeight) return null;
    const limpar = (texto) => (texto ?? "").replace(/\\s+/g, " ").trim();
    const FORA = /^(atalhos|shortcuts|início|inicio|home|menções|mentions|com estrela|starred|mensagens diretas|direct messages|espaços|spaces|apps|aplicativos|mostrar tudo|show all|mostrar menos|show less|novo chat|new chat|chat|meet|pesquisar chat|search chat)$/i;
    const docs = [document];
    for (const q of document.querySelectorAll("iframe")) {
        try { if (q.contentDocument?.body) docs.push(q.contentDocument); } catch { /* outra origem */ }
    }
    const vistas = new Set();
    const conversas = [];
    for (const doc of docs) {
        // O título "Mensagens diretas": a coluna da esquerda começa nele; acima ficam os atalhos.
        const titulo = [...doc.querySelectorAll("span, div, h2, h3")].find((e) => !e.children.length && /^(mensagens diretas|direct messages)$/i.test(limpar(e.textContent)));
        if (!titulo) continue;
        const topo = titulo.getBoundingClientRect().top;
        const coluna = titulo.getBoundingClientRect().left;
        // A seção "Apps" (Google Drive e outros) não é conversa: a leitura para no título dela.
        const apps = [...doc.querySelectorAll("span, div, h2, h3")].find((e) => !e.children.length && /^(apps|aplicativos)$/i.test(limpar(e.textContent)) && e.getBoundingClientRect().top > topo);
        const fim = apps ? apps.getBoundingClientRect().top : innerHeight;
        const candidatos = [];
        for (const el of doc.querySelectorAll("span, div, a")) {
            if (el.children.length) continue;
            const texto = limpar(el.textContent);
            if (texto.length < 2 || texto.length > 120 || FORA.test(texto) || /^\\d{1,4}\\+?$/.test(texto)) continue;
            const r = el.getBoundingClientRect();
            if (!r.width || !r.height || r.top < topo || r.bottom > Math.min(innerHeight, fim)) continue;
            if (r.left < coluna - 30 || r.left > coluna + 120 || r.left > innerWidth * 0.35) continue;
            candidatos.push({ el, texto, esquerda: Math.round(r.left) });
        }
        // Os nomes das conversas ficam todos na mesma coluna (depois da foto): vale o alinhamento mais comum, e um
        // aviso solto ("Pronto, chegou!") fora dele fica de fora.
        const contagem = new Map();
        for (const { esquerda } of candidatos) contagem.set(esquerda, (contagem.get(esquerda) ?? 0) + 1);
        const alinhamento = [...contagem.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
        for (const { el, texto, esquerda } of candidatos) {
            if (Math.abs(esquerda - alinhamento) > 3 || vistas.has(texto)) continue;
            vistas.add(texto);
            const negrito = Number(getComputedStyle(el).fontWeight) >= 600;
            conversas.push({ nome: texto, previa: "", naoLidas: negrito ? 1 : 0, silenciada: false, hora: "" });
        }
        break;
    }
    return { conversas, navegacao: true, naInicio: /\\/home\\b|#chat\\/home/.test(location.href), endereco: location.pathname + location.hash };
})()`;

// Lê a lista inteira, e não só o que cabe na tela: a lista do WhatsApp só desenha as linhas visíveis. Rola a lista
// do começo ao fim (ou até o limite), juntando o que LER_CONVERSAS acha em cada pedaço, e volta para onde estava.
// Inclui os iframes da mesma origem (a lista do Google Chat fica num).
const LER_LISTA_INTEIRA = `(async (limite) => {
    const ler = ${LER_CONVERSAS.slice(0, -2)};
    const esperar = (ms) => new Promise((resolver) => setTimeout(resolver, ms));
    if (!innerWidth || !innerHeight) return null;
    let lista = null;
    let esquerda = Infinity;
    const docs = [document];
    for (const quadro of document.querySelectorAll("iframe")) {
        try {
            if (quadro.contentDocument?.body) docs.push(quadro.contentDocument);
        } catch {
            // Iframe de outra origem: não dá para ler.
        }
    }
    for (const doc of docs) {
        for (const el of doc.querySelectorAll("div, ul, nav, section")) {
            if (el.scrollHeight <= el.clientHeight + 40 || el.clientHeight < 150) continue;
            if (!/(auto|scroll)/.test(getComputedStyle(el).overflowY)) continue;
            const r = el.getBoundingClientRect();
            const dx = doc === document ? 0 : [...document.querySelectorAll("iframe")].find((q) => q.contentDocument === doc)?.getBoundingClientRect().left ?? 0;
            if (r.left + dx > innerWidth * 0.5 || r.width > innerWidth * 0.75) continue;
            if (!lista || r.left + dx < esquerda - 20) {
                lista = el;
                esquerda = r.left + dx;
            }
        }
        if (lista) break;
    }
    const juntas = new Map();
    const juntar = (leitura) => {
        for (const c of leitura?.conversas ?? []) if (c.nome && !juntas.has(c.nome)) juntas.set(c.nome, c);
    };
    // A pessoa abriu a aba no meio da leitura (PARAR_LEITURA): a lista volta na hora para onde estava e não anda mais.
    const inicio = lista?.scrollTop;
    let parou = false;
    window.__appPararLeitura = () => {
        parou = true;
        if (lista) lista.scrollTop = inicio;
    };
    // Sem quadros desenhados (página escondida ou ainda abrindo), a lista não troca as linhas ao rolar: fica com o
    // que está à vista, e a leitura inteira tenta de novo na próxima vez.
    const desenhando = await new Promise((resolver) => {
        const espera = setTimeout(() => resolver(false), 1000);
        requestAnimationFrame(() => (clearTimeout(espera), resolver(true)));
    });
    if (!lista || !desenhando || parou) {
        delete window.__appPararLeitura;
        juntar(ler());
        return { conversas: [...juntas.values()], inteira: false };
    }
    try {
        lista.scrollTop = 0;
        for (let passo = 0; passo < 100 && juntas.size < limite; passo++) {
            await esperar(300); // a lista desenha as conversas da parte nova
            if (parou) break;
            juntar(ler());
            const antes = lista.scrollTop;
            lista.scrollTop += lista.clientHeight * 0.8;
            if (lista.scrollTop === antes) {
                await esperar(700); // no fim: a lista pode estar trazendo mais conversas
                if (parou) break;
                if (lista.scrollTop + lista.clientHeight >= lista.scrollHeight - 2) {
                    juntar(ler());
                    break;
                }
            }
        }
    } finally {
        delete window.__appPararLeitura;
        if (!parou) lista.scrollTop = inicio;
    }
    return { conversas: [...juntas.values()].slice(0, limite), inteira: !parou };
})`;

// Interrompe a leitura da lista inteira, se houver uma em andamento na página.
const PARAR_LEITURA = "void window.__appPararLeitura?.()";

// Leva a lista de conversas ao começo (a rolagem da lista, à esquerda): as conversas recentes só existem na página
// quando estão à vista, e a lista pode ter ficado rolada lá para baixo (pela pessoa ou pela leitura da lista
// inteira). Devolve true se rolou.
const LISTA_NO_TOPO = `(() => {
    // Todas as áreas que rolam na metade esquerda (o painel inteiro e a lista dentro dele): rolar só uma deixava a
    // outra fora do lugar, com a pesquisa acima da tela e a lista sem as conversas do alto.
    let rolou = false;
    for (const el of document.querySelectorAll("div, ul, nav, section, header")) {
        if (!el.scrollTop || el.scrollHeight <= el.clientHeight) continue;
        // Só a coluna da lista: nunca a conversa aberta (#main), que tem de ficar nas mensagens mais novas.
        if (el.closest("#main") || el.querySelector("#main")) continue;
        const r = el.getBoundingClientRect();
        if (r.left > innerWidth * 0.3 || r.right > innerWidth * 0.6) continue;
        el.scrollTop = 0;
        rolou = true;
    }
    if (document.scrollingElement?.scrollTop) {
        document.scrollingElement.scrollTop = 0;
        rolou = true;
    }
    return rolou;
})`;

// Lê a conversa aberta à direita da lista: para a tela única de conversas e para o Claude (MCP). Recebe o nome
// esperado e quantas mensagens devolver. "confere" diz se o cabeçalho da conversa aberta tem esse nome: sem isso,
// nada é enviado, para não mandar mensagem para a pessoa errada. "caixa" é o centro da caixa de digitar, em
// pixels da página. Inclui os iframes da mesma origem (o Google Chat monta a conversa dentro de um).
// No WhatsApp, cada mensagem traz autor, hora, se é minha, e foto, áudio ou arquivo vira um aviso; os separadores
// de data viram { separador }. Nos outros serviços vem o texto da área da conversa, linha a linha.
const LER_CONVERSA_ABERTA = `(async (nome, limite) => {
    // Como em ACHAR_CONVERSA: sem o seletor de variação do emoji e as marcas invisíveis, que vêm ou não conforme a
    // fonte; e, se ainda não bater, só letras e números, porque o cabeçalho desenha o emoji como imagem.
    const normalizar = (texto) =>
        (texto ?? "").normalize("NFC").replace(/[\\u200b-\\u200f\\u202a-\\u202e\\u2060-\\u2064\\ufe0e\\ufe0f]/g, "")
            .replace(/\\s+/g, " ").trim().toLocaleLowerCase();
    const base = (texto) => normalizar(texto).replace(/[^\\p{L}\\p{N}]+/gu, " ").trim();
    const limpar = (texto) => (texto ?? "").replace(/[ \\t]+/g, " ").replace(/\\n{3,}/g, "\\n\\n").trim();
    const alvo = normalizar(nome);
    const alvoBase = base(nome);
    if (!innerWidth || !innerHeight) return null;
    const direita = innerWidth * 0.25;
    const documentos = [{ doc: document, dx: 0, dy: 0 }];
    for (const quadro of document.querySelectorAll("iframe")) {
        try {
            const r = quadro.getBoundingClientRect();
            if (quadro.contentDocument?.body && r.width && r.height) documentos.push({ doc: quadro.contentDocument, dx: r.left, dy: r.top });
        } catch {
            // Iframe de outra origem: não dá para ler.
        }
    }
    // Google Chat: as mensagens da conversa aberta, em qualquer documento (a conversa pode ficar num iframe).
    const gruposDoChat = () => {
        for (const { doc } of documentos) {
            const grupos = doc.querySelectorAll("[data-message-multiplat-item-id]");
            if (grupos.length) return [...grupos];
        }
        return [];
    };
    // Texto com os emojis (que o Chat desenha como imagem, com alt) e sem os pedaços escondidos.
    const textoDoChat = (raiz) => {
        let saida = "";
        const andar = (no) => {
            if (no.nodeType === 3) { saida += no.data; return; }
            if (no.nodeType !== 1) return;
            if (no.getAttribute("aria-hidden") === "true" || no.getAttribute("data-cd") === "hidden") return;
            if (no.tagName === "IMG") { saida += no.getAttribute("alt") ?? ""; return; }
            if (no.tagName === "BR") { saida += "\\n"; return; }
            for (const filho of no.childNodes) andar(filho);
        };
        andar(raiz);
        return saida;
    };
    const caixaNaPagina = (el, dx, dy) => {
        const r = el.getBoundingClientRect();
        return { left: r.left + dx, top: r.top + dy, right: r.right + dx, bottom: r.bottom + dy, width: r.width, height: r.height };
    };
    const visivel = (r) => r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight;
    // Cabeçalho: no topo da área da conversa, à direita da lista.
    let titulo = "";
    let confere = false;
    // No WhatsApp, só o cabeçalho da conversa (#main header) vale: o nome de quem escreveu uma mensagem de grupo,
    // perto do topo, não pode passar por cabeçalho (abria o grupo com o nome de uma pessoa no título).
    const cabecalhoWhatsApp = document.querySelector("#main header");
    for (const { doc, dx, dy } of documentos) {
        for (const el of cabecalhoWhatsApp ? cabecalhoWhatsApp.querySelectorAll("*") : doc.querySelectorAll("header *, h1, h2, h3, span, div, a")) {
            if (el.children.length > 3) continue;
            if (el.closest('[role="row"], [data-id], [data-pre-plain-text]')) continue;
            const r = caixaNaPagina(el, dx, dy);
            if (!visivel(r) || r.left < direita || r.top > 170) continue;
            const texto = normalizar(el.getAttribute("title")) || normalizar(el.textContent);
            if (!texto || texto.length > 200) continue;
            if (texto === alvo || (alvoBase && base(texto) === alvoBase)) { confere = true; titulo = limpar(el.getAttribute("title") || el.textContent); break; }
            if (!titulo && el.closest("header")) titulo = limpar(el.getAttribute("title") || el.textContent);
        }
        if (confere) break;
    }
    // Google Chat na tela inicial (Início): a primeira linha da lista "Hoje" fica no alto, onde fica o cabeçalho da
    // conversa, e passava por conversa aberta. Ali não há conversa aberta.
    const naInicioDoChat = documentos.some(({ doc }) => {
        try { return /\\/home\\b|#chat\\/home/.test(doc.location?.href ?? ""); } catch { return false; }
    });
    if (naInicioDoChat) { confere = false; titulo = ""; }
    const mensagens = [];
    const principal = document.querySelector("#main");
    // As mensagens mais novas, como no WhatsApp: a conversa rolada para cima (por alguém ou pelo programa) deixa
    // as de baixo sem desenhar. Leva ao fim e espera a página desenhar.
    const ultimaLinha = principal ? [...principal.querySelectorAll('[role="row"]')].at(-1) : null;
    let rolagem = ultimaLinha?.parentElement ?? null;
    while (rolagem && rolagem !== principal.parentElement && !(rolagem.scrollHeight > rolagem.clientHeight + 20 && /(auto|scroll)/.test(getComputedStyle(rolagem).overflowY))) rolagem = rolagem.parentElement;
    if (rolagem && rolagem !== principal.parentElement && rolagem.scrollHeight - rolagem.scrollTop - rolagem.clientHeight > 40) {
        for (let i = 0; i < 6 && rolagem.scrollHeight - rolagem.scrollTop - rolagem.clientHeight > 40; i++) {
            rolagem.scrollTop = rolagem.scrollHeight;
            await new Promise((resolver) => setTimeout(resolver, 250));
        }
    }
    // Mensagem longa: o WhatsApp mostra só o começo, com "Ler mais". Abre o resto antes de ler (mensagem muito
    // longa pede mais de um clique), senão o texto vinha cortado em "…".
    if (principal) {
        const lerMais = () => [...principal.querySelectorAll('[role="row"] [role="button"], [role="row"] button, [role="row"] span, [role="row"] div')]
            .filter((el) => !el.children.length && /^(ler mais|leia mais|mostrar mais|read more|see more)$/i.test((el.textContent ?? "").trim()))
            .slice(-20);
        for (let vez = 0; vez < 8; vez++) {
            const botoes = lerMais();
            if (!botoes.length) break;
            for (const botao of botoes) (botao.closest('[role="button"], button') ?? botao).click();
            await new Promise((resolver) => setTimeout(resolver, 250));
        }
    }
    const linhasWhatsApp = principal ? principal.querySelectorAll('[role="row"]') : [];
    if (linhasWhatsApp.length) {
        const HORA = /\\b(\\d{1,2}:\\d{2})\\b(?!.*\\d{1,2}:\\d{2})/s;
        // Texto como aparece na tela, com os emojis: o WhatsApp desenha cada um como imagem (img alt="🙏"), e o
        // innerText do navegador deixa as imagens de fora.
        const textoDe = (raiz) => {
            if (!raiz) return "";
            let saida = "";
            const andar = (no) => {
                if (no.nodeType === 3) { saida += no.data; return; }
                if (no.nodeType !== 1) return;
                const tag = no.tagName;
                if (tag === "IMG") { saida += no.getAttribute("alt") ?? ""; return; }
                if (tag === "BR") { saida += "\\n"; return; }
                if (tag === "SCRIPT" || tag === "STYLE" || no.getAttribute("aria-hidden") === "true") return;
                if ((tag === "DIV" || tag === "P") && saida && !saida.endsWith("\\n")) saida += "\\n";
                for (const filho of no.childNodes) andar(filho);
            };
            andar(raiz);
            return saida;
        };
        // Cópia reduzida da foto que a página já carregou (JPEG de até 360 px), guardada por endereço da imagem
        // para não refazer a cada leitura.
        const fotos = (window.__appMensagensFotos ??= new Map());
        const copiaDaFoto = (img) => {
            if (!img?.complete || !img.naturalWidth || !img.src) return "";
            if (fotos.has(img.src)) return fotos.get(img.src);
            let copia = "";
            try {
                const escala = Math.min(1, 360 / Math.max(img.naturalWidth, img.naturalHeight));
                const tela = document.createElement("canvas");
                tela.width = Math.max(1, Math.round(img.naturalWidth * escala));
                tela.height = Math.max(1, Math.round(img.naturalHeight * escala));
                tela.getContext("2d").drawImage(img, 0, 0, tela.width, tela.height);
                copia = tela.toDataURL("image/jpeg", 0.75);
            } catch {
                // Imagem de outra origem: o navegador não deixa copiar.
            }
            // A miniatura borrada (data:) é trocada pela foto quando ela termina de baixar: só guarda a definitiva.
            if (copia && !img.src.startsWith("data:")) {
                fotos.set(img.src, copia);
                if (fotos.size > 200) fotos.delete(fotos.keys().next().value);
            }
            return copia;
        };
        const ehNumero = (t) => /^\\+?[\\d\\s().-]{6,}$/.test(t);
        const SELETOR_CITADA = '[aria-label*="citada" i], [aria-label*="quoted" i]';
        // Quem não está nos contatos: número -> "~ Nome", para as mensagens seguidas, que não repetem o nome.
        const apelidos = new Map();
        // Mensagem de voz: o botão de tocar dela, marcado na página para a tela única tocar depois; a duração e se
        // está tocando. Com ou sem identificador de mensagem (o WhatsApp às vezes não marca a mídia).
        let marcas = (window.__appMensagensAudios ??= 0);
        const SELETOR_AUDIO = '[data-icon*="audio-play"], [data-icon*="audio-pause"], [data-icon*="ptt-play"], [data-icon*="ptt-pause"], button[aria-label*="mensagem de voz" i], button[aria-label*="voice message" i], button[aria-label*="áudio" i], button[aria-label*="audio" i], [data-testid*="audio" i], [data-testid*="ptt" i], [data-testid*="voice" i]';
        // Os tiques da minha mensagem: relógio (enviando), um tique (enviada), dois (entregue), dois azuis (lida).
        // O ícone e o rótulo de acessibilidade dele ("Lida", "Entregue"), porque o WhatsApp muda o nome do ícone.
        const estadoDe = (raiz) => {
            const icone = raiz.querySelector('[data-icon^="msg-check"], [data-icon^="msg-dblcheck"], [data-icon^="msg-time"], [data-icon*="status-check"], [data-icon*="status-dblcheck"], [data-icon*="status-time"]');
            const nome = icone?.getAttribute("data-icon") ?? "";
            // O rótulo ("Lida", "Entregue") às vezes vem sem o ícone, num elemento da própria mensagem: vale também.
            const rotulos = [...raiz.querySelectorAll("[aria-label]")].map((el) => limpar(el.getAttribute("aria-label")));
            const tem = (padrao) => rotulos.some((t) => padrao.test(t));
            if (/time|clock/i.test(nome) || tem(/^(pendente|enviando|pending)$/i)) return "enviando";
            if (/ack|read/i.test(nome) || tem(/^(lida|lidas|vista|reproduzida|read|seen|played)$/i)) return "lida";
            // Sem rótulo de lida: o duplo tique azul também é lida.
            if (/dblcheck/i.test(nome)) {
                const [r, , b] = (getComputedStyle(icone).color.match(/\\d+/g) ?? []).map(Number);
                if (b > r + 60 && b > 150) return "lida";
            }
            if (/dblcheck/i.test(nome) || tem(/^(entregue|delivered)$/i)) return "entregue";
            if (/check/i.test(nome) || tem(/^(enviada|sent)$/i)) return "enviada";
            return "";
        };
        const audioDe = (raiz) => {
            // A caixa do áudio (ptt_audio_body e afins) ou, nas versões sem data-testid, a volta do ícone de tocar.
            const caixa = raiz.querySelector('[data-testid*="ptt" i], [data-testid*="audio" i], [data-testid*="voice" i]') ??
                raiz.querySelector(SELETOR_AUDIO)?.closest('div');
            if (!caixa) return null;
            if (!caixa.dataset.appmensagensAudio) caixa.dataset.appmensagensAudio = String(++marcas);
            window.__appMensagensAudios = marcas;
            const tempos = [...caixa.querySelectorAll("span, div")]
                .filter((el) => !el.children.length && /^\\d{1,2}:\\d{2}$/.test(limpar(el.textContent)))
                .map((el) => limpar(el.textContent));
            const icones = [...caixa.querySelectorAll("[data-icon]")].map((el) => el.getAttribute("data-icon")).join(" ");
            const rotulos = [...caixa.querySelectorAll('button, [role="button"]')].map((el) => el.getAttribute("aria-label") ?? "").join(" | ");
            // A barra de reprodução: onde o áudio está (0 a 1), para a tela única andar junto e ver o fim.
            const barra = caixa.querySelector('[role="slider"], input[type="range"], [aria-valuemax]');
            const agora = Number(barra?.getAttribute("aria-valuenow") ?? barra?.value);
            const maximo = Number(barra?.getAttribute("aria-valuemax") ?? barra?.max);
            return {
                id: caixa.dataset.appmensagensAudio,
                duracao: tempos[0] ?? "",
                tocando: /pause/i.test(icones) || /pausar|pause/i.test(rotulos),
                ...(maximo > 0 && Number.isFinite(agora) ? { progresso: Math.min(1, Math.max(0, agora / maximo)) } : {}),
            };
        };
        // Algumas linhas não são mensagem (espaço, aviso vazio): olha a mais e, no fim, fica com as últimas pedidas.
        for (const linha of [...linhasWhatsApp].slice(-(limite * 2 + 10))) {
            // Marca da linha na página: a tela única reage a esta mensagem por ela.
            if (!linha.dataset.appmensagensLinha) linha.dataset.appmensagensLinha = String((window.__appMensagensLinhas = (window.__appMensagensLinhas ?? 0) + 1));
            const ref = linha.dataset.appmensagensLinha;
            // A mensagem: o identificador dela começa com true_ (minha) ou false_ (recebida). As classes
            // message-in/message-out são das versões antigas do WhatsApp Web; data-pre-plain-text, das mensagens de texto.
            const SELETOR_ID = '[data-id^="true_"], [data-id^="false_"]';
            const comId = linha.querySelector(SELETOR_ID) ?? linha.closest(SELETOR_ID);
            // Foto e vídeo sem texto: a página não marca a mensagem; a imagem grande (ou o vídeo) diz que é uma.
            const midia = [...linha.querySelectorAll("img")].find((img) => img.getBoundingClientRect().width > 60) ?? linha.querySelector("video");
            const bolha = comId ?? linha.querySelector(".message-in, .message-out") ?? linha.querySelector("[data-pre-plain-text]")?.parentElement ??
                (midia ? linha.firstElementChild ?? linha : null);
            if (!bolha) {
                const texto = limpar(linha.innerText);
                if (!texto) continue;
                // Uma linha só (data, aviso do grupo): separador. Com nome, número e hora: mídia de alguém que a
                // página mostra sem o identificador (figurinha, foto).
                if (!texto.includes("\\n")) {
                    if (texto.length < 60) mensagens.push({ separador: texto });
                    continue;
                }
                const partes = texto.split("\\n").map(limpar).filter(Boolean);
                const ehHora = (p) => /^\\d{1,2}:\\d{2}$/.test(p);
                // Áudio sem identificador (o WhatsApp não marca a mensagem de voz): vem antes das outras regras,
                // senão o botão de velocidade ("1,0×") vira o texto da mensagem.
                const audioSolto = audioDe(linha);
                if (audioSolto) {
                    // Minha: "Você:" no rótulo, o rabinho do balão do lado direito, os tiques ou a caixa à direita.
                    const caixaAudio = linha.querySelector('[data-appmensagens-audio="' + audioSolto.id + '"]')?.getBoundingClientRect();
                    const caixaDaConversa = principal.getBoundingClientRect();
                    const aDireita = Boolean(caixaAudio?.width) && caixaAudio.left - caixaDaConversa.left > caixaDaConversa.width / 2;
                    // Sem rabinho nem rótulo, o balão continua a sequência de quem mandou a mensagem anterior.
                    const anterior = mensagens.at(-1);
                    const minhaAudio = linha.querySelector('[aria-label="Você:"], [aria-label="You:"], [data-icon="tail-out"], [data-icon^="msg-check"], [data-icon^="msg-dblcheck"], [data-icon^="msg-time"]')
                        ? true
                        : linha.querySelector('[data-icon="tail-in"]')
                          ? false
                          : anterior && !anterior.separador ? anterior.minha : aDireita;
                    // Quem mandou: o rótulo "Nome:" de cima (em grupo), sem o "Encaminhada".
                    const rotulo = [...linha.querySelectorAll("span[aria-label]")].map((el) => el.getAttribute("aria-label")).find((t) => /:$/.test(t ?? ""));
                    const quem = minhaAudio ? "" : limpar((rotulo ?? "").replace(/:$/, ""));
                    mensagens.push({ ref,
                        quando: [...partes].reverse().find(ehHora) ?? HORA.exec(texto)?.[1] ?? "",
                        autor: quem && !/^(encaminhada|forwarded)$/i.test(quem) ? (ehNumero(quem) ? apelidos.get(quem) ?? quem : quem) : "",
                        minha: minhaAudio,
                        ...(minhaAudio && estadoDe(linha) ? { estado: estadoDe(linha) } : {}),
                        texto: linha.querySelector('[data-testid="forwarded-header"]') ? "🎤 Mensagem de voz (encaminhada)" : "🎤 Mensagem de voz",
                        audio: audioSolto,
                    });
                    continue;
                }
                // Um texto e a hora ("Mensagem apagada 11:10"): é o conteúdo, não o nome de alguém.
                if (partes.length === 2 && ehHora(partes[1])) {
                    const apagada = /apagad|deleted/i.test(partes[0]);
                    mensagens.push({ ref,
                        quando: partes[1],
                        autor: "",
                        minha: Boolean(linha.querySelector('[data-icon^="msg-check"], [data-icon^="msg-dblcheck"]')),
                        ...(estadoDe(linha) ? { estado: estadoDe(linha) } : {}),
                        texto: apagada ? "🚫 Mensagem apagada" : partes[0],
                    });
                    continue;
                }
                const temNumero = partes[1] && ehNumero(partes[1]);
                mensagens.push({ ref,
                    quando: [...partes].reverse().find(ehHora) ?? HORA.exec(texto)?.[1] ?? "",
                    autor: ehHora(partes[0]) ? "" : temNumero ? "~ " + partes[0].replace(/^~\\s*/, "") : partes[0],
                    ...(temNumero ? { numero: partes[1] } : {}),
                    minha: false,
                    texto: linha.querySelector('[data-testid*="sticker" i]') ? "Figurinha" : "📎 Mídia: abra no WhatsApp para ver",
                });
                continue;
            }
            // Minha: o identificador (true_), a classe antiga, os tiques de envio e leitura (só aparecem no que eu
            // mandei) ou, sem nada disso, o balão mais perto da direita da conversa.
            const tiques = linha.querySelector('[data-icon^="msg-check"], [data-icon^="msg-dblcheck"], [data-icon^="msg-time"], [data-icon*="status-check"], [data-icon*="status-dblcheck"]');
            const caixaBolha = (linha.querySelector("[data-pre-plain-text]") ?? (comId ? bolha : midia ?? bolha)).getBoundingClientRect();
            const caixaConversa = principal.getBoundingClientRect();
            const maisADireita = caixaBolha.width > 0 && caixaBolha.left - caixaConversa.left > caixaConversa.right - caixaBolha.right;
            const minha = comId?.getAttribute("data-id").startsWith("true_") ||
                Boolean(linha.querySelector(".message-out")) ||
                Boolean(tiques) ||
                (!comId && !linha.querySelector(".message-in") && maisADireita);
            const cabeca = bolha.querySelector("[data-pre-plain-text]");
            const pre = /^\\[([^\\]]*)\\]\\s*(.*?):\\s*$/.exec(cabeca?.getAttribute("data-pre-plain-text") ?? "");
            const trechos = [...(cabeca ?? bolha).querySelectorAll("span.selectable-text")].filter(
                (el) => !el.closest('[aria-label*="citada" i], [aria-label*="quoted" i]'),
            );
            let texto = limpar(textoDe(trechos.at(-1)));
            if (!texto && cabeca) {
                // Texto sem o span de sempre: o que a bolha mostra, sem a linha do autor e sem a hora do fim.
                texto = limpar(textoDe(cabeca).replace(/\\s*\\d{1,2}:\\d{2}\\s*$/, ""));
                if (pre?.[2] && texto.startsWith(pre[2])) texto = limpar(texto.slice(pre[2].length));
            }
            const citada = bolha.querySelector('[aria-label*="citada" i] span.selectable-text, [aria-label*="quoted" i] span.selectable-text');
            if (!texto) {
                const icone = [...bolha.querySelectorAll("[data-icon]")].map((el) => el.getAttribute("data-icon")).join(" ");
                const imagem = [...bolha.querySelectorAll("img")].some((img) => img.getBoundingClientRect().width > 60);
                if (/audio|ptt|mic/i.test(icone) || bolha.querySelector("audio") || audioDe(linha)) texto = "🎤 Mensagem de voz";
                else if (bolha.querySelector("video") || /video/i.test(icone)) texto = "🎬 Vídeo";
                else if (/sticker/i.test(icone) || bolha.querySelector('[data-testid*="sticker" i]')) texto = "Figurinha";
                else if (imagem) texto = "📷 Foto";
                else if (/document|doc-/i.test(icone)) texto = "📄 Documento";
                else if (/revoked|recalled/i.test(icone)) texto = "🚫 Mensagem apagada";
                else texto = "📎 Mídia: abra no WhatsApp para ver";
            }
            // O nome que o WhatsApp mostra para quem não está nos contatos ("~ Vini"): o data-pre-plain-text só tem
            // o número. É o texto curto acima da mensagem, dentro do balão, que não é o número.
            let autor = pre?.[2] ?? "";
            let numero = "";
            if (!minha && ehNumero(autor)) {
                const topoTexto = (trechos.at(-1) ?? cabeca ?? bolha).getBoundingClientRect().top;
                let achado = "";
                for (const el of bolha.querySelectorAll("span")) {
                    if (el.closest("span.selectable-text") || el.closest(SELETOR_CITADA)) continue;
                    const r = el.getBoundingClientRect();
                    if (!r.width || r.top >= topoTexto - 2) continue;
                    const t = limpar(textoDe(el));
                    if (t.length < 2 || t.length > 60 || t.includes("\\n") || ehNumero(t) || HORA.test(t)) continue;
                    if (!achado || t.length < achado.length) achado = t;
                }
                const apelido = achado ? "~ " + achado.replace(/^~\\s*/, "") : apelidos.get(autor);
                if (apelido) {
                    apelidos.set(autor, apelido);
                    numero = autor;
                    autor = apelido;
                }
            }
            // Reações (👍 2): logo abaixo do texto do balão, fora dele.
            let reacoes = "";
            const fundoTexto = (cabeca ?? trechos.at(-1) ?? bolha).getBoundingClientRect().bottom;
            for (const img of linha.querySelectorAll('img[alt]:not([alt=""])')) {
                if (img.closest("span.selectable-text") || img.closest(SELETOR_CITADA)) continue;
                const r = img.getBoundingClientRect();
                if (!r.width || r.top < fundoTexto - 2) continue;
                reacoes = limpar(textoDe(img.closest('button, [role="button"]') ?? img.parentElement)).replace(/(\\D)\\s*(\\d+)$/, "$1 $2").slice(0, 40);
                break;
            }
            const foto = copiaDaFoto(midia?.tagName === "IMG" ? midia : null);
            // Áudio: o identificador da mensagem (para tocar pela tela única), a duração e se está tocando agora.
            const audio = texto === "🎤 Mensagem de voz" ? audioDe(linha) : null;
            mensagens.push({ ref,
                quando: pre?.[1] ?? HORA.exec(bolha.innerText ?? "")?.[1] ?? "",
                autor,
                ...(numero ? { numero } : {}),
                // Número de quem escreveu, no fim do identificador da mensagem de grupo (..._5546999999999@c.us).
                ...(!minha && /_(\\d{8,15})@c\\.us$/.test(comId?.getAttribute("data-id") ?? "")
                    ? { idAutor: /_(\\d{8,15})@c\\.us$/.exec(comId.getAttribute("data-id"))[1] }
                    : {}),
                minha,
                ...(minha && estadoDe(linha) ? { estado: estadoDe(linha) } : {}),
                texto,
                ...(citada ? { citada: limpar(textoDe(citada)).slice(0, 200) } : {}),
                ...(reacoes ? { reacoes } : {}),
                ...(foto ? { foto } : {}),
                ...(audio ? { audio } : {}),
            });
        }
    } else if (gruposDoChat().length) {
        // Google Chat: cada mensagem é um grupo (data-message-multiplat-item-id) que aponta, no aria-labelledby, para
        // as partes dela: quem mandou ("Você" nas minhas), o texto e a hora. A hora exata vem em
        // data-absolute-timestamp; o nome inteiro de quem mandou, em data-name.
        const ehHora = (t) => /^[,\\s]*(\\d{1,2}:\\d{2}|\\d+ ?(min|h|d)\\.?|agora|now|ontem|yesterday)?[,\\s]*$/i.test(t);
        const FORA = /^(adicionar reação|add reaction|editada|edited|responder|reply|encaminhar|forward)$/i;
        const doisDigitos = (n) => String(n).padStart(2, "0");
        for (const grupo of gruposDoChat().slice(-limite)) {
            const doc = grupo.ownerDocument;
            const partes = (grupo.getAttribute("aria-labelledby") ?? "").split(/\\s+/).filter(Boolean)
                .map((id) => ({ id, el: doc.getElementById(id) }))
                .filter(({ el }) => el)
                .map(({ id, el }) => ({ fim: id.split("/").pop(), texto: limpar(textoDoChat(el)) }));
            const quem = partes.find((p) => p.fim === "SduuEf")?.texto ?? "";
            const nome = grupo.querySelector("[data-is-message][data-name]")?.getAttribute("data-name") ?? quem;
            const minha = /^(você|you)$/i.test(quem);
            let texto = partes.find((p) => p.fim === "qJTHM")?.texto ?? "";
            if (ehHora(texto)) texto = "";
            if (!texto) {
                texto = partes.filter((p) => p.texto && p.texto !== quem && !ehHora(p.texto) && !FORA.test(p.texto)).map((p) => p.texto).join("\\n");
            }
            if (!texto) {
                const imagem = [...grupo.querySelectorAll("img")].some((img) => img.getBoundingClientRect().width > 60);
                texto = imagem ? "📷 Imagem" : grupo.querySelector("a[href]") ? "📎 Anexo" : "";
            }
            if (!texto) continue;
            const instante = Number(grupo.querySelector("[data-absolute-timestamp]")?.getAttribute("data-absolute-timestamp"));
            const data = Number.isFinite(instante) && instante > 0 ? new Date(instante) : null;
            const quando = data
                ? doisDigitos(data.getHours()) + ":" + doisDigitos(data.getMinutes()) + ", " + doisDigitos(data.getDate()) + "/" + doisDigitos(data.getMonth() + 1) + "/" + data.getFullYear()
                : "";
            mensagens.push({ quando, autor: nome, minha, texto });
        }
    } else {
        // A área da conversa: a maior área rolável à direita da lista, em qualquer documento.
        let area = null;
        let tamanho = 0;
        for (const { doc, dx, dy } of documentos) {
            for (const el of doc.querySelectorAll("div, ul, section, main")) {
                if (el.scrollHeight <= el.clientHeight + 20 || el.clientHeight < 150) continue;
                if (!/(auto|scroll)/.test(getComputedStyle(el).overflowY)) continue;
                const r = caixaNaPagina(el, dx, dy);
                if (r.left < direita) continue;
                if (r.width * r.height > tamanho) { area = el; tamanho = r.width * r.height; }
            }
        }
        const linhas = (area?.innerText ?? "").split("\\n").map(limpar).filter(Boolean);
        for (const texto of linhas.slice(-limite * 3)) mensagens.push({ texto });
    }
    // Caixa de digitar: a mais baixa à direita da lista.
    let caixa = null;
    for (const { doc, dx, dy } of documentos) {
        for (const el of doc.querySelectorAll('[contenteditable="true"], textarea')) {
            const r = caixaNaPagina(el, dx, dy);
            if (!visivel(r) || r.left < direita || r.top < innerHeight * 0.4) continue;
            if (!caixa || r.bottom > caixa.bottom) caixa = r;
        }
    }
    // Participantes do grupo (WhatsApp): a linha abaixo do nome, no cabeçalho, lista os nomes separados por vírgula.
    let participantes = [];
    const linhaDoGrupo = [...(principal?.querySelectorAll("header span[title]") ?? [])]
        .map((el) => el.getAttribute("title") ?? "")
        .find((t) => t.includes(", "));
    if (linhaDoGrupo) {
        participantes = linhaDoGrupo.split(",").map(limpar).filter((n) => n && !/^voc[eê]$/i.test(n)).slice(0, 300);
    }
    return {
        titulo,
        confere,
        participantes,
        mensagens: linhasWhatsApp.length ? mensagens.slice(-limite) : mensagens,
        caixa: caixa && { x: Math.round(caixa.left + Math.min(caixa.width, 200) / 2), y: Math.round(caixa.top + caixa.height / 2) },
    };
})`;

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

// A caixa de pesquisa de conversas do WhatsApp (à esquerda): o ponto dela, para clicar e digitar.
const ACHAR_PESQUISA = `(() => {
    const caixas = [...document.querySelectorAll('[contenteditable="true"], input')].filter((el) => {
        const r = el.getBoundingClientRect();
        const rotulo = (el.getAttribute("aria-label") ?? "") + " " + (el.getAttribute("placeholder") ?? "") + " " + (el.getAttribute("title") ?? "");
        if (!r.width || !r.height || r.left > innerWidth * 0.5) return false;
        if (/pesquis|search|procur/i.test(rotulo)) return true;
        // A pesquisa do WhatsApp é um input sem rótulo (o "Pesquisar" é um elemento à parte, que some com texto):
        // a caixa de texto larga no alto da coluna da esquerda.
        const tipo = (el.getAttribute("type") ?? "text").toLowerCase();
        return el.tagName === "INPUT" && /^(text|search)$/.test(tipo) && r.width > 150 && r.top < innerHeight * 0.35;
    });
    // A que está à vista primeiro (há uma caixa escondida acima da tela), depois a mais alta.
    const escondida = (el) => (el.getBoundingClientRect().top < 0 ? 1 : 0);
    caixas.sort((a, b) => escondida(a) - escondida(b) || a.getBoundingClientRect().top - b.getBoundingClientRect().top);
    // Fora da tela (o painel ficou rolado): traz para a vista, senão o clique cai fora dela.
    const fora = (el) => { const q = el.getBoundingClientRect(); return q.top < 0 || q.bottom > innerHeight; };
    if (caixas[0] && fora(caixas[0])) caixas[0].scrollIntoView({ block: "nearest" });
    const r = caixas[0]?.getBoundingClientRect();
    // O texto que está na pesquisa: com ele, a lista mostra só os resultados, e não as conversas.
    const texto = (caixas[0]?.tagName === "INPUT" ? caixas[0].value : caixas[0]?.innerText ?? "").replace(/\\s+/g, " ").trim();
    return r ? { x: Math.round(r.left + Math.min(r.width, 200) / 2), y: Math.round(r.top + r.height / 2), texto } : null;
})`;

// Resultado da pesquisa por número: a primeira conversa da seção "Conversas" (o contato salvo com outro nome).
// Devolve o ponto e o nome dela, ou null.
const PRIMEIRO_RESULTADO = `(() => {
    const titulos = /^(conversas|chats)$/i;
    const outras = /^(grupos em comum|groups in common|contatos|contacts|mensagens|messages|outros contatos)$/i;
    const esquerda = [...document.querySelectorAll("div, span, h2, h3")].filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width && r.height && r.left < innerWidth * 0.5 && !el.children.length;
    });
    const cabeca = esquerda.find((el) => titulos.test(el.textContent.trim()));
    if (!cabeca) return null;
    const topo = cabeca.getBoundingClientRect().bottom;
    const fim = esquerda.map((el) => ({ el, r: el.getBoundingClientRect() }))
        .filter(({ el, r }) => r.top > topo && outras.test(el.textContent.trim()))
        .reduce((menor, { r }) => Math.min(menor, r.top), Infinity);
    const nomes = [...document.querySelectorAll("span[title]")]
        .map((el) => ({ el, r: el.getBoundingClientRect() }))
        .filter(({ el, r }) => r.width && r.left < innerWidth * 0.5 && r.top > topo && r.bottom < fim && !el.closest('[contenteditable="true"]'))
        .sort((a, b) => a.r.top - b.r.top);
    const primeiro = nomes[0];
    if (!primeiro) return null;
    return { x: Math.round(primeiro.r.left + Math.min(primeiro.r.width, 120) / 2), y: Math.round(primeiro.r.top + primeiro.r.height / 2), nome: primeiro.el.getAttribute("title") };
})`;

// Reação a uma mensagem do WhatsApp, em três passos com o mouse de verdade (o WhatsApp só mostra o botão de reagir
// com o mouse em cima da mensagem). 1) O centro do balão da mensagem marcada, já rolado para a vista.
const PONTO_DA_MENSAGEM = `((ref) => {
    const linha = document.querySelector('[data-appmensagens-linha="' + CSS.escape(ref) + '"]');
    if (!linha) return null;
    linha.scrollIntoView({ block: "center" });
    const bolha = linha.querySelector('[data-id], .message-in, .message-out, [data-pre-plain-text]') ?? linha.firstElementChild ?? linha;
    const caixas = [...bolha.querySelectorAll("div")].map((el) => el.getBoundingClientRect()).filter((r) => r.width > 40 && r.height > 15);
    const r = caixas.sort((a, b) => a.width * a.height - b.width * b.height).at(-1) ?? bolha.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + Math.min(r.height / 2, 20)) };
})`;

// 2) O botão de reagir que apareceu junto da mensagem.
const BOTAO_REAGIR = `((ref) => {
    const linha = document.querySelector('[data-appmensagens-linha="' + CSS.escape(ref) + '"]');
    if (!linha) return null;
    const caixa = linha.getBoundingClientRect();
    const botoes = [...document.querySelectorAll('button, [role="button"], [data-icon]')].filter((el) => {
        const rotulo = (el.getAttribute("aria-label") ?? "") + " " + (el.getAttribute("data-icon") ?? "") + " " + (el.getAttribute("title") ?? "");
        if (!/reagir|react|emoji/i.test(rotulo) || /figurinha|sticker|gif/i.test(rotulo)) return false;
        const r = el.getBoundingClientRect();
        return r.width && r.top < caixa.bottom + 4 && r.bottom > caixa.top - 4;
    });
    const botao = botoes[0]?.closest('button, [role="button"]') ?? botoes[0];
    if (!botao) return null;
    const r = botao.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
})`;

// 3) O emoji na bandeja de reações que abriu.
const EMOJI_DA_REACAO = `((emoji) => {
    const limpo = (t) => (t ?? "").replace(/[\\ufe0e\\ufe0f\\u200d]/g, "").trim();
    const alvo = limpo(emoji);
    const achados = [...document.querySelectorAll('[aria-label], img[alt], [data-emoji], button, [role="button"], span')].filter((el) => {
        if (el.closest('[data-appmensagens-linha]')) return false; // as reações já mostradas na mensagem não
        const r = el.getBoundingClientRect();
        if (!r.width || r.width > 80 || r.height > 80) return false;
        return [el.getAttribute("aria-label"), el.getAttribute("alt"), el.getAttribute("data-emoji"), el.children.length ? "" : el.textContent].some((t) => limpo(t) === alvo);
    });
    const el = achados[0]?.closest('button, [role="button"]') ?? achados[0];
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
})`;

// O "+" da bandeja de reações do WhatsApp, que abre o seletor com todos os emojis.
const MAIS_REACOES = `(() => {
    const botao = [...document.querySelectorAll('button, [role="button"], [data-icon]')].find((el) => {
        const rotulo = (el.getAttribute("aria-label") ?? "") + " " + (el.getAttribute("data-icon") ?? "") + " " + (el.getAttribute("title") ?? "");
        const r = el.getBoundingClientRect();
        return r.width && /mais rea|more rea|mais emoji|more emoji|plus|reaction-plus|add-reaction/i.test(rotulo);
    });
    const alvo = botao?.closest('button, [role="button"]') ?? botao;
    if (!alvo) return null;
    const r = alvo.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
})`;

// Rola o seletor de emojis aberto (a área rolável com mais emojis à vista). Diz se andou.
const ROLAR_SELETOR = `(() => {
    const emojis = (el) => el.querySelectorAll('img[alt], [data-emoji], [aria-label]').length;
    const rolaveis = [...document.querySelectorAll("div, ul, section")].filter((el) => {
        if (el.scrollHeight <= el.clientHeight + 20 || el.clientHeight < 80) return false;
        if (el.closest('[data-appmensagens-linha]')) return false;
        const estilo = getComputedStyle(el).overflowY;
        return /(auto|scroll)/.test(estilo) && emojis(el) > 20 && el.getBoundingClientRect().width < 600;
    });
    const area = rolaveis.sort((a, b) => emojis(b) - emojis(a))[0];
    if (!area) return false;
    const antes = area.scrollTop;
    area.scrollTop += area.clientHeight * 0.8;
    return area.scrollTop !== antes;
})`;

// Toca (ou pausa) o áudio de uma mensagem do WhatsApp: clica no botão dele na página. O som sai pelo programa.
const TOCAR_AUDIO = `(async (marca) => {
    const caixa = document.querySelector('[data-appmensagens-audio="' + CSS.escape(marca) + '"]');
    if (!caixa) return "sumiu";
    caixa.scrollIntoView({ block: "center" });
    const rotulo = (b) => b.getAttribute("aria-label") ?? "";
    const tocar = () =>
        [...caixa.querySelectorAll('button, [role="button"]')].find((b) => /reproduzir|tocar|play|pausar|pause/i.test(rotulo(b)) && !/velocidade|speed/i.test(rotulo(b))) ??
        caixa.querySelector('[data-icon*="play"], [data-icon*="pause"]')?.closest('button, [role="button"]');
    let botao = tocar();
    if (!botao) {
        // Ainda não baixado: baixa e espera o botão de tocar aparecer.
        const baixar = [...caixa.querySelectorAll('button, [role="button"]')].find((b) => /baixar|download/i.test(rotulo(b)));
        if (!baixar) return "sem-botao";
        baixar.click();
        for (let i = 0; i < 60 && !(botao = tocar()); i++) await new Promise((r) => setTimeout(r, 250));
        if (!botao) return "baixando";
    }
    botao.click();
    return "ok";
})`;

module.exports = {
    LER_NAVEGACAO_GOOGLECHAT,
    LISTA_NO_TOPO, LER_LISTA_INTEIRA, PARAR_LEITURA, MAIS_REACOES, ROLAR_SELETOR, PONTO_DA_MENSAGEM, BOTAO_REAGIR, EMOJI_DA_REACAO, PRIMEIRO_RESULTADO, ACHAR_PESQUISA, TOCAR_AUDIO, ACHAR_CONVERSA, LER_CONVERSAS, LER_CONVERSA_ABERTA, acharComEspera, pausa };
