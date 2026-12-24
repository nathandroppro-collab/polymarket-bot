// Orvane dans un navigateur : accès par le lien seulement, travail gardé, marché réel.
//
// node e2e/web.mjs <programme orvane-web>
// ORVANE_E2E_MARKET=1 exige des données réelles et chaque source officielle ; sinon, l'essai
// attend le marché, dit s'il l'a reçu, et une source injoignable n'est pas une erreur.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "@playwright/test";

const program = process.argv[2];
const data = mkdtempSync(join(tmpdir(), "orvane-web-"));

async function start() {
  const server = spawn(program, ["--port", "0", "--donnees", data, "--sans-navigateur"]);
  let text = "";
  const link = await new Promise((resolve, reject) => {
    server.stdout.on("data", (d) => {
      text += d;
      const found = /http:\S+/.exec(text);
      if (found) resolve(found[0]);
    });
    server.stderr.on("data", (d) => (text += d));
    server.on("exit", () => reject(new Error(text)));
  });
  const stop = () =>
    new Promise((resolve) => {
      server.removeAllListeners("exit");
      server.on("exit", resolve);
      server.kill();
    });
  return { link, stop };
}

// ORVANE_E2E_CHANNEL : navigateur déjà installé, comme « msedge ». Sinon, celui de Playwright.
const local = "/opt/pw-browsers/chromium";
const channel = process.env.ORVANE_E2E_CHANNEL;
const browser = await chromium.launch(
  channel ? { channel } : existsSync(local) ? { executablePath: local } : {},
);
let server = await start();
const started = Date.now();
try {
  const { origin } = new URL(server.link);

  // Sans le lien, rien ne sort : ni page, ni fichier, ni donnée.
  for (const path of ["/", "/mark.svg", "/?cle=faux", "/api/load_state"]) {
    const r = await fetch(origin + path);
    assert.equal(r.status, 401, path);
    assert.equal(r.headers.get("set-cookie"), null);
  }
  const post = { method: "POST", headers: { "content-type": "application/json" }, body: "{}" };
  assert.equal((await fetch(`${origin}/api/load_state`, post)).status, 401);
  // Un second programme sur le même dossier refuse de démarrer.
  await assert.rejects(start(), /tourne déjà/);

  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  let page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(server.link);
  assert.equal(page.url(), `${origin}/`, "la clé quitte l'adresse");
  await page.locator(".dv-tab").first().waitFor();
  assert.equal(await page.locator(".test-data").count(), 0);
  const tag = page.locator("[data-panel=GRAPH] .quality");
  const live = await tag
    .filter({ hasText: "LIVE" })
    .waitFor({ timeout: 30_000 })
    .then(
      () => true,
      () => false,
    );
  console.log(live ? "données réelles :" : "marché non reçu :", await tag.textContent());
  // Un relevé que l'utilisateur a téléchargé lui-même : sa source interdit les programmes.
  await page.keyboard.press("Control+k");
  await page.locator(".command input").fill("DECOUVERT");
  await page.keyboard.press("Enter");
  const shorts = page.locator("[data-panel=DECOUVERT]");
  await shorts.getByText("Relevés à télécharger soi-même").waitFor();
  const report =
    "accountingYearMonthNumber|symbolCode|issueName|issuerServicesGroupExchangeCode|" +
    "marketClassCode|currentShortPositionQuantity|previousShortPositionQuantity|" +
    "stockSplitFlag|averageDailyVolumeQuantity|settlementDate\n" +
    "1|AAA|Une société Common Stock|A|NYSE|9000000|6000000||2000000|2026-11-30\n";
  await shorts.getByLabel("Ajouter des fichiers…").setInputFiles({
    ...{ name: "shrt20261130.csv", mimeType: "text/csv", buffer: Buffer.from(report) },
  });
  const given = shorts.locator("tbody tr").first();
  await given.waitFor();
  assert.match(await given.textContent(), /AAA.*Une société.*\+50,0/);
  await page.keyboard.press("Control+w");
  if (process.env.ORVANE_E2E_MARKET) {
    assert.ok(live, "La source devait être joignable");
    // Une paire ouverte à la demande, ici un jeton d'action.
    await page.keyboard.press("Control+k");
    await page.locator(".command input").fill("NVDA GRAPH 5m");
    // Le nom vient de la liste des paires, demandée à l'ouverture.
    await page.locator(".command li", { hasText: "NVDA GRAPH 5m" }).waitFor({ timeout: 30_000 });
    await page.keyboard.press("Enter");
    const share = page.locator("[data-panel=GRAPH] .quality").filter({ hasText: "bStock" });
    await share.filter({ hasText: "LIVE" }).waitFor({ timeout: 30_000 });
    console.log("à la demande :", await share.textContent());
    await page.keyboard.press("Control+w");
    // Un contrat perpétuel de chaque autre bourse, par son nom courant.
    for (const [line, venue] of [
      ["OR GRAPH 5m", "OKX"],
      ["SP500 GRAPH 5m", "Hyperliquid"],
    ]) {
      await page.keyboard.press("Control+k");
      await page.locator(".command input").fill(line);
      await page.keyboard.press("Enter");
      const contract = page.locator("[data-panel=GRAPH] .quality").filter({ hasText: venue });
      await contract.filter({ hasText: "LIVE" }).waitFor({ timeout: 30_000 });
      console.log(`${line} :`, await contract.textContent());
      await page.keyboard.press("Control+w");
    }
    await page.keyboard.press("Control+k");
    await page.locator(".command input").fill("LIQUID");
    await page.keyboard.press("Enter");
    const liquid = page.locator("[data-panel=LIQUID] .quality");
    await liquid.filter({ hasText: "LIVE" }).waitFor({ timeout: 30_000 });
    await page.keyboard.press("Control+w");
    // Toutes les paires à la fois.
    await page.keyboard.press("Control+k");
    await page.locator(".command input").fill("LISTE");
    await page.keyboard.press("Enter");
    const list = page.locator("[data-panel=LISTE]");
    await list.locator(".quality").filter({ hasText: "LIVE" }).waitFor({ timeout: 30_000 });
    assert.match(await list.locator("tbody tr").first().textContent(), /BTC.*\d/);
    await page.keyboard.press("Control+w");
    // Les options viennent d'une autre bourse, Deribit.
    await page.keyboard.press("Control+k");
    await page.locator(".command input").fill("OPTIONS");
    await page.keyboard.press("Enter");
    const chain = page.locator("[data-panel=OPTIONS]");
    const row = chain.locator("tbody tr").nth(5);
    await row.waitFor({ timeout: 30_000 });
    assert.match(await chain.textContent(), /Deribit/);
    assert.match(await row.textContent(), /\d/);
    await page.keyboard.press("Control+w");
    // Les ordres cachés sont une estimation, et le disent ; il peut n'y en avoir aucun.
    await page.keyboard.press("Control+k");
    await page.locator(".command input").fill("BTC ICEBERG");
    await page.keyboard.press("Enter");
    const hidden = page.locator("[data-panel=ICEBERG] .quality", { hasText: "ESTIMÉ" });
    await hidden.waitFor({ timeout: 30_000 });
    console.log("ordres cachés :", await hidden.textContent());
    await page.keyboard.press("Control+w");
    // Les statistiques viennent des organismes officiels, avec leur date.
    await page.keyboard.press("Control+k");
    await page.locator(".command input").fill("PAYS France");
    await page.keyboard.press("Enter");
    const country = page.locator("[data-panel=PAYS]");
    await country.locator("dd").first().waitFor({ timeout: 60_000 });
    assert.match(await country.textContent(), /Banque mondiale/);
    assert.match(await country.locator("dd").first().textContent(), /\d/);
    console.log("statistiques :", await country.locator(".origins .quality").first().textContent());
    await page.keyboard.press("Control+w");
    // Chaque organisme répond à au moins un écran. Le BLS est laissé de côté : il n'accepte que
    // 25 demandes par jour et par adresse.
    const asked = {
      FX: "Fed H.10",
      COT: "CFTC",
      LIQUIDITE: "Fed H.4.1",
      ADJUDICATIONS: "Fiscal Data",
      ENDETTEMENT: "BRI, crédit",
      CAL: "Fed, agenda",
      DISCOURS: "Fed, discours",
      PREVISIONS: "Polymarket",
      SAISON: "Binance, clôtures",
      CRYPTO: "OKX, statistiques",
      BASE: "Deribit",
      ARBITRAGE: "Coinbase",
      AGREGE: "Kraken",
      ENERGIE: "CFTC",
      ONCHAIN: "Coin Metrics",
      STABLES: "DefiLlama, stablecoins",
      DEFI: "DefiLlama, dépôts",
      SENTIMENT: "alternative.me",
      VIX: "Cboe",
      STOCKS: "EIA, pétrole",
      ELECTRICITE: "Energy-Charts.info, prix",
      SOUVERAINS: "Banques centrales et ministères",
      METEO: "NOAA, Open-Meteo",
      AGRI: "USDA, PSD",
      CONSENSUS: "Fed, projections",
      ACTU: "Annonces officielles",
      "FUND KO": "SEC, EDGAR",
      SECTORIEL: "SEC, EDGAR",
      CALRES: "SEC, EDGAR",
    };
    // Un organisme en panne se met de côté à la main, et l'essai le dit.
    const aside = (process.env.ORVANE_E2E_SANS ?? "").split(",");
    for (const [code, source] of Object.entries(asked)) {
      if (aside.includes(code)) {
        console.log(`${code} : LAISSÉ DE CÔTÉ, ${source}`);
        continue;
      }
      await page.keyboard.press("Control+k");
      await page.locator(".command input").fill(code);
      await page.keyboard.press("Enter");
      const desk = page.locator(`[data-panel=${code.split(" ")[0]}]`);
      // Une étiquette « estimé » peut citer la source sans donner d'heure de lecture.
      const named = desk.locator(".origins .quality").filter({ hasText: source });
      const origin = named.filter({ hasText: "lu à" }).first();
      await origin.waitFor({ timeout: 60_000 });
      const said = await origin.textContent();
      assert.doesNotMatch(said, /INTERROMPU/, code);
      const cell = desk
        .locator("tbody td, tbody th, .figures dd")
        .filter({ hasText: /\d/ })
        .first();
      await cell.waitFor({ timeout: 10_000 });
      console.log(`${code} :`, said);
      await page.keyboard.press("Control+w");
    }
  }

  if (live) {
    // Une alerte déjà vraie se déclenche dans le moteur, et l'avis arrive dans la page.
    await page.keyboard.press("Control+k");
    await page.locator(".command input").fill("ALERTES");
    await page.keyboard.press("Enter");
    const alerts = page.locator("[data-panel=ALERTES]");
    await alerts.locator(".rule small").waitFor();
    await alerts.getByLabel("Seuil").fill("1");
    await alerts.getByLabel("Nom de l'alerte").fill("Essai complet");
    const asked = Date.now();
    await alerts.getByRole("button", { name: "Créer l'alerte" }).click();
    const notice = page.locator(".notice", { hasText: "Essai complet" });
    await notice.waitFor({ timeout: 10_000 });
    console.log("alerte :", await notice.locator("p").textContent(), `${Date.now() - asked} ms`);
    await page.keyboard.press("Control+w");
    // Un achat simulé s'exécute contre le vrai carnet, puis se ferme.
    await page.keyboard.press("Control+k");
    await page.locator(".command input").fill("BTC TICKET");
    await page.keyboard.press("Enter");
    const ticket = page.locator("[data-panel=TICKET]");
    await ticket.locator(".order-send:enabled").click({ timeout: 15_000 });
    const held = ticket.locator("tr[data-symbol=BTCUSDT]");
    await held.waitFor();
    console.log("achat simulé :", (await held.textContent()).slice(0, 60));
    await held.getByRole("button", { name: "Fermer 100 % BTC" }).click();
    await held.waitFor({ state: "detached" });
    await page.keyboard.press("Control+w");
  }

  // Une fenêtre ouverte se retrouve après un redémarrage du serveur.
  await page.keyboard.press("Control+k");
  await page.locator(".command input").fill("KELLY");
  await page.keyboard.press("Enter");
  await page.locator("[data-panel=KELLY]").waitFor();
  // Un replay demande au moins dix secondes. Windows arrête le programme net : seul ce qui est
  // déjà écrit, chaque minute, y survit.
  const least = process.platform === "win32" ? 75_000 : 20_000;
  await page.waitForTimeout(Math.max(1000, started + least - Date.now()));
  await page.close();
  await server.stop();
  server = await start();
  page = await context.newPage();
  await page.goto(server.link);
  await page.locator("[data-panel=KELLY]").waitFor();
  if (live) {
    // L'alerte et son déclenchement aussi, sans prévenir une seconde fois.
    await page.keyboard.press("Control+k");
    await page.locator(".command input").fill("ALERTES");
    await page.keyboard.press("Enter");
    const alerts = page.locator("[data-panel=ALERTES]");
    await alerts.locator(".alerts tbody tr", { hasText: "Déclenchée" }).waitFor();
    assert.equal(await alerts.locator("tr.choice", { hasText: "Essai complet" }).count(), 1);
    assert.equal(await page.locator(".notice").count(), 0);
    await page.keyboard.press("Control+k");
    await page.locator(".command input").fill("BTC TICKET");
    await page.keyboard.press("Enter");
    const ticket = page.locator("[data-panel=TICKET]");
    await ticket.getByRole("tab", { name: "Trades finis" }).click();
    await ticket.locator("tbody tr", { hasText: "BTC" }).waitFor();
    // Ce qui vient d'être enregistré se rejoue, sur toute la page.
    await page.keyboard.press("Control+k");
    await page.locator(".command input").fill("REPLAY");
    await page.keyboard.press("Enter");
    const replay = page.locator("[data-panel=REPLAY]");
    await replay.locator("tbody tr").first().click({ timeout: 15_000 });
    const clock = replay.locator(".transport time[data-loading=false]");
    await clock.waitFor({ timeout: 30_000 });
    const at = await clock.textContent();
    await replay.getByRole("button", { name: "+1 s" }).click();
    await replay.locator(".transport time").filter({ hasNotText: at }).waitFor();
    console.log("replay :", at, "→", await clock.textContent());
    await replay.getByRole("button", { name: "Afficher sur toute la page" }).click();
    await page.locator(".dv-tab", { hasText: "· Graphique" }).click();
    // Une première minute incomplète s'annonce « INTERROMPU » ; le carnet, lui, est exact.
    const graph = page.locator("[data-panel=GRAPH] .quality", { hasText: "enregistrement" });
    await graph.filter({ hasText: /REPLAY|INTERROMPU/ }).waitFor({ timeout: 15_000 });
    console.log("graphique rejoué :", await graph.textContent());
    await page.keyboard.press("Control+k");
    await page.locator(".command input").fill("DOM");
    await page.keyboard.press("Enter");
    const book = page.locator("[data-panel=DOM] .quality").filter({ hasText: "REPLAY" });
    await book.waitFor({ timeout: 15_000 });
    console.log("carnet rejoué :", await book.textContent());
    if (process.env.ORVANE_E2E_MARKET) {
      // Les options ont été notées dès l'ouverture.
      await page.keyboard.press("Control+k");
      await page.locator(".command input").fill("OPTIONS");
      await page.keyboard.press("Enter");
      const chain = page.locator("[data-panel=OPTIONS]");
      await chain.getByLabel("Sous-jacent").selectOption({ label: "REPLAY BTC" });
      await chain.locator("tbody tr").nth(5).waitFor({ timeout: 15_000 });
      const tag = chain.locator(".quality").first();
      assert.match(await tag.textContent(), /REPLAY · enregistrement Deribit/);
      console.log("options rejouées :", await tag.textContent());
    }
  }
  assert.deepEqual(errors, []);
  if (process.env.ORVANE_E2E_CAPTURE) {
    await page.waitForTimeout(3000);
    await page.screenshot({ path: process.env.ORVANE_E2E_CAPTURE });
  }
  console.log("Orvane dans un navigateur : réussi");
} catch (e) {
  const shown = browser.contexts()[0]?.pages().at(-1);
  const said = await shown?.locator(".quality, .missing").allTextContents();
  console.log("à l'écran au moment de l'échec :", said?.filter(Boolean).join(" | "));
  throw e;
} finally {
  await server.stop();
  await browser.close();
  rmSync(data, { recursive: true, force: true });
}
