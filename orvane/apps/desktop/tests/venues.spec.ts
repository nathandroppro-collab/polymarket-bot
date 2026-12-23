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
const plain = (t: string) => t.replaceAll(/[\u00a0\u202f]/g, " ");
const block = (page: Page, code: string, title: string) =>
  panel(page, code).locator("section", { has: page.locator("h3", { hasText: title }) });
/** Lignes d'un tableau, sans espaces insécables. */
const rows = async (page: Page, code: string, title: string) => {
  const lines = block(page, code, title).locator("tbody tr");
  await expect(lines.first()).toBeVisible();
  return (await lines.allInnerTexts()).map((t) => plain(t).split(/\s*\t\s*/));
};
const figures = async (page: Page, code: string) =>
  (await panel(page, code).locator(".figures dd").allInnerTexts()).map(plain);
/** « 6,43 Md », « -5,6 % » ou « 2 630,75 » en nombre. */
const number = (text: string | undefined) => {
  const [, value = "", unit = ""] = /^([-+]?[\d ]+(?:,\d+)?) ?(Md|M|k|%)?/.exec(text ?? "") ?? [];
  const scale = { Md: 1e9, M: 1e6, k: 1e3 }[unit] ?? 1;
  return Number(value.replaceAll(" ", "").replace(",", ".")) * scale;
};
const sum = (values: number[]) => values.reduce((n, v) => n + v, 0);

test("l'or et le S&P 500 s'ouvrent par leur nom, et une paire de Binance garde le sien", async ({
  page,
}) => {
  await open(page);
  await command(page, "or 5m");
  await expect(tab(page, "XAU 5m · Graphique")).toBeVisible();
  await command(page, "SP500 FLOW");
  await expect(tab(page, "S&P 500 1m · Footprint")).toBeVisible();
  await command(page, "BTC FLOW");
  await expect(tab(page, "BTC 1m · Footprint")).toBeVisible();
  // La recherche mène au contrat du bitcoin et le distingue de la paire.
  await panel(page, "FLOW").filter({ visible: true }).getByLabel("Symbole").click();
  const finder = page.getByRole("dialog", { name: "Choisir une paire" });
  await finder.getByLabel("Chercher une paire").fill("btc");
  await finder.getByRole("option").filter({ hasText: "OKX" }).first().click();
  await expect(tab(page, "BTC perp 1m · Footprint")).toBeVisible();
  await page.waitForTimeout(400);
  await page.reload();
  await expect(tab(page, "BTC perp 1m · Footprint")).toBeVisible();
});

test("dérivés : les plateformes s'additionnent et le financement se convertit", async ({
  page,
}) => {
  await open(page);
  await command(page, "CRYPTO");
  const venues = await rows(page, "CRYPTO", "par plateforme");
  const known = venues.filter((r) => r[1] !== "–");
  expect(known.map((r) => r[0]).sort()).toEqual([
    "Deribit",
    "Hyperliquid",
    "Kraken Futures",
    "OKX",
  ]);
  const total = number((await figures(page, "CRYPTO"))[1]);
  const added = sum(known.map((r) => number(r[1])));
  expect(Math.abs(added / total - 1)).toBeLessThan(0.02);
  expect(Math.abs(sum(known.map((r) => number(r[2]))) - 100)).toBeLessThan(2.5);
  // Trois financements de huit heures par jour, 365 jours.
  for (const r of venues) expect(Math.abs(number(r[4]) * 1095 - number(r[5]))).toBeLessThan(0.12);
  expect(venues.filter((r) => r[0]!.includes("prévu"))).toHaveLength(2);

  // Tous les contrats : un clic mène à la cryptomonnaie.
  await panel(page, "CRYPTO").getByRole("tab", { name: "Toutes" }).click();
  await panel(page, "CRYPTO").locator("tbody tr", { hasText: "SOL" }).first().click();
  await expect(panel(page, "CRYPTO").locator("h3").first()).toHaveText(/^SOL, /);
});

