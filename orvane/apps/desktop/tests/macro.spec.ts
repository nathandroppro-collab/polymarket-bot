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
/** Écran, et la source sans laquelle il est vide. */
const SCREENS = {
  BANQUES: "Fed de New York",
  TAUX: "Fed H.15",
  REELS: "Trésor américain",
  MONETAIRE: "Fed de New York",
  PROBAS: "Polymarket",
  INFLATION: "BRI, inflation",
  PAYS: "Banque mondiale",
};

test("les écrans macro, sans moteur, nomment la source et ne montrent aucune valeur", async ({
  page,
}) => {
  const errors = watch(page);
  await open(page, "/");
  for (const [code, source] of Object.entries(SCREENS)) {
    await command(page, code);
    await expect(panel(page, code)).toContainText("Source non connectée");
    await expect(panel(page, code)).toContainText(source);
    await expect(panel(page, code).locator("tbody td, .plot path, dd")).toHaveCount(0);
    await page.keyboard.press("Control+w");
  }
  expect(errors).toEqual([]);
});

test("les écrans macro calculent sans valeur absurde, dans chaque onglet", async ({ page }) => {
  test.setTimeout(90_000);
  const errors = watch(page);
  await open(page, "/?donnees-de-test");
  for (const code of Object.keys(SCREENS)) {
    await command(page, code);
    const desk = panel(page, code);
    await expect(desk.locator(".blocks").first()).toBeVisible();
    const tabs = desk.getByRole("tab");
    for (let i = 0; i < Math.max(1, await tabs.count()); i++) {
      if (await tabs.count()) await tabs.nth(i).click();
      await expect(desk.locator(".origins")).toContainText("TEST");
      const text = await desk.innerText();
      expect(text, `${code} ${i}`).not.toMatch(/NaN|∞|undefined|null|Invalid/);
      expect(text.length, `${code} ${i}`).toBeGreaterThan(80);
      const drawn = await desk
        .locator(".plot path, .plot rect")
        .evaluateAll((all) => all.map((e) => e.outerHTML).filter((h) => /NaN|Infinity/.test(h)));
      expect(drawn, `${code} ${i}`).toEqual([]);
    }
    await page.keyboard.press("Control+w");
  }
  expect(errors).toEqual([]);
});

