// Leva o que o capture-main.js viu até a extensão (o contexto isolado é o único com acesso a ela).
window.addEventListener("message", (event) => {
  if (event.source !== window || event.origin !== window.location.origin)
    return;
  const message = event.data;
  if (!message || message.__fastbusTrips !== true) return;
  chrome.runtime
    .sendMessage({
      action: "trips-seen",
      url: message.url,
      status: message.status,
      data: message.data,
    })
    .catch(() => {});
});
