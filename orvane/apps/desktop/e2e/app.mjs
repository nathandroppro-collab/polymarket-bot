// Test de bout en bout sur l'application compilée, sans simulation :
// ouverture, arrêt brutal, restauration, mesure, fermeture normale.
// Usage : node app.mjs [chemin du programme]
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const windows = process.platform === "win32";
const binary = resolve(
  process.argv[2] ??
    join(import.meta.dirname, "../../../target/release", windows ? "orvane.exe" : "orvane"),
);
if (!existsSync(binary)) throw new Error(`Programme introuvable : ${binary}`);

const data = mkdtempSync(join(tmpdir(), "orvane-e2e-"));
const captures = join(import.meta.dirname, "../e2e-captures");
mkdirSync(captures, { recursive: true });

const env = { ...process.env, ORVANE_DATA_DIR: data };
const { connect } = windows ? await import("./webview2.mjs") : await import("./webkit.mjs");
const app = await connect(binary, env);
const { js, keys } = app;
const tabs = () => js(`[...document.querySelectorAll(".dv-tab")].map(t => t.textContent).sort()`);

async function until(what, check, ms = 15000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try {
      last = await check();
      if (last) return last;
    } catch (e) {
      last = e;
    }
    await sleep(100);
  }
  throw new Error(`Délai dépassé : ${what} (dernier état : ${last})`);
}
async function same(what, read, expected) {
  let seen;
  await until(what, async () => {
    seen = JSON.stringify(await read());
    return seen === JSON.stringify(expected);
  }).catch((e) => {
    throw new Error(`${e.message}\n  attendu ${JSON.stringify(expected)}\n  obtenu  ${seen}`);
  });
  console.log(`  ok  ${what}`);
}

async function open() {
  const start = performance.now();
  await until("ouverture", () => app.open());
  await until("premier affichage", async () => (await tabs()).length > 0);
  return performance.now() - start;
}
const pid = () =>
  js(`window.__TAURI_INTERNALS__.invoke("diagnostics").then(d => d.processId, String)`);
/** Frappe directe : le premier caractère ouvre la barre. */
async function command(line) {
  await keys(...[...line].map((c) => [[], c]));
  await until("texte saisi", () =>
    js(`document.querySelector(".command input")?.value.toLowerCase() === arguments[0]`, line),
  );
  await keys([[], "Enter"]);
  await until("barre fermée", () => js(`!document.querySelector(".command")`));
}
const saved = () =>
  until("enregistrement", () => js(`!!document.querySelector("footer [data-save=saved]")`));
async function capture(name) {
  writeFileSync(join(captures, `${name}.png`), await app.screenshot());
}
function alive(id) {
  try {
    process.kill(id, 0);
    return true;
  } catch {
    return false;
  }
}

let failed = false;
try {
  console.log("1. Premier lancement");
  console.log(`      ouverture vue du pilote : ${Math.round(await open())} ms`);
  await same("trois panneaux d'origine", tabs, ["Aide", "Diagnostic", "Sources de données"]);
  await command("espace or");
  await same(
    "nouvel espace actif",
    () => js(`document.querySelector("nav [aria-current]").textContent`),
    "or",
  );
  await command("espaces");
  await command("theme");
  await command("diag");
  await keys([["Control"], "w"]);
  const expected = ["Aide", "Espaces de travail", "Sources de données"];
  await same("disposition modifiée", tabs, expected);
  await saved();
  await sleep(500);
  await capture("avant-arret");

  console.log("2. Arrêt brutal du processus, puis relance");
  const first = await pid();
  if (!Number.isInteger(first)) throw new Error(`Processus inconnu : ${first}`);
  process.kill(first, "SIGKILL");
  await until("processus arrêté", () => !alive(first));
  await app.close();
  await sleep(1000);
  await open();
  await same("panneaux restaurés", tabs, expected);
  await same(
    "espace restauré",
    () => js(`document.querySelector("nav [aria-current]").textContent`),
    "or",
  );
  await same("thème restauré", () => js(`document.documentElement.dataset.theme`), "light");
  await capture("apres-arret");

  console.log("3. Diagnostic");
  await command("diag");
  await js(`(document.querySelector("[data-panel=DIAG] button").click(), true)`);
  await until(
    "mesure",
    () => js(`document.querySelector("[data-run]").dataset.run === "done"`),
    30000,
  );
  const rows = await js(
    `[...document.querySelectorAll("[data-panel=DIAG] tr")].map(r => [...r.cells].map(c => c.textContent).join(" : "))`,
  );
  for (const row of rows) console.log(`      ${row}`);
  await capture("diagnostic");

  console.log("4. Fermeture normale, juste après une modification");
  const second = await pid();
  await command("fermer");
  if (windows) {
    spawnSync("taskkill", ["/PID", String(second)], { stdio: "inherit" });
  } else {
    // wmctrl demande une fermeture polie au gestionnaire de fenêtres.
    spawnSync("wmctrl", ["-F", "-c", "Orvane"], { stdio: "inherit" });
  }
  await until("fenêtre fermée", () => !alive(second));
  await app.close();
  await sleep(1000);
  await open();
  await same("dernière modification conservée", tabs, expected);
  await app.close();
  console.log("Tout est validé.");
} catch (e) {
  failed = true;
  console.error(e);
  await capture("echec").catch(() => undefined);
  await app.close();
} finally {
  await app.stop();
  await sleep(300);
  rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
process.exit(failed ? 1 : 0);
