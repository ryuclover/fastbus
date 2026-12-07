// Abre um Chromium separado já com a extensão carregada (o Chrome comum, a partir da versão 137,
// ignora extensões carregadas por linha de comando). Perfil próprio em data/ext-browser.
import { chromium } from "playwright-core";
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import os from "node:os";

const extension = path.resolve("extension/fastbus-clickbus");
const site = process.argv[2] || "https://fastbus-five.vercel.app";
function chromiumPath() {
  if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH;
  const root = path.join(
    process.env.LOCALAPPDATA || path.join(os.homedir(), ".cache"),
    "ms-playwright",
  );
  if (!existsSync(root)) return undefined;
  const folder = readdirSync(root)
    .filter((n) => /^chromium-\d+$/.test(n))
    .sort()
    .pop();
  const exe = folder && path.join(root, folder, "chrome-win64", "chrome.exe");
  return exe && existsSync(exe) ? exe : undefined;
}
const context = await chromium.launchPersistentContext(
  path.resolve("data/ext-browser"),
  {
    headless: false,
    executablePath: chromiumPath(),
    viewport: null,
    args: [
      `--disable-extensions-except=${extension}`,
      `--load-extension=${extension}`,
    ],
  },
);
await (context.pages()[0] ?? (await context.newPage())).goto(site);
console.log("Navegador aberto com a extensão. Feche a janela para encerrar.");
await new Promise((resolve) => context.on("close", resolve));