test("liquidations probables : estimées, et du bon côté du cours", async ({ page }) => {
  await open(page);
  await command(page, "CRYPTO");
  await panel(page, "CRYPTO").getByRole("tab", { name: "Liquidations probables" }).click();
  const levels = await rows(page, "CRYPTO", "Plus gros niveaux");
  expect(levels.length).toBeGreaterThan(5);
  for (const [, far, side] of levels)
    expect(number(far) < 0, `${far} ${side}`).toBe(side === "Acheteurs");
  await expect(panel(page, "CRYPTO")).toContainText("ESTIMÉ");
});

test("écarts entre plateformes : triés après frais, et les frais se gardent", async ({ page }) => {
  await open(page);
  await command(page, "ARBITRAGE");
  const net = async () =>
    (await rows(page, "ARBITRAGE", "Écarts après frais")).map((r) => [number(r[5]), number(r[6])]);
  const usual = await net();
  expect(usual.map((r) => r[1])).toEqual(usual.map((r) => r[1]!).sort((a, b) => b - a));
  expect(usual.every(([gross, after]) => after! < gross!)).toBe(true);
  for (const venue of ["Binance", "OKX", "Coinbase", "Kraken"])
    await panel(page, "ARBITRAGE").getByLabel(`Frais ${venue}, %`).fill("0");
  for (const [gross, after] of await net()) expect(after).toBeCloseTo(gross!, 1);
  await page.waitForTimeout(400);
  await page.reload();
  await expect(panel(page, "ARBITRAGE").getByLabel("Frais Kraken, %")).toHaveValue("0");
});

test("liquidations : un clic mène au contrat dans les panneaux du même groupe", async ({
  page,
}) => {
  await open(page);
  await command(page, "LIQUID");
  const [longs = "", shorts = "", share = ""] = await figures(page, "LIQUID");
  const part = (number(longs) / (number(longs) + number(shorts))) * 100;
  expect(Math.abs(part - number(share))).toBeLessThan(1.5);
  const line = block(page, "LIQUID", "Par contrat").locator("tbody tr", { hasText: "ETH" });
  await line.first().click();
  await expect(tab(page, "ETH perp 1m · Graphique")).toBeVisible();
  await expect(tab(page, "ETH perp · Carnet")).toBeVisible();
});

test("flux réunis : parts et profondeurs se tiennent", async ({ page }) => {
  await open(page);
  await command(page, "AGREGE");
  const venues = await rows(page, "AGREGE", "Chaque plateforme");
  expect(venues).toHaveLength(4);
  expect(Math.abs(sum(venues.map((r) => number(r[2]))) - 100)).toBeLessThan(2.5);
  const depth = await rows(page, "AGREGE", "Profondeur");
  const bids = depth.map((r) => number(r[1]));
  expect(bids).toEqual([...bids].sort((a, b) => a - b));
});

test("métaux : les rapports viennent des cours affichés, et une ligne ouvre son détail", async ({
  page,
}) => {
  await open(page);
  await command(page, "METAUX");
  await rows(page, "METAUX", "Contrats perpétuels");
  const [gold, silver, , , , ratio] = await figures(page, "METAUX");
  expect(number(ratio)).toBeCloseTo(number(gold) / number(silver), 0);
  await block(page, "METAUX", "Contrats perpétuels")
    .locator("tbody tr", { hasText: "Argent" })
    .filter({ hasText: "OKX" })
    .click();
  await expect(panel(page, "METAUX")).toContainText("XAG · Argent · OKX");
  await expect(tab(page, "XAG 1m · Graphique")).toBeVisible();
  await panel(page, "METAUX").getByRole("tab", { name: "Ce qui porte l'or" }).click();
  await expect(panel(page, "METAUX").locator(".plot path").first()).toBeVisible();
});
