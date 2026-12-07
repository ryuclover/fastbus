// Roda dentro da página da ClickBus, no contexto dela. Só observa a resposta da lista de viagens
// que a própria ClickBus já pediu; não faz pedidos novos e não lê cookies nem cabeçalhos.
(() => {
  const TRIPS = /^https:\/\/bff\.clickbus\.com\/web\/api\/v\d+\/trips\/?(\?|$)/;
  const report = (url, status, data) =>
    window.postMessage(
      { __fastbusTrips: true, url, status, data },
      window.location.origin,
    );

  const nativeFetch = window.fetch;
  window.fetch = function (...args) {
    const promise = nativeFetch.apply(this, args);
    try {
      const request = args[0];
      const url =
        typeof request === "string" ? request : request && request.url;
      if (url && TRIPS.test(new URL(url, location.href).href)) {
        promise
          .then((response) =>
            response
              .clone()
              .json()
              .then((data) => report(response.url, response.status, data)),
          )
          .catch(() => {});
      }
    } catch (_) {}
    return promise;
  };

  const open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    try {
      const absolute = new URL(url, location.href).href;
      if (TRIPS.test(absolute)) {
        this.addEventListener("load", () => {
          try {
            report(absolute, this.status, JSON.parse(this.responseText));
          } catch (_) {}
        });
      }
    } catch (_) {}
    return open.call(this, method, url, ...rest);
  };
})();