test("une courbe datée s'agrandit à la molette, se déplace et revient à sa période", async ({
  page,
}) => {
  await open(page, "/?donnees-de-test");
  await command(page, "BANQUES");
  await page.keyboard.press("Alt+Enter");
  const desk = panel(page, "BANQUES");
  await desk.getByRole("tab", { name: "Comparer" }).click();
  const plots = desk.locator(".plot.dated");
  await expect(plots).toHaveCount(3);
  const axis = () => plots.first().locator("svg text").allTextContents();
  const years = async () => (await axis()).filter((s) => /^20\d\d$/.test(s));
  await expect.poll(async () => (await years()).length).toBeGreaterThan(4);
  const wide = await years();

  // Le repère est le même jour sur les trois courbes.
  const box = (await plots.first().boundingBox())!;
  await page.mouse.move(box.x + box.width / 3, box.y + box.height / 2);
  const day = plots.first().locator(".tip > b");
  await expect(day).toHaveText(/^\d\d\/\d\d\/\d\d$/);
  await expect(plots.nth(2).locator(".tip > b")).toHaveText(await day.innerText());

  await page.mouse.wheel(0, -900);
  await expect.poll(years).not.toEqual(wide);
  const near = await axis();
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 4 });
  await page.mouse.up();
  await expect.poll(axis).not.toEqual(near);
  await plots.first().dblclick();
  await expect.poll(years).toEqual(wide);

  // Une autre période remplace l'agrandissement et reste choisie après une relance.
  await desk.getByRole("button", { name: "1A", exact: true }).click();
  await expect.poll(axis).not.toEqual(wide);
  await page.waitForTimeout(400);
  await page.reload();
  await expect(desk.getByRole("button", { name: "1A", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

test("un pays s'ouvre depuis la barre de commande", async ({ page }) => {
  const errors = watch(page);
  await open(page, "/?donnees-de-test");
  await command(page, "PAYS Japon");
  const desk = panel(page, "PAYS");
  await expect(desk.getByLabel("Pays").locator("option:checked")).toHaveText("Japon");
  await expect(desk).toContainText("Banque du Japon");
  // Le même écran change de pays, sans second onglet.
  await command(page, "pays br");
  await expect(desk.getByLabel("Pays").locator("option:checked")).toHaveText("Brésil");
  await expect(page.locator(".dv-tab", { hasText: "Fiche pays" })).toHaveCount(1);
  await command(page, "INFLATION royaume-uni");
  const row = panel(page, "INFLATION").locator("tr[aria-selected=true]");
  await expect(row).toContainText("Royaume-Uni");
  // Un pays inconnu se dit, et rien ne s'ouvre.
  await page.keyboard.press("Control+k");
  await page.locator(".command input").fill("PAYS Atlantide");
  await page.keyboard.press("Enter");
  await expect(page.locator(".command")).toContainText("pays");
  await expect(page.locator(".command [role=alert]")).toBeVisible();
  expect(errors).toEqual([]);
});

test("un tableau de pays choisit la courbe affichée, à la souris et au clavier", async ({
  page,
}) => {
  await open(page, "/?donnees-de-test");
  await command(page, "BANQUES");
  await page.keyboard.press("Alt+Enter");
  const desk = panel(page, "BANQUES");
  await desk.getByRole("tab", { name: "Toutes les banques" }).click();
  await desk.getByRole("button", { name: "Japon" }).click();
  await expect(desk.locator("tr[aria-selected=true]")).toContainText("Japon");
  await expect(desk).toContainText("Banque du Japon, %");
  await desk.getByRole("button", { name: "Canada" }).press("Enter");
  await expect(desk).toContainText("Banque du Canada, %");
});

test("le globe se teinte avec une donnée et mène à la fiche du pays", async ({ page }) => {
  const errors = watch(page);
  await open(page, "/?donnees-de-test");
  await page.getByRole("button", { name: "Globe", exact: true }).first().click();
  await page.keyboard.press("Alt+Enter");
  const globe = panel(page, "GLOBE");
  await expect(globe.locator(".globe")).toHaveAttribute("data-ready", "true");
  await expect(globe.locator(".scale")).toHaveCount(0);
  const shown = globe.getByLabel("Donnée affichée sur le globe");
  await shown.selectOption({ label: "Inflation sur un an" });
  await expect(globe.locator(".scale")).toContainText("Inflation sur un an, %");
  await expect(globe.locator(".origins")).toContainText("TEST");

  await globe.getByLabel("Aller à un pays").fill("allemagne");
  const card = globe.locator(".globe-card");
  const figures = card.locator(".country-figures button");
  await expect(figures.first()).toBeVisible();
  await expect(card.locator("[aria-pressed=true]")).toContainText("Inflation sur un an");
  // Un chiffre de la fiche teinte le globe ; un second clic l'efface.
  await figures.filter({ hasText: "Croissance du PIB" }).click();
  await expect(globe.locator(".scale")).toContainText("Croissance du PIB, %");
  await figures.filter({ hasText: "Croissance du PIB" }).click();
  await expect(globe.locator(".scale")).toHaveCount(0);
  await shown.selectOption({ label: "Taux directeur" });
  await card.getByRole("button", { name: /Fiche pays/ }).click();
  await expect(panel(page, "PAYS").getByLabel("Pays").locator("option:checked")).toHaveText(
    "Allemagne",
  );
  // La donnée choisie se retrouve après une relance.
  await page.waitForTimeout(400);
  await page.reload();
  await expect(page.locator(".dv-tab").first()).toBeVisible();
  await page.getByRole("button", { name: "Globe", exact: true }).first().click();
  await expect(shown.locator("option:checked")).toHaveText("Taux directeur");
  expect(errors).toEqual([]);
});
