// Faz a consulta à ClickBus pela conexão de quem instalou, só quando o site FastBus pede.
// Abre a página oficial de resultados numa aba em segundo plano, observa a lista de viagens que a
// própria ClickBus carrega e, para ID Jovem, lê as páginas das viagens. Nada é enviado para fora
// daqui: o resultado volta para a aba do FastBus que pediu.

const SEARCH_TIMEOUT_MS = 45000;
const MIN_GAP_MS = 3000;
const MAX_PAGES = 6;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TRIP_ID = /^[A-Za-z0-9_-]{4,80}$/;

const waiting = new Map(); // tabId -> { match(url), resolve }
let chain = Promise.resolve();
let lastRequestAt = 0;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function spaced(extra = 0) {
  const wait = lastRequestAt + MIN_GAP_MS + extra - Date.now();
  if (wait > 0) await sleep(wait);
  lastRequestAt = Date.now();
}
function queued(task) {
  const run = chain.then(task, task);
  chain = run.catch(() => {});
  return run;
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message.action !== "string") return false;
  if (message.action === "trips-seen") {
    const entry = sender.tab && waiting.get(sender.tab.id);
    if (entry && entry.match(message.url) && message.status === 200 && message.data)
      entry.resolve(message.data);
    return false;
  }
  // Pedidos do site só valem se vierem de uma aba do FastBus (script de conteúdo do bridge).
  if (!sender.tab || !sender.url) return false;
  const handler = {
    ping: async () => ({ version: chrome.runtime.getManifest().version }),
    "clickbus-trips": (payload) => queued(() => searchTrips(payload)),
    "clickbus-pages": (payload) => queued(() => readPages(payload)),
  }[message.action];
  if (!handler) return false;
  handler(message.payload)
    .then(sendResponse)
    .catch((error) => sendResponse({ error: String((error && error.message) || error) }));
  return true;
});

async function searchTrips(payload) {
  const { from, to, date, benefit } = payload || {};
  if (!SLUG.test(from || "") || !SLUG.test(to || "") || !DATE.test(date || ""))
    return { error: "INVALID_INPUT" };
  const url = new URL(`https://www.clickbus.com.br/onibus/${from}/${to}`);
  url.searchParams.set("departureDate", date);
  if (benefit) url.searchParams.set("gratuity", "true");
  const base = (value) => String(value || "").replace(/-todos$/, "");
  const match = (seen) => {
    try {
      const target = new URL(seen);
      return (
        target.hostname === "bff.clickbus.com" &&
        (target.searchParams.get("departureDate") || "").slice(0, 10) === date &&
        base(target.searchParams.get("from")) === base(from) &&
        base(target.searchParams.get("to")) === base(to)
      );
    } catch (_) {
      return false;
    }
  };
  await spaced();
  const tab = await chrome.tabs.create({ url: url.toString(), active: false });
  try {
    const data = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("TIMEOUT")), SEARCH_TIMEOUT_MS);
      waiting.set(tab.id, {
        match,
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
      });
    });
    if (!data || !Array.isArray(data.trips)) return { error: "INVALID_RESPONSE" };
    return { trips: data.trips };
  } catch (error) {
    return { error: String((error && error.message) || error) };
  } finally {
    waiting.delete(tab.id);
    chrome.tabs.remove(tab.id).catch(() => {});
  }
}

// Mantém só os blocos <script> com as cotas, para o envio ser pequeno.
function trim(html) {
  const keep = [];
  for (const match of html.matchAll(/<script\b[^>]*>[\s\S]*?<\/script>/gi))
    if (match[0].includes("discounts")) keep.push(match[0]);
  return keep.join("\n");
}
function looksBlocked(html) {
  return /just a moment|cf-chl|attention required|captcha/i.test(html.slice(0, 20000));
}

async function readPages(payload) {
  const ids = Array.isArray(payload && payload.ids) ? payload.ids.slice(0, MAX_PAGES) : [];
  if (!ids.every((id) => typeof id === "string" && TRIP_ID.test(id)))
    return { error: "INVALID_INPUT" };
  const pages = {};
  let stopped = null;
  for (const id of ids) {
    await spaced(Math.floor(Math.random() * 4000));
    const url =
      "https://www.clickbus.com.br/viagem?tripId=" +
      encodeURIComponent(id) +
      "&clientId=2&discount=true&type=direct&isLowFare=false&isInTransit=false&flow=mfe";
    try {
      const response = await fetch(url, { credentials: "include" });
      if ([401, 403, 429, 503].includes(response.status)) {
        stopped = "BLOCKED";
        break;
      }
      if (!response.ok) continue;
      const html = await response.text();
      if (looksBlocked(html)) {
        stopped = "BLOCKED";
        break;
      }
      const small = trim(html);
      if (small && small.length <= 550000) pages[id] = small;
    } catch (_) {
      stopped = "NETWORK";
      break;
    }
  }
  return { pages, stopped };
}
