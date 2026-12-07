importScripts("device.js");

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
    if (
      entry &&
      entry.match(message.url) &&
      message.status === 200 &&
      message.data
    )
      entry.resolve(message.data);
    return false;
  }
  const WATCH = {
    "watch-get": () => watchStatus(),
    "watch-set": (payload) => saveWatch(payload),
    "watch-run": () => runWatch({ manual: true }).then(watchStatus),
  };
  // A janela da própria extensão (popup) configura a busca automática.
  if (sender.id === chrome.runtime.id && !sender.tab && WATCH[message.action]) {
    WATCH[message.action](message.payload)
      .then(sendResponse)
      .catch((error) =>
        sendResponse({ error: String((error && error.message) || error) }),
      );
    return true;
  }
  // Pedidos do site só valem se vierem de uma aba do FastBus (script de conteúdo do bridge).
  if (!sender.tab || !sender.url) return false;
  rememberSite(sender.url);
  const handler = {
    ...WATCH,
    login: (payload) => loginProof(payload && payload.nonce),
    ping: async () => ({ version: chrome.runtime.getManifest().version }),
    "clickbus-trips": (payload) => queued(() => searchTrips(payload)),
    "clickbus-pages": (payload) => queued(() => readPages(payload)),
    fetch: (payload) => queued(() => fetchRemote(payload)),
  }[message.action];
  if (!handler) return false;
  handler(message.payload)
    .then(sendResponse)
    .catch((error) =>
      sendResponse({ error: String((error && error.message) || error) }),
    );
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
        (target.searchParams.get("departureDate") || "").slice(0, 10) ===
          date &&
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
      const timer = setTimeout(
        () => reject(new Error("TIMEOUT")),
        SEARCH_TIMEOUT_MS,
      );
      waiting.set(tab.id, {
        match,
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
      });
    });
    if (!data || !Array.isArray(data.trips))
      return { error: "INVALID_RESPONSE" };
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
  return /just a moment|cf-chl|attention required|captcha/i.test(
    html.slice(0, 20000),
  );
}

