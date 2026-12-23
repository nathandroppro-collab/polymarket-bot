import { expect, test, type Page } from "@playwright/test";

const tab = (page: Page, name: string) => page.locator(".dv-tab", { hasText: name });
const panel = (page: Page, code: string) => page.locator(`[data-panel=${code}]`);
const command = async (page: Page, line: string) => {
  await page.keyboard.press("Control+k");
  await page.locator(".command input").fill(line);
  await page.keyboard.press("Enter");
};
const open = async (page: Page) => {
  await page.goto("/?donnees-de-test");
  await expect(page.locator(".dv-tab").first()).toBeVisible();
};
/** Lignes d'un tableau, sans espaces insécables. */
const rows = async (page: Page, code: string, title: string) => {
  const section = panel(page, code).locator("section", {
    has: page.locator("h3", { hasText: title }),
  });
  return (await section.locator("tbody tr").allInnerTexts()).map((t) =>
    t.replaceAll(/[\u00a0\u202f]/g, " ").split(/\s*\t\s*/),
  );
};
const number = (text: string) => Number(text.replace(/[ %]/g, "").replace(",", "."));

test("la recherche ouvre n'importe quelle paire, et le groupe suit", async ({ page }) => {
  await open(page);
  await panel(page, "GRAPH").getByLabel("Symbole").click();
  const finder = page.getByRole("dialog", { name: "Choisir une paire" });
  await expect(finder.getByRole("option").first()).toContainText("BTC");
  await finder.getByLabel("Chercher une paire").fill("nvid");
  // Le jeton de Binance et un contrat par bourse ; le filtre garde celui que l'on veut.
  await expect(finder.getByRole("option")).toHaveCount(3);
  for (const venue of ["Binance", "OKX", "Hyperliquid"])
    await expect(finder.getByRole("option").filter({ hasText: venue })).toContainText("NVIDIA");
  await finder.getByRole("button", { name: "Binance" }).click();
  await expect(finder.getByRole("option")).toHaveCount(1);
  await finder.getByLabel("Chercher une paire").focus();
  await page.keyboard.press("Enter");
  await expect(finder).toHaveCount(0);
  for (const name of ["NVDA 1m · Graphique", "NVDA · Carnet", "NVDA · Transactions"])
    await expect(tab(page, name)).toBeVisible();
  await expect(panel(page, "GRAPH").locator(".quality")).toContainText("bStock");

  // Les catégories, puis la fermeture sans choisir.
  await panel(page, "DOM").getByLabel("Symbole").click();
  await finder.getByRole("button", { name: "Matières" }).click();
  const goods = finder.getByRole("option");
  for (const name of ["Or", "Argent", "Pétrole WTI"])
    await expect(goods.filter({ hasText: name }).first()).toBeVisible();
  await expect(goods.filter({ hasText: /BTC|NVIDIA/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(finder).toHaveCount(0);
  await expect(tab(page, "NVDA · Carnet")).toBeVisible();

  // Un code seul ouvre son graphique ; un nom inconnu n'ouvre rien.
  await command(page, "SOL 5m");
  await expect(tab(page, "SOL 5m · Graphique")).toBeVisible();
  await command(page, "ZZZZ");
  await expect(page.locator(".command")).toContainText("ZZZZ");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);
  await page.reload();
  await expect(tab(page, "SOL 5m · Graphique")).toBeVisible();
});

test("une fonction passe avant la cryptomonnaie qui porte son nom", async ({ page }) => {
  await open(page);
  // FLUX et FLOW sont aussi des paires de Binance.
  await command(page, "flux");
  await expect(panel(page, "FLUX")).toBeVisible();
  await page.keyboard.press("Control+k");
  const options = page.locator(".command [role=option]");
  await page.locator(".command input").fill("FLUX");
  await expect(options.first()).toContainText("Flux d'options");
  await expect(options.nth(1)).toContainText("FLUX GRAPH");
  await options.nth(1).click();
  await expect(tab(page, "FLUX 1m · Graphique")).toBeVisible();
  await command(page, "FLOW 15m");
  await expect(tab(page, "BTC 15m · Footprint")).toBeVisible();
  await command(page, "FLOW FLOW");
  await expect(tab(page, "FLOW 1m · Footprint")).toBeVisible();
});

test("liste de surveillance : créer, remplir, piloter les panneaux, garder", async ({ page }) => {
  await open(page);
  await page.getByRole("navigation").getByText("Marchés", { exact: true }).click();
  const list = panel(page, "LISTE");
  await expect(list.locator("tbody tr").first()).toContainText("BTC");
  await list.locator("tbody tr", { hasText: "Tesla" }).click();
  await expect(tab(page, "TSLA 1m · Graphique")).toBeVisible();
  await expect(tab(page, "TSLA · Carnet")).toBeVisible();

  await list.getByRole("button", { name: "Nouvelle liste" }).click();
  await list.getByLabel("Nom de la liste").fill("Or et pétrole");
  await page.keyboard.press("Enter");
  await expect(list.locator("tbody tr")).toHaveCount(0);
  await list.getByRole("button", { name: "Ajouter une paire" }).click();
  const finder = page.getByRole("dialog", { name: "Choisir une paire" });
  // Reste ouverte pour en ajouter plusieurs.
  for (const code of ["PAXG", "ETH", "PAXG"]) {
    await finder.getByLabel("Chercher une paire").fill(code);
    await finder.getByRole("option").first().click();
  }
  await page.keyboard.press("Escape");
  await expect(list.locator("tbody tr")).toHaveCount(2);
  await page.waitForTimeout(400);
  await page.reload();
  await expect(list.locator("tbody tr")).toHaveCount(2);

  // Supprimer demande une confirmation.
  await list.getByRole("button", { name: "Supprimer la liste" }).click();
  await expect(list.locator("tbody tr")).toHaveCount(2);
  await list.getByRole("button", { name: "Confirmer la suppression" }).click();
  await expect(list.getByRole("group", { name: "Listes" })).not.toContainText("Or et pétrole");
  await expect(list.locator("tbody tr").first()).toContainText("BTC");
});

test("classements, carte et recherche se trient et se filtrent juste", async ({ page }) => {
  await open(page);
  await command(page, "ACTIFS");
  await expect(panel(page, "ACTIFS").locator("tbody tr").first()).toBeVisible();
  for (const [title, sign] of [
    ["Plus fortes hausses", 1],
    ["Plus fortes baisses", -1],
  ] as const) {
    const moves = (await rows(page, "ACTIFS", title)).map((r) => number(r[2]!) * sign);
    expect(moves.length).toBeGreaterThan(2);
    expect(Math.min(...moves)).toBeGreaterThan(-0.005);
    expect(moves).toEqual([...moves].sort((a, b) => b - a));
  }
  await panel(page, "ACTIFS").getByRole("button", { name: "Actions" }).click();
  await expect(panel(page, "ACTIFS")).not.toContainText("BTC");
  await expect(panel(page, "ACTIFS")).toContainText("NVDA");

  await command(page, "CARTE");
  const map = panel(page, "CARTE");
  await expect(map.locator(".leaf").first()).toContainText("BTC");
  // Un dollar en jeton n'a rien à faire dans une carte de variations.
  await expect(map.locator(".leaf", { hasText: "USDC" })).toHaveCount(0);
  await map.locator(".leaf", { hasText: "SOL" }).click();
  await expect(tab(page, "SOL 1m · Graphique")).toBeVisible();
  await map.getByRole("tab", { name: "Secteurs" }).click();
  const parts = (await rows(page, "CARTE", "Secteurs")).map((r) => number(r[5]!));
  expect(parts.reduce((a, b) => a + b)).toBeGreaterThan(97);
  expect(parts.reduce((a, b) => a + b)).toBeLessThan(103);

  await command(page, "SCAN");
  const scan = panel(page, "SCAN");
  await scan.getByLabel("Modèle de règles").selectOption({ label: "Tendance haussière" });
  await expect(scan.locator(".rule")).toHaveCount(4);
  await scan.getByRole("button", { name: "Retirer la règle 4" }).click();
  await scan.getByLabel("Mesure 1").selectOption({ label: "Variation 24 h" });
  await scan.getByLabel("Seuil 1").fill("2");
  await expect(scan.getByLabel("Modèle de règles")).toHaveValue("0");
  const found = await rows(page, "SCAN", "paires sur");
  expect(found.length).toBeGreaterThan(0);
  for (const r of found) expect(number(r[4]!)).toBeGreaterThan(1.9);
});

test("comparer, corréler et régresser donnent des valeurs cohérentes", async ({ page }) => {
  await open(page);
  await command(page, "COMPARE");
  const compare = panel(page, "COMPARE");
  await expect(compare.locator("section").first()).toContainText("Base 100");
  await expect.poll(async () => (await rows(page, "COMPARE", "Bilan")).length).toBe(4);
  await compare.getByRole("button", { name: "Retirer SPY/USDT" }).click();
  await expect.poll(async () => (await rows(page, "COMPARE", "Bilan")).length).toBe(3);

  await command(page, "CORR");
  const corr = panel(page, "CORR");
  const values = await corr
    .locator(".matrix td.num, .matrix td")
    .allInnerTexts()
    .then((all) => all.map(number).filter((v) => !Number.isNaN(v)));
  expect(values.length).toBeGreaterThan(100);
  expect(Math.max(...values.map(Math.abs))).toBeLessThanOrEqual(1);

  await command(page, "REGRESSION");
  const beta = async () => number((await rows(page, "REGRESSION", "ETH ="))[0]![1]!);
  // La fabrique donne à l'ether une sensibilité de 1,2 au marché, au bruit près.
  expect(await beta()).toBeGreaterThan(0.3);
  expect(await beta()).toBeLessThan(2);
});

test("une fiche dit ce que le jeton est, et ses règles", async ({ page }) => {
  await open(page);
  await command(page, "INFO");
  const info = panel(page, "INFO");
  await expect(info).toContainText("Pas de cotation");
  await info.getByLabel("Paire").click();
  const finder = page.getByRole("dialog", { name: "Choisir une paire" });
  await finder.getByLabel("Chercher une paire").fill("TSLA");
  await page.keyboard.press("Enter");
  await expect(info).toContainText("Ce jeton de Binance suit le cours du titre");
  await expect(info).toContainText("Regroupement 1 pour 8");
  // La première liste la suit déjà.
  await info.getByRole("button", { name: "Suivie" }).click();
  await expect(info.getByRole("button", { name: "Suivre" })).toBeVisible();
});

const PARTS = 4;
for (let part = 0; part < PARTS; part++)
  test(`recharger avec beaucoup d'écrans ouverts n'en arrête aucun, ${part + 1}/${PARTS}`, async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    await open(page);
    const all = await page.locator(".menu .function:not(.waiting) kbd").allTextContents();
    expect(all.length).toBeGreaterThan(80);
    const mine = all.filter((_, i) => i % PARTS === part);
    for (const code of mine) await command(page, code);
    await page.waitForTimeout(500);
    // Au démarrage, tous les écrans sont montés avant l'arrivée de la première donnée.
    await page.reload();
    await expect(page.locator(".dv-tab").first()).toBeVisible();
    await page.waitForTimeout(1500);
    expect(await page.locator(".dv-tab").count()).toBeGreaterThan(mine.length - 5);
    // Un écran caché n'est pas dans la page : sa panne ne se voit que dans la console.
    expect(errors).toEqual([]);
  });
