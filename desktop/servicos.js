// Cada serviço abre a versão web oficial numa aba própria, com a sessão (login) guardada à parte.
// "opcional": não vem na primeira abertura do programa, só pelo botão +.
const TIPOS = {
    whatsapp: { nome: "WhatsApp", cor: "#25d366", sigla: "WA", url: "https://web.whatsapp.com/" },
    telegram: { nome: "Telegram", cor: "#2aabee", sigla: "TG", url: "https://web.telegram.org/a/" },
    instagram: { nome: "Instagram", cor: "#e1306c", sigla: "IG", url: "https://www.instagram.com/direct/inbox/" },
    messenger: { nome: "Messenger", cor: "#0084ff", sigla: "FB", url: "https://www.messenger.com/" },
    discord: { nome: "Discord", cor: "#5865f2", sigla: "DC", url: "https://discord.com/app", opcional: true },
    slack: { nome: "Slack", cor: "#611f69", sigla: "SL", url: "https://app.slack.com/client", opcional: true },
    teams: { nome: "Microsoft Teams", cor: "#5b5fc7", sigla: "MT", url: "https://teams.microsoft.com/", opcional: true },
    // O Google recusa login em navegador embutido: o Chat roda no Edge (ou Chrome) em modo app, com perfil
    // próprio do programa, e a janela dele é encaixada na aba (veja encaixe.js).
    googlechat: {
        nome: "Google Chat",
        cor: "#00ac47",
        sigla: "GC",
        url: "https://chat.google.com/",
        encaixado: true,
        origens: ["https://chat.google.com", "https://mail.google.com"],
        // Login só do Google Chat ("dynamite" é o nome interno dele), que depois volta ao Chat.
        login: "https://accounts.google.com/ServiceLogin?service=dynamite&continue=https%3A%2F%2Fchat.google.com%2F",
    },
};

/** Não lidas a partir do título da página: os serviços mostram "(3) WhatsApp", "(12) Messenger" etc. */
function naoLidasDoTitulo(titulo) {
    const achado = /\((\d+)\+?\)/.exec(titulo ?? "");
    return achado ? Number(achado[1]) : 0;
}

module.exports = { TIPOS, naoLidasDoTitulo };