async function readPages(payload) {
  const ids = Array.isArray(payload && payload.ids)
    ? payload.ids.slice(0, MAX_PAGES)
    : [];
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

// Busca genérica: o servidor diz quais páginas/APIs das empresas precisa e a extensão as baixa
// pela conexão de quem busca. Só hosts da lista, só GET/POST, sem cookies do usuário.
const REMOTE_HOSTS = new Set([
  "www.buser.com.br",
  "www.aguiabranca.com.br",
  "www.embarca.ai",
  "viajeguanabara.com.br",
  "www.mobifacil.com.br",
  "producao-api-dex.passaromarron.com.br",
  "andorinha.clickbus.com.br",
  "passagens.reunidas.com.br",
]);
const FORWARDED = new Set([
  "accept",
  "accept-language",
  "content-type",
  "x-parse-application-id",
]);
const MAX_BODY_CHARS = 2800000;
const lastByHost = new Map();
let ruleId = 1000;

async function fetchRemote(payload) {
  const list = Array.isArray(payload && payload.requests)
    ? payload.requests.slice(0, 8)
    : [];
  const responses = {};
  let stopped = null;
  for (const item of list) {
    let url;
    try {
      url = new URL(item && item.url);
    } catch (_) {
      return { error: "INVALID_INPUT" };
    }
    const method =
      item.method === "POST" ? "POST" : item.method === "GET" ? "GET" : null;
    if (
      typeof item.key !== "string" ||
      url.protocol !== "https:" ||
      !REMOTE_HOSTS.has(url.hostname) ||
      !method ||
      (item.body !== undefined &&
        (typeof item.body !== "string" || item.body.length > 20000))
    )
      return { error: "INVALID_INPUT" };
    // Espaça as chamadas à mesma empresa, como o servidor já fazia.
    const gap =
      (lastByHost.get(url.hostname) || 0) +
      1500 +
      Math.random() * 1500 -
      Date.now();
    if (gap > 0) await sleep(gap);
    const headers = {};
    for (const [name, value] of Object.entries(item.headers || {}))
      if (FORWARDED.has(String(name).toLowerCase()))
        headers[name] = String(value);
    // Referer e Origin o navegador não deixa definir direto; uma regra temporária faz isso.
    const id = ++ruleId;
    const referer =
      typeof (item.headers || {}).referer === "string"
        ? item.headers.referer
        : "";
    const requestHeaders = [
      {
        header: "referer",
        operation: "set",
        value: referer.startsWith(`https://${url.hostname}/`)
          ? referer
          : `https://${url.hostname}/`,
      },
    ];
    if (method === "POST")
      requestHeaders.push({
        header: "origin",
        operation: "set",
        value: `https://${url.hostname}`,
      });
    await chrome.declarativeNetRequest.updateSessionRules({
      addRules: [
        {
          id,
          priority: 1,
          action: { type: "modifyHeaders", requestHeaders },
          condition: {
            requestDomains: [url.hostname],
            tabIds: [chrome.tabs.TAB_ID_NONE],
            resourceTypes: ["xmlhttprequest"],
          },
        },
      ],
    });
    try {
      const response = await fetch(url.toString(), {
        method,
        headers,
        body: method === "POST" ? item.body : undefined,
        credentials: "omit",
        cache: "no-store",
        signal: AbortSignal.timeout(20000),
      });
      const text = await response.text();
      responses[item.key] = {
        status: text.length > MAX_BODY_CHARS ? 502 : response.status,
        contentType: response.headers.get("content-type") || undefined,
        retryAfter: response.headers.get("retry-after") || undefined,
        date: response.headers.get("date") || undefined,
        body: text.length > MAX_BODY_CHARS ? "" : text,
      };
      if ([401, 403, 429, 503].includes(response.status)) {
        stopped = "BLOCKED";
        break;
      }
    } catch (_) {
      stopped = "NETWORK";
      break;
    } finally {
      lastByHost.set(url.hostname, Date.now());
      await chrome.declarativeNetRequest
        .updateSessionRules({ removeRuleIds: [id] })
        .catch(() => {});
    }
  }
  return { responses, stopped };
}

// ---------------------------------------------------------------------------------------------
// Avisos: de tempos em tempos a extensão pergunta ao FastBus se apareceu a passagem que a pessoa
// pediu (os alertas da conta deste navegador) e mostra uma notificação do navegador.

const SITES = [
  "https://fastbus-five.vercel.app",
  "http://localhost:3000",
  "http://localhost:3100",
];
const POLL_MINUTES = 15;

function rememberSite(url) {
  try {
    const origin = new URL(url).origin;
    if (SITES.includes(origin)) chrome.storage.local.set({ site: origin });
  } catch (_) {}
}

chrome.runtime.onInstalled.addListener((details) => {
  chrome.alarms.create("fastbus-inbox", {
    periodInMinutes: POLL_MINUTES,
    delayInMinutes: 1,
  });
  if (details.reason === "install") {
    // Só avisa de passagens que aparecerem daqui para a frente.
    chrome.storage.local.set({ cursor: Date.now() });
    chrome.tabs.create({ url: SITES[0] + "/painel" });
  }
});
chrome.runtime.onStartup.addListener(() => {
  chrome.alarms.create("fastbus-inbox", {
    periodInMinutes: POLL_MINUTES,
    delayInMinutes: 1,
  });
});
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "fastbus-inbox") pollInbox();
  if (alarm.name === "fastbus-watch") runWatch();
});

async function pollInbox() {
  const { site = SITES[0], cursor } = await chrome.storage.local.get([
    "site",
    "cursor",
  ]);
  const after = Number.isFinite(cursor) ? cursor : Date.now();
  const path = `/api/extension/inbox?after=${after}`;
  let data;
  try {
    const response = await fetch(site + path, {
      headers: await signedHeaders("GET", path),
      cache: "no-store",
      credentials: "omit",
    });
    // 401: este navegador ainda não entrou no FastBus (a conta nasce ao abrir o site).
    if (!response.ok) return;
    data = await response.json();
  } catch (_) {
    return;
  }
  for (const item of data.notifications || []) {
    const url =
      typeof item.url === "string" && item.url.startsWith("https://")
        ? item.url
        : site + "/painel";
    await chrome.storage.local.set({ ["n:" + item.id]: url });
    chrome.notifications.create(item.id, {
      type: "basic",
      iconUrl: "icons/icon-128.png",
      title: String(item.title || "Passagem encontrada").slice(0, 100),
      message: String(item.message || "").slice(0, 200),
      contextMessage: "FastBus",
      priority: 1,
      buttons: [{ title: "Ver passagem" }],
    });
  }
  if (Number.isFinite(data.cursor))
    await chrome.storage.local.set({ cursor: data.cursor });
}

