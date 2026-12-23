// Test de bout en bout sur l'application compilée, sans simulation :
// ouverture, arrêt brutal, restauration, mesure, fermeture normale.
// Usage : node app.mjs [chemin du programme]
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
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
let app = await connect(binary, env);
const js = (...args) => app.js(...args);
const keys = (...strokes) => app.keys(...strokes);
const tabs = () => js(`[...document.querySelectorAll(".dv-tab")].map(t => t.textContent).sort()`);

const legs = () =>
  js(`document.querySelectorAll("[data-panel=STRAT] .scroll.fixed tbody tr").length`);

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
  // Le tout premier lancement de WebView2 a pris 7,5 s sur une machine de GitHub.
  await until("ouverture", () => app.open(), 60000);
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

const MARKET = [
  "BTC 1m · Delta cumulé",
  "BTC 1m · Graphique",
  "BTC · Carnet d'ordres",
  "BTC · Heatmap de liquidité",
  "BTC · Transactions",
];
const qualities = () =>
  js(`[...document.querySelectorAll(".market")].map(m =>
    m.querySelector(".quality").dataset.quality + (m.querySelector(".missing strong") ? " non connectée" : ""))`);

const connection = () =>
  js(`document.querySelector("footer [data-connection]").dataset.connection`);

/** Soit les quatre panneaux visibles sont en direct, soit ils disent qu'ils ne le sont pas. */
async function market() {
  let seen = [];
  const all = (q) => seen.length === 4 && seen.every((s) => s === q);
  await until(
    "état du marché",
    async () => {
      seen = await qualities();
      // « Non connectée » s'affiche aussi pendant la connexion : seul un échec compte.
      return all("live") || (all("none non connectée") && (await connection()) === "interrupted");
    },
    60000,
  );
  console.log(`  ok  marché : ${seen.join(", ")}`);
  if (!all("live")) {
    if (process.env.ORVANE_E2E_MARKET) throw new Error("La source devait être joignable");
    return false;
  }
  await sleep(3000);
  await capture("marche");
  return true;
}
/** Vrai dès que le moteur a reçu une transaction : la vue dépasse alors son en-tête. */
const traded = (symbol) =>
  js(
    `window.__TAURI_INTERNALS__.invoke("market_frame", { views: [{ kind: "tape", symbol: arguments[0], after: 0 }] })
      .then(b => new Float64Array(b)[3] > 3)`,
    symbol,
  );
const recorded = () =>
  existsSync(join(data, "marche"))
    ? readdirSync(join(data, "marche"), { recursive: true }).filter((f) => f.endsWith(".parquet"))
    : [];

let failed = false;
try {
  console.log("1. Premier lancement");
  console.log(`      ouverture vue du pilote : ${Math.round(await open())} ms`);
  await same("panneaux d'origine", tabs, [
    "Aide",
    ...MARKET,
    "Diagnostic",
    "Globe",
    "Sources de données",
  ]);
  const online = await market();
  if (process.env.ORVANE_E2E_MARKET) {
    // Statistiques officielles : la courbe des taux vient de deux organismes.
    await command("taux");
    const shown = () => js(`document.querySelector("[data-panel=TAUX]")?.textContent ?? ""`);
    await until(
      "courbe des taux",
      async () => /Trésor américain, le \d/.test(await shown()),
      60000,
    );
    const origins = await js(
      `[...document.querySelectorAll("[data-panel=TAUX] .origins .quality")].map(e => e.textContent)`,
    );
    if (origins.length !== 2 || origins.some((o) => !o.startsWith("FIN DE JOUR")))
      throw new Error(`Origine des taux : ${origins}`);
    console.log(`  ok  taux officiels : ${origins.join(" ; ")}`);
    await capture("taux");
    await keys([["Control"], "w"]);
  }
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
  const expected = ["Aide", ...MARKET, "Espaces de travail", "Globe", "Sources de données"];
  await same("disposition modifiée", tabs, expected);
  await command("strat");
  await same("jambes d'origine", legs, 2);
  await js(`([...document.querySelectorAll("[data-panel=STRAT] button")]
    .find(b => b.textContent === "Ajouter une jambe").click(), true)`);
  await same("jambe ajoutée", legs, 3);
  await keys([["Control"], "w"]);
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
  await command("strat");
  await same("document de l'utilisateur restauré", legs, 3);
  await keys([["Control"], "w"]);

  console.log("3. Diagnostic");
  await command("diag");
  await js(`([...document.querySelectorAll("[data-panel=DIAG] button")].at(-1).click(), true)`);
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
  // ETH reste parfois plusieurs secondes sans transaction : sans elle, aucun fichier.
  if (online)
    for (const symbol of ["BTCUSDT", "ETHUSDT"])
      await until(`transaction ${symbol}`, () => traded(symbol), 60000);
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
  if (online) {
    const files = recorded().map((f) => /symbol=(\w+).*[\\/](\w+)-\d+/.exec(f).slice(1).join(" "));
    const wanted = ["BTCUSDT book", "BTCUSDT trades", "ETHUSDT book", "ETHUSDT trades"];
    for (const w of wanted) if (!files.includes(w)) throw new Error(`Enregistrement absent : ${w}`);
    console.log(`  ok  enregistrement écrit à la fermeture : ${files.length} fichiers`);
  }
  // Une instance encore ouverte ferait quitter la suivante, et le pilote attendrait sans fin.
  const third = await pid();
  await app.close();
  await until("troisième processus arrêté", () => !alive(third));

  console.log("5. Sans réseau");
  await app.stop();
  await sleep(1000);
  // Un relais inexistant : toute connexion est refusée.
  const nowhere = "http://127.0.0.1:9";
  app = await connect(binary, { ...env, HTTPS_PROXY: nowhere, https_proxy: nowhere });
  await open();
  // Au départ, l'état est le même avec du réseau : il doit durer.
  await sleep(5000);
  await same("la coupure est affichée", connection, "interrupted");
  await same("aucune donnée inventée", qualities, Array(3).fill("none non connectée"));
  await capture("sans-reseau");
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
