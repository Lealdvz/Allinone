const parametros = new URLSearchParams(location.search);
const versao = parametros.get("versao");
if (versao) document.getElementById("versao").textContent = `versão ${versao}`;

// Cada opção vale assim que é marcada ou desmarcada: não há botão de salvar.
const voltarParaTelaUnica = document.getElementById("voltarParaTelaUnica");
voltarParaTelaUnica.checked = parametros.get("voltarParaTelaUnica") === "1";
const segundos = document.getElementById("segundosParaVoltar");
segundos.value = parametros.get("segundosParaVoltar") ?? "0";
const atualizarEspera = () => (segundos.disabled = !voltarParaTelaUnica.checked);
atualizarEspera();
voltarParaTelaUnica.addEventListener("change", () => {
    atualizarEspera();
    window.configuracoes.alterar({ voltarParaTelaUnica: voltarParaTelaUnica.checked });
});

// Grava a cada número válido digitado; fora de 0 a 3600, ao sair do campo ele volta ao último válido.
let ultimoValido = Number(segundos.value);
segundos.addEventListener("input", () => {
    const valor = Number(segundos.value);
    if (segundos.value === "" || !Number.isInteger(valor) || valor < 0 || valor > 3600) return;
    ultimoValido = valor;
    window.configuracoes.alterar({ segundosParaVoltar: valor });
});
segundos.addEventListener("blur", () => (segundos.value = String(ultimoValido)));

const abrirNoMensageiro = document.getElementById("abrirNoMensageiro");
abrirNoMensageiro.checked = parametros.get("abrirNoMensageiro") === "1";
abrirNoMensageiro.addEventListener("change", () => window.configuracoes.alterar({ abrirNoMensageiro: abrirNoMensageiro.checked }));

const fechar = document.getElementById("fechar");
fechar.addEventListener("click", () => window.close());
document.addEventListener("keydown", (evento) => evento.key === "Escape" && window.close());
fechar.focus();
