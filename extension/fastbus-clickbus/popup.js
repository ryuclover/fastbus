const $ = (id) => document.getElementById(id);
const send = (action, payload) =>
  chrome.runtime.sendMessage({ action, payload });
const PRESETS = ["15", "30", "60", "120", "240", "360", "720", "1440"];
let view;

const when = (time) =>
  new Date(time).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });

function render(data) {
  view = data;
  const { settings, state, nextRunAt } = data;
  $("enabled").checked = settings.enabled;
  $("options").hidden = !settings.enabled;
  const preset = PRESETS.includes(String(settings.intervalMinutes));
  $("interval").value = preset ? String(settings.intervalMinutes) : "custom";
  $("customRow").hidden = preset;
  $("custom").value = settings.intervalMinutes;
  $("perRun").value = String(settings.perRun);
  $("quiet").checked = settings.quiet.enabled;
  $("from").value = settings.quiet.from;
  $("to").value = settings.quiet.to;
  $("quietTimes").hidden = !settings.quiet.enabled;
  $("last").textContent = state.running
    ? "Procurando agora…"
    : state.lastRunAt
      ? `Última rodada: ${when(state.lastRunAt)}. ${state.checked || 0} consulta(s), ${state.found || 0} aviso(s). ${state.message || ""}`
      : "Ainda não procurou.";
  $("next").textContent =
    settings.enabled && nextRunAt
      ? `Próxima rodada: ${when(nextRunAt)}.${state.pausedUntil && state.pausedUntil > Date.now() ? ` Em pausa até ${when(state.pausedUntil)}.` : ""}`
      : "";
  $("now").disabled = !!state.running;
}
async function change(patch) {
  const data = await send("watch-set", patch);
  if (!data.error) render(data);
}
$("enabled").addEventListener("change", (e) =>
  change({ enabled: e.target.checked }),
);
$("interval").addEventListener("change", (e) => {
  if (e.target.value === "custom") {
    $("customRow").hidden = false;
    return;
  }
  change({ intervalMinutes: Number(e.target.value) });
});
$("custom").addEventListener("change", (e) =>
  change({ intervalMinutes: Number(e.target.value) }),
);
$("perRun").addEventListener("change", (e) =>
  change({ perRun: Number(e.target.value) }),
);
const quiet = () =>
  change({
    quiet: {
      enabled: $("quiet").checked,
      from: $("from").value,
      to: $("to").value,
    },
  });
$("quiet").addEventListener("change", quiet);
$("from").addEventListener("change", quiet);
$("to").addEventListener("change", quiet);
$("now").addEventListener("click", async () => {
  $("now").disabled = true;
  $("last").textContent = "Procurando agora…";
  const data = await send("watch-run");
  if (!data.error) render(data);
});
$("panel").addEventListener("click", () =>
  chrome.tabs.create({ url: view.site + "/painel" }),
);
send("watch-get").then(render);
setInterval(() => send("watch-get").then(render), 4000);
