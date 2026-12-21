// Laisse tourner l'application installée avec quatre graphiques, un carnet et un tape
// sur le marché réel, et relève ses mesures. Linux seulement.
// Usage, dans un écran virtuel avec openbox :
//   node endurance.mjs <programme> <minutes> <dossier de données>
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { connect } from "./webkit.mjs";

const [binary, minutes, data] = process.argv.slice(2);
if (!data) throw new Error("Usage : node endurance.mjs <programme> <minutes> <dossier>");
const app = await connect(binary, { ...process.env, ORVANE_DATA_DIR: data });
const command = async (line) => {
  await app.keys([["Control"], "k"]);
  await sleep(300);
  await app.keys(...[...line].map((c) => [[], c]), [[], "Enter"]);
  await sleep(500);
};
/** Mémoire de l'application et de sa webview, en Mio. */
const memory = () =>
  execFileSync("ps", ["-eo", "rss,comm"], { encoding: "utf8" })
    .split("\n")
    .filter((l) => /orvane|WebKitWebProces|WebKitNetworkPr/.test(l))
    .reduce((sum, l) => sum + Number.parseInt(l, 10) / 1024, 0);

try {
  await app.open();
  await sleep(5000);
  // Chaque graphique est détaché dans sa propre colonne pour rester visible.
  for (const line of ["btc graph 5m", "eth graph 1m", "eth graph 15m"]) {
    await command(line);
    await app.keys([["Alt", "Shift"], "ArrowLeft"]);
    await sleep(500);
  }
  await command("diag");
  await app.js(`([...document.querySelectorAll("[data-panel=DIAG] button")][0].click(), true)`);
  const visible = await app.js(
    `[...document.querySelectorAll(".market canvas")].filter(c => c.clientWidth > 0).length`,
  );
  console.log(`canevas visibles : ${visible}`);
  const start = Date.now();
  const end = start + Number(minutes) * 60_000;
  const step = Math.min(300_000, (end - start) / 3);
  while (Date.now() < end) {
    await sleep(step);
    const rows = await app.js(
      `[...document.querySelectorAll("[data-panel=DIAG] tr")].map(r => [...r.cells].map(c => c.textContent).join(" : "))`,
    );
    const s = await app.js(
      `window.__TAURI_INTERNALS__.invoke("market_status").then(s => ({ e: s.events, i: s.interruptions, t: s.lostTrades, b: s.lostBookUpdates, w: s.recording.lost, q: s.queueMax, c: s.connection }))`,
    );
    console.log(
      `${Math.round((Date.now() - start) / 60_000)} min, mémoire totale ${Math.round(memory())} Mio, ${JSON.stringify(s)}`,
    );
    for (const r of rows.filter((r) => /médiane|Mémoire/.test(r))) console.log(`   ${r}`);
  }
  writeFileSync(join(data, "fin.png"), await app.screenshot());
} finally {
  await app.close();
  await app.stop();
}
