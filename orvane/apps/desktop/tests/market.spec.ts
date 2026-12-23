import { expect, test, type Page } from "@playwright/test";

const tab = (page: Page, name: string) => page.locator(".dv-tab", { hasText: name });
const panel = (page: Page, code: string) => page.locator(`[data-panel=${code}]`);
const command = async (page: Page, line: string) => {
  await page.keyboard.press("Control+k");
  await page.locator(".command input").fill(line);
  await page.keyboard.press("Enter");
};
/** Choisit une paire dans la recherche d'un panneau. */
const choose = async (page: Page, code: string, pair: string) => {
  await panel(page, code).getByLabel("Symbole").click();
  const finder = page.getByRole("dialog", { name: "Choisir une paire" });
  await finder.getByLabel("Chercher une paire").fill(pair);
  await expect(finder.getByRole("option").first()).toContainText(pair);
  await page.keyboard.press("Enter");
};
/** Nombre de couleurs différentes dans un canevas 2D : 1 s'il est vide. */
const colors = (page: Page, code: string) =>
  panel(page, code)
    .locator("canvas")
    .last()
    .evaluate((c: HTMLCanvasElement) => {
      const { data } = c.getContext("2d")!.getImageData(0, 0, c.width, c.height);
      return new Set(new Uint32Array(data.buffer)).size;
    });

test("sans moteur, aucun panneau n'invente de donnée", async ({ page }) => {
  await page.goto("/");
  for (const code of ["GRAPH", "DOM", "TAPE"]) {
    await expect(panel(page, code)).toContainText("Source non connectée");
    await expect(panel(page, code)).toContainText("Binance Spot");
    expect(await colors(page, code)).toBe(1);
  }
  await expect(page.locator(".test-data")).toHaveCount(0);
  await expect(page.locator("footer")).toContainText("Source non connectée");
});

test("les données de test portent un bandeau et jamais la mention LIVE", async ({ page }) => {
  await page.goto("/?donnees-de-test");
  await expect(page.locator(".test-data")).toContainText("DONNÉES DE TEST");
  for (const code of ["GRAPH", "DOM", "TAPE"]) {
    await expect(panel(page, code).locator(".quality")).toContainText("ESTIMÉ · TEST");
    await expect.poll(() => colors(page, code)).toBeGreaterThan(5);
  }
  await expect(page.locator("#root")).not.toContainText("LIVE");
});

test("symbole, période et groupes de liaison", async ({ page }) => {
  await page.goto("/?donnees-de-test");
  await choose(page, "DOM", "ETH");
  for (const name of ["ETH 1m · Graphique", "ETH · Carnet", "ETH · Transactions"])
    await expect(tab(page, name)).toBeVisible();
  await panel(page, "TAPE").getByLabel("Groupe de liaison").selectOption({ label: "Libre" });
  await choose(page, "GRAPH", "BTC");
  await expect(tab(page, "BTC · Carnet")).toBeVisible();
  await expect(tab(page, "ETH · Transactions")).toBeVisible();

  await command(page, "ETH GRAPH 5m");
  await expect(tab(page, "ETH 5m · Graphique")).toBeVisible();
  await command(page, "BTC GRAPH");
  await expect(panel(page, "GRAPH").filter({ visible: true })).toHaveAttribute("data-id", "GRAPH");
  await page.waitForTimeout(500);
  await page.reload();
  await expect(tab(page, "ETH 5m · Graphique")).toBeVisible();
  await expect(tab(page, "ETH · Transactions")).toBeVisible();
});

test("graphique au clavier et à la souris", async ({ page }) => {
  // L'étiquette d'un ordre prend la souris, et sa hauteur suit le cours : à cette heure, aucune
  // n'est au point visé.
  await page.clock.setFixedTime("2026-12-22T04:00:00Z");
  await page.goto("/?donnees-de-test");
  const chart = panel(page, "GRAPH");
  const readout = chart.locator(".readout");
  await expect(readout).toContainText("O ");
  const latest = (await readout.textContent())!.slice(0, 16);
  const box = (await chart.locator(".surface").boundingBox())!;
  await page.mouse.move(box.x + 100, box.y + 100);
  await expect(readout).not.toContainText(latest);
  await page.mouse.move(box.x + 100, box.y + 100);
  await page.mouse.down();
  await page.mouse.move(box.x + 400, box.y + 100, { steps: 4 });
  await page.mouse.up();
  const moved = (await readout.textContent())!.slice(0, 16);
  await page.keyboard.press("End");
  await page.keyboard.press("+");
  await expect(readout).not.toContainText(moved);
});

test("le tape se met en pause au défilement puis reprend", async ({ page }) => {
  await page.goto("/?donnees-de-test");
  const tape = panel(page, "TAPE");
  await expect.poll(() => colors(page, "TAPE")).toBeGreaterThan(5);
  await tape.locator(".surface").hover();
  await page.mouse.wheel(0, 200);
  const resume = tape.getByRole("button", { name: "Reprendre le direct" });
  await resume.click();
  await expect(resume).toHaveCount(0);
});

test("le carnet se recentre", async ({ page }) => {
  await page.goto("/?donnees-de-test");
  const dom = panel(page, "DOM");
  await expect.poll(() => colors(page, "DOM")).toBeGreaterThan(5);
  await dom.locator(".surface").click();
  await page.keyboard.press("PageUp");
  await dom.getByRole("button", { name: "Recentrer" }).click();
  await expect(dom.getByRole("button", { name: "Recentrer" })).toHaveCount(0);
});