async function openNotification(id) {
  const { site = SITES[0], ...saved } = await chrome.storage.local.get([
    "site",
    "n:" + id,
  ]);
  await chrome.tabs.create({ url: saved["n:" + id] || site + "/painel" });
  chrome.notifications.clear(id);
}
chrome.notifications.onClicked.addListener(openNotification);
chrome.notifications.onButtonClicked.addListener((id) => openNotification(id));

// ---------------------------------------------------------------------------------------------
// Busca automática: de tempos em tempos a extensão consulta, pelo computador da pessoa, os
// alertas da conta dela. O servidor escolhe a próxima consulta e interpreta as respostas; o
// aviso nasce como qualquer outro e chega pela caixa de avisos acima.

const WATCH_DEFAULTS = {
  enabled: false,
  intervalMinutes: 60,
  perRun: 4,
  quiet: { enabled: false, from: "23:00", to: "07:00" },
};
const INTERVAL_MIN = 15;
const INTERVAL_MAX = 1440;
let watching = false;

async function loadWatch() {
  const { watch, watchState } = await chrome.storage.local.get([
    "watch",
    "watchState",
  ]);
  return {
    settings: {
      ...WATCH_DEFAULTS,
      ...(watch || {}),
      quiet: { ...WATCH_DEFAULTS.quiet, ...((watch && watch.quiet) || {}) },
    },
    state: watchState || {},
  };
}
async function saveState(patch) {
  const { watchState } = await chrome.storage.local.get("watchState");
  await chrome.storage.local.set({
    watchState: { ...(watchState || {}), ...patch },
  });
}
async function watchStatus() {
  const { settings, state } = await loadWatch();
  const alarm = await chrome.alarms.get("fastbus-watch");
  const { site = SITES[0] } = await chrome.storage.local.get("site");
  return {
    settings,
    state: { ...state, running: watching },
    nextRunAt: alarm ? alarm.scheduledTime : null,
    site,
  };
}
const clock = /^([01]\d|2[0-3]):[0-5]\d$/;
async function saveWatch(patch) {
  const { settings } = await loadWatch();
  const next = { ...settings };
  if (patch && typeof patch.enabled === "boolean") next.enabled = patch.enabled;
  if (patch && Number.isFinite(patch.intervalMinutes))
    next.intervalMinutes = Math.min(
      INTERVAL_MAX,
      Math.max(INTERVAL_MIN, Math.round(patch.intervalMinutes)),
    );
  if (patch && Number.isFinite(patch.perRun))
    next.perRun = Math.min(10, Math.max(1, Math.round(patch.perRun)));
  if (patch && patch.quiet) {
    const q = patch.quiet;
    next.quiet = {
      enabled: typeof q.enabled === "boolean" ? q.enabled : next.quiet.enabled,
      from: clock.test(q.from) ? q.from : next.quiet.from,
      to: clock.test(q.to) ? q.to : next.quiet.to,
    };
  }
  await chrome.storage.local.set({ watch: next });
  await scheduleWatch(next);
  return watchStatus();
}
async function scheduleWatch(settings) {
  await chrome.alarms.clear("fastbus-watch");
  if (settings.enabled)
    chrome.alarms.create("fastbus-watch", {
      periodInMinutes: settings.intervalMinutes,
      delayInMinutes: 1,
    });
}
// O alarme sobrevive ao reinício do navegador; se sumiu, recria.
loadWatch().then(async ({ settings }) => {
  if (settings.enabled && !(await chrome.alarms.get("fastbus-watch")))
    scheduleWatch(settings);
});

