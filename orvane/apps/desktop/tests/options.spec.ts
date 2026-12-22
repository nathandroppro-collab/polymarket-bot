import { expect, test, type Page } from "@playwright/test";

const panel = (page: Page, code: string) =>
  page.locator(`[data-panel=${code}]`).filter({ visible: true });
const command = async (page: Page, line: string) => {
  await page.keyboard.press("Control+k");
  await page.locator(".command input").fill(line);
  await page.keyboard.press("Enter");
};
const open = async (page: Page, path: string) => {
  await page.goto(path);
  await expect(page.locator(".dv-tab").first()).toBeVisible();
};
const watch = (page: Page) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  return errors;
};
const CODES = "OPTIONS VOL GEX FLUX GRECS SKEW REALISE DOULEUR DISTRIB OPTSCAN".split(" ");

test("les écrans d'options, sans moteur, nomment la source et ne montrent aucune valeur", async ({
  page,
}) => {
  const errors = watch(page);
  await open(page, "/");
  for (const code of CODES) {
    await command(page, code);
    await expect(panel(page, code)).toContainText("Source non connectée");
    await expect(panel(page, code)).toContainText("Deribit");
    await expect(panel(page, code).locator("tbody td, .plot path")).toHaveCount(0);
    await page.keyboard.press("Control+w");
  }
  expect(errors).toEqual([]);
});

test("les écrans d'options calculent sans valeur absurde, dans chaque onglet", async ({ page }) => {
  test.setTimeout(90_000);
  const errors = watch(page);
  await open(page, "/?donnees-de-test");
  for (const code of CODES) {
    await command(page, code);
    const desk = panel(page, code);
    await expect(desk.locator(".blocks").first()).toBeVisible();
    await expect(desk.locator(".quality").first()).toContainText("TEST");
    const tabs = desk.getByRole("tab");
    for (let i = 0; i < Math.max(1, await tabs.count()); i++) {
      if (await tabs.count()) await tabs.nth(i).click();
      const text = await desk.innerText();
      expect(text, `${code} ${i}`).not.toMatch(/NaN|∞|undefined|null/);
      expect(text.length, `${code} ${i}`).toBeGreaterThan(80);
    }
    await page.keyboard.press("Control+w");
  }
  expect(errors).toEqual([]);
});

test("les positions ouvertes sont dites en retard, sur les écrans qui les utilisent", async ({
  page,
}) => {
  await open(page, "/?donnees-de-test");
  const late = (code: string) => panel(page, code).getByText("DIFFÉRÉ · positions d'il y a 8 h");
  for (const code of ["OPTIONS", "DOULEUR", "OPTSCAN", "GRECS"]) {
    await command(page, code);
    await expect(late(code)).toBeVisible();
    await page.keyboard.press("Control+w");
  }
  await command(page, "SKEW");
  await expect(panel(page, "SKEW").locator(".quality")).toHaveCount(1);
  // D'après le flux du jour, les positions ouvertes ne servent plus.
  await command(page, "GEX");
  await expect(late("GEX")).toBeVisible();
  await panel(page, "GEX")
    .getByLabel("Hypothèse")
    .selectOption({ label: "Hypothèse : flux de 24 h" });
  await expect(late("GEX")).toHaveCount(0);
  // Le flux montre « Vol. / OI » dans la liste, pas sur la carte.
  await command(page, "FLUX");
  await expect(late("FLUX")).toBeVisible();
  await panel(page, "FLUX").getByRole("tab", { name: "Carte" }).click();
  await expect(late("FLUX")).toHaveCount(0);
});

test("le flux d'options se filtre, et le réglage survit au rechargement", async ({ page }) => {
  await open(page, "/?donnees-de-test");
  await command(page, "FLUX");
  const rows = panel(page, "FLUX").locator("tbody tr");
  await expect(rows.first()).toBeVisible();
  const type = panel(page, "FLUX").getByLabel("Type d'option");
  await type.selectOption({ label: "Calls" });
  const contracts = await rows.locator("td:nth-child(2)").allTextContents();
  expect(contracts.length).toBeGreaterThan(3);
  for (const text of contracts) expect(text).toMatch(/ C\b/);
  await page.waitForTimeout(400);
  await page.reload();
  await expect(type.locator("option:checked")).toHaveText("Calls");
});

test("le globe tourne, trouve un pays et ouvre une fonction", async ({ page }) => {
  const errors = watch(page);
  await open(page, "/");
  await page.getByRole("button", { name: "Globe", exact: true }).first().click();
  await page.keyboard.press("Alt+Enter");
  const globe = panel(page, "GLOBE");
  await expect(globe.locator(".globe")).toHaveAttribute("data-ready", "true");
  // Un clic au centre choisit le pays visé ; la fiche donne son heure et sa monnaie.
  await globe.getByLabel("Aller à un pays").fill("bresil");
  const card = globe.locator(".globe-card");
  await expect(card).toContainText("Brésil");
  await expect(card).toContainText("réal brésilien (BRL)");
  await expect(card).toContainText("Banque centrale du Brésil");
  await card.getByRole("button", { name: "Fermer la fiche" }).click();
  await expect(card).toContainText("Places boursières");
  await page.waitForTimeout(800);
  const box = (await globe.locator("canvas").boundingBox())!;
  const middle = { x: (box.width - 250) / 2, y: box.height / 2 };
  await globe.locator("canvas").click({ position: middle });
  await expect(card).toContainText("Brésil");
  // Un glissement tourne le globe sans rien choisir.
  await page.mouse.move(box.x + middle.x, box.y + middle.y);
  await page.mouse.down();
  await page.mouse.move(box.x + middle.x + 260, box.y + middle.y, { steps: 6 });
  await page.mouse.up();
  await expect(card).toContainText("Brésil");
  await page.waitForTimeout(700);
  await globe.locator("canvas").click({ position: middle });
  await expect(card).not.toContainText("Brésil");
  // Les rubriques mènent aux fonctions.
  await globe.getByRole("button", { name: /^Options/ }).click();
  await expect(card.locator(".function")).toHaveCount(14);
  await card.getByRole("button", { name: /Volatilité VOL/ }).click();
  await expect(panel(page, "VOL")).toBeVisible();
  expect(errors).toEqual([]);
});
