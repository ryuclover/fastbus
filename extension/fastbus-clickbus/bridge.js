// Roda só nas páginas do FastBus. Repassa pedidos da página para a extensão e devolve a resposta.
// Nada é enviado a lugar nenhum daqui: a página decide o que fazer com o resultado.
const VERSION = chrome.runtime.getManifest().version;
const ACTIONS = new Set([
  "ping",
  "clickbus-trips",
  "clickbus-pages",
  "fetch",
  "login",
  "watch-get",
  "watch-set",
  "watch-run",
]);

function announce() {
  window.postMessage(
    { fastbus: "ready", version: VERSION },
    window.location.origin,
  );
}
window.addEventListener("message", (event) => {
  if (event.source !== window || event.origin !== window.location.origin)
    return;
  const message = event.data;
  if (
    !message ||
    message.fastbus !== "request" ||
    typeof message.id !== "string"
  )
    return;
  if (!ACTIONS.has(message.action)) return;
  chrome.runtime
    .sendMessage({ action: message.action, payload: message.payload })
    .then((data) =>
      window.postMessage(
        { fastbus: "response", id: message.id, ok: true, data },
        window.location.origin,
      ),
    )
    .catch((error) =>
      window.postMessage(
        {
          fastbus: "response",
          id: message.id,
          ok: false,
          error: String((error && error.message) || error),
        },
        window.location.origin,
      ),
    );
});
announce();
document.addEventListener("DOMContentLoaded", announce);