function inQuietHours(quiet, now = new Date()) {
  if (!quiet.enabled) return false;
  const minutes = (value) =>
    Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
  const current = now.getHours() * 60 + now.getMinutes();
  const from = minutes(quiet.from);
  const to = minutes(quiet.to);
  return from <= to
    ? current >= from && current < to
    : current >= from || current < to;
}

async function watchCall(body) {
  const { site = SITES[0] } = await chrome.storage.local.get("site");
  const path = "/api/extension/watch";
  let response;
  try {
    response = await fetch(site + path, {
      method: "POST",
      headers: {
        ...(await signedHeaders("POST", path)),
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
      cache: "no-store",
      credentials: "omit",
    });
  } catch (_) {
    return { error: "Sem conexão com o FastBus." };
  }
  if (response.status === 401)
    return { error: "Abra o FastBus neste navegador uma vez para entrar." };
  if (!response.ok) return { error: "O FastBus não respondeu agora." };
  return response.json();
}

async function executeTask(task) {
  const ref = { monitorId: task.monitorId, cursor: task.cursor };
  if (task.provider === "ClickBus" && task.clickbus) {
    const seen = await queued(() =>
      searchTrips({
        from: task.clickbus.from,
        to: task.clickbus.to,
        date: task.date,
        benefit: task.benefit !== "any",
      }),
    );
    if (seen.error)
      return { error: seen.error, status: "ClickBus: " + seen.error };
    let answer = await watchCall({ task: ref, trips: seen.trips });
    if (answer.need) {
      const read = await queued(() => readPages({ ids: answer.need }));
      answer = await watchCall({
        task: ref,
        trips: seen.trips,
        pages: read.pages || {},
      });
    }
    return answer;
  }
  const responses = {};
  let blocked = false;
  for (let round = 0; round < 7; round++) {
    const answer = await watchCall({
      task: ref,
      ...(round ? { responses } : {}),
    });
    if (answer.done || answer.error) return answer;
    if (!answer.fetch) return { error: "Resposta inesperada." };
    // Depois de um bloqueio, o servidor só precisa ver a resposta para registrar a pausa.
    if (blocked)
      return {
        done: true,
        blocked: true,
        retryAt: Date.now() + 30 * 60000,
        status: "Fonte pediu uma pausa.",
      };
    const got = await queued(() => fetchRemote({ requests: answer.fetch }));
    if (got.error || !got.responses)
      return { error: got.error || "Falha ao consultar." };
    Object.assign(responses, got.responses);
    if (got.stopped) blocked = true;
  }
  return { error: "Consulta longa demais." };
}

async function runWatch({ manual = false } = {}) {
  if (watching) return;
  watching = true;
  try {
    const { settings, state } = await loadWatch();
    if (!manual) {
      if (!settings.enabled) return;
      if (inQuietHours(settings.quiet)) {
        await saveState({ message: "Em horário de silêncio." });
        return;
      }
      if (state.pausedUntil && state.pausedUntil > Date.now()) return;
    }
    await saveState({ running: true, pausedUntil: null });
    let checked = 0;
    let found = 0;
    let message = "";
    let pausedUntil = null;
    for (let i = 0; i < settings.perRun; i++) {
      const plan = await watchCall({});
      if (plan.error) {
        message = plan.error;
        break;
      }
      if (plan.idle) {
        message = checked
          ? message
          : "Nenhum alerta ativo. Crie um no painel do FastBus.";
        break;
      }
      const result = await executeTask(plan.task);
      if (result.error) {
        message = result.error;
        break;
      }
      checked++;
      if (result.found) found++;
      message = `${plan.task.label}: ${result.status}`;
      if (result.blocked) {
        pausedUntil = result.retryAt || Date.now() + 30 * 60000;
        break;
      }
      if (i + 1 < settings.perRun) await sleep(5000 + Math.random() * 10000);
    }
    await pollInbox();
    await saveState({
      running: false,
      lastRunAt: Date.now(),
      checked,
      found,
      message,
      pausedUntil,
    });
  } finally {
    watching = false;
    saveState({ running: false });
  }
}
