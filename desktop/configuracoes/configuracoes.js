const parametros = new URLSearchParams(location.search);
const versao = parametros.get("versao");
if (versao) document.getElementById("versao").textContent = `versão ${versao}`;

// Cada opção vale assim que é marcada ou desmarcada: não há botão de salvar.
const voltarParaTodas = document.getElementById("voltarParaTodas");
voltarParaTodas.checked = parametros.get("voltarParaTodas") === "1";
voltarParaTodas.addEventListener("change", () => window.configuracoes.alterar({ voltarParaTodas: voltarParaTodas.checked }));

const fechar = document.getElementById("fechar");
fechar.addEventListener("click", () => window.close());
document.addEventListener("keydown", (evento) => evento.key === "Escape" && window.close());
fechar.focus();
