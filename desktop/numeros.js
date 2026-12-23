// O WhatsApp às vezes dá o número ("+55 46 9999-0000") no aviso de uma conversa que, na lista dele, tem o nome do
// contato: sem ligar os dois, a mesma pessoa aparecia duas vezes na tela única.

const JANELA = 30_000; // a lista mostra a mensagem poucos segundos depois do aviso
const TEXTO_MINIMO = 8; // "ok" e "bom dia" podem chegar de duas pessoas ao mesmo tempo
const VEZES_SEM_TEXTO = 3;

const normalizar = (texto) => (texto ?? "").normalize("NFKC").toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const semTexto = (corpo) => /^\d+ mensage(m|ns) não lidas?$/i.test((corpo ?? "").trim());

/** O título é só um número de telefone. */
const ehNumero = (titulo) => /^\+?[\d\s().-]+$/.test((titulo ?? "").replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, "").trim()) && (titulo.match(/\d/g) ?? []).length >= 8;

/**
 * Descobre de que conversa da lista é cada número que só aparece em avisos. Compara cada aviso (com ref) com o que a
 * leitura da lista registrou logo depois (sem ref): vale o mesmo texto uma vez, ou, em mensagem sem texto (voz,
 * foto), a coincidência sozinha por três vezes. Na dúvida (dois nomes para um número, ou dois números para um nome),
 * não liga: juntar pessoas diferentes seria pior do que repetir uma.
 * @param {object[]} mensagens as mensagens de uma conta, em ordem
 * @param {string[]} nomes os nomes que a lista do serviço mostra
 * @returns {Map<string, string>} número normalizado -> nome na lista
 */
function ligarNumeros(mensagens, nomes) {
    const naLista = new Map(nomes.map((nome) => [normalizar(nome), nome]));
    const daLista = mensagens.filter((m) => !m.ref && !ehNumero(m.titulo) && naLista.has(normalizar(m.titulo)));
    const avisos = mensagens.filter((m) => m.ref);
    const provas = new Map();
    for (const registro of daLista) {
        const perto = avisos.filter((a) => a.quando <= registro.quando && registro.quando - a.quando < JANELA);
        const nome = normalizar(registro.titulo);
        const texto = normalizar(registro.corpo);
        const generico = semTexto(registro.corpo);
        const donos = new Set(
            perto.filter((a) => generico || (texto.length >= TEXTO_MINIMO && normalizar(a.corpo) === texto)).map((a) => normalizar(a.titulo)),
        );
        if (donos.size !== 1) continue; // nenhum aviso, ou de mais de uma conversa
        const [numero] = donos;
        if (!ehNumero(perto.find((a) => normalizar(a.titulo) === numero).titulo) || naLista.has(numero)) continue;
        const doNumero = provas.get(numero) ?? provas.set(numero, new Map()).get(numero);
        doNumero.set(nome, (doNumero.get(nome) ?? 0) + (generico ? 1 : VEZES_SEM_TEXTO));
    }
    const ligados = new Map();
    for (const [numero, porNome] of provas) {
        if (porNome.size !== 1) continue;
        const [[nome, pontos]] = porNome;
        if (pontos >= VEZES_SEM_TEXTO) ligados.set(numero, nome);
    }
    const usos = Map.groupBy(ligados.values(), (nome) => nome);
    return new Map([...ligados].filter(([, nome]) => usos.get(nome).length === 1).map(([numero, nome]) => [numero, naLista.get(nome)]));
}

module.exports = { ehNumero, ligarNumeros };
