import { expect, test, type Page } from "@playwright/test";

const panel = (page: Page, code: string) =>
  page.locator(`[data-panel=${code}]`).filter({ visible: true });
const command = async (page: Page, line: string) => {
  await page.keyboard.press("Control+k");
  await page.locator(".command input").fill(line);
  await page.keyboard.press("Enter");
};
const open = async (page: Page, code: string) => {
  await page.goto("/?donnees-de-test");
  await expect(page.locator(".dv-tab").first()).toBeVisible();
  await command(page, code);
  await expect(panel(page, code)).toBeVisible();
};
const plain = (t: string) => t.replaceAll(/[\u00a0\u202f]/g, " ");
const block = (page: Page, code: string, title: string) =>
  panel(page, code).locator("section", { has: page.locator("h3", { hasText: title }) });
const rows = async (page: Page, code: string, title: string) => {
  const lines = block(page, code, title).locator("tbody tr");
  await expect(lines.first()).toBeVisible();
  return (await lines.allInnerTexts()).map((t) => plain(t).split(/\s*\t\s*/));
};
const number = (text: string | undefined) => {
  const [, value = "", unit = ""] = /^([-+]?[\d ]+(?:,\d+)?) ?(Md|M|k|%)?/.exec(text ?? "") ?? [];
  const scale = { Md: 1e9, M: 1e6, k: 1e3 }[unit] ?? 1;
  return Number(value.replaceAll(" ", "").replace(",", ".")) * scale;
};
const descending = (values: number[]) => expect(values).toEqual([...values].sort((a, b) => b - a));

test("réseau : deux chaînes, trois onglets, et les mineurs du bitcoin seulement", async ({
  page,
}) => {
  await open(page, "ONCHAIN");
  const screen = panel(page, "ONCHAIN");
  await expect(screen.locator("h3").first()).toHaveText(/^BTC, /);
  await screen.getByRole("button", { name: "ETH" }).click();
  await expect(screen.locator("h3").first()).toHaveText(/^ETH, /);
  await screen.getByRole("tab", { name: "Valorisation" }).click();
  await expect(screen.locator(".plot path")).toHaveCount(8);
  await screen.getByRole("tab", { name: "Mineurs du bitcoin" }).click();
  await expect(screen.getByRole("button", { name: "ETH" })).toHaveCount(0);
  const pools = await rows(page, "ONCHAIN", "Groupes de mineurs");
  descending(pools.map((r) => number(r[1])));
  const shares = pools.map((r) => number(r[2]));
  expect(Math.abs(shares.reduce((n, v) => n + v, 0) - 100)).toBeLessThan(3.5);
});

test("stablecoins : les parts et les écarts se tiennent", async ({ page }) => {
  await open(page, "STABLES");
  const list = await rows(page, "STABLES", "Jeton par jeton");
  descending(list.map((r) => number(r[4])));
  // L'écart au dollar, en points de base ; un jeton en euros n'en a pas.
  for (const r of list)
    if (r[3] === "USD") expect(number(r[10])).toBeCloseTo((number(r[9]) - 1) * 10_000, -1);
    else expect(r[10]).toBe("–");
  await panel(page, "STABLES").getByRole("tab", { name: "Écarts au dollar" }).click();
  const far = await rows(page, "STABLES", "Les plus éloignés");
  descending(far.map((r) => Math.abs(number(r[4]))));
  expect(far.some((r) => r[0] === "EURC")).toBe(false);
});

test("finance décentralisée : familles et placements se filtrent", async ({ page }) => {
  await open(page, "DEFI");
  const screen = panel(page, "DEFI");
  await expect(screen.locator(".leaf").first()).toBeVisible();
  await screen.getByRole("tab", { name: "Protocoles" }).click();
  await screen.getByRole("button", { name: "Prêts" }).click();
  const lenders = await rows(page, "DEFI", "Les plus gros dépôts");
  expect(new Set(lenders.map((r) => r[1]))).toEqual(new Set(["Prêts"]));
  descending(lenders.map((r) => number(r[4])));
  await screen.getByRole("tab", { name: "Placements" }).click();
  const all = await rows(page, "DEFI", "placements");
  await screen.getByRole("button", { name: "≥ 1 Md$" }).click();
  const large = await rows(page, "DEFI", "placements");
  expect(large.length).toBeLessThan(all.length);
  expect(Math.min(...large.map((r) => number(r[3])))).toBeGreaterThanOrEqual(1e9);
  // Rendement et prime font le total.
  for (const r of all.slice(0, 20)) {
    const [base, bonus, sum] = [r[4], r[5], r[6]].map((t) => (t === "–" ? 0 : number(t)));
    expect(Math.abs(base! + bonus! - sum!)).toBeLessThan(0.011);
  }
  await screen.getByRole("button", { name: "Un seul jeton" }).click();
  for (const r of await rows(page, "DEFI", "placements")) expect(r[8]).toBe("Un seul");
});

test("sentiment : la jauge choisie s'affiche en grand et se garde", async ({ page }) => {
  await open(page, "SENTIMENT");
  const screen = panel(page, "SENTIMENT");
  const zones = await rows(page, "SENTIMENT", "Ce que le bitcoin a fait ensuite");
  expect(zones).toHaveLength(5);
  await expect(screen).toContainText("alternative.me");
  await screen.getByRole("tab", { name: "Jauges" }).click();
  await screen.locator("tbody tr", { hasText: "MVRV" }).click();
  await expect(screen.locator("h3").last()).toContainText("MVRV du bitcoin");
  await expect(screen).toContainText("ESTIMÉ");
  await page.waitForTimeout(400);
  await page.reload();
  await expect(panel(page, "SENTIMENT").locator("h3").last()).toContainText("MVRV du bitcoin");
});

test("chaque onglet s'ouvre aussi avant l'arrivée de ses données", async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto("/?donnees-de-test");
  await expect(page.locator(".dv-tab").first()).toBeVisible();
  for (const code of [
    ...["ONCHAIN", "STABLES", "DEFI", "SENTIMENT", "CRYPTO", "BASE", "METAUX"],
    ...["VIX", "STOCKS", "ELECTRICITE", "SOUVERAINS", "METEO", "CONSENSUS"],
  ]) {
    await command(page, code);
    const tabs = panel(page, code).getByRole("tab");
    await expect(tabs.first()).toBeVisible();
    for (let i = 1; i < (await tabs.count()); i++) {
      await tabs.nth(i).click();
      // Une page rechargée affiche l'onglet gardé avant toute réponse.
      await page.waitForTimeout(350);
      await page.reload();
      await expect(tabs.nth(i)).toHaveAttribute("aria-selected", "true");
      await expect(panel(page, code).locator(".origins")).toBeVisible();
      await expect(page.locator("body")).not.toContainText("s'est arrêté");
    }
    await page.keyboard.press("Control+w");
  }
  expect(errors).toEqual([]);
});
