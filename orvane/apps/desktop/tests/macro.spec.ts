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
  FX: "Fed H.10",
  CROISES: "Fed H.10",
  FORCEFX: "Fed H.10",
  PORTAGE: "Fed H.10",
  PARITES: "Banque mondiale",
  COT: "CFTC",
  LIQUIDITE: "Fed H.4.1",
  ADJUDICATIONS: "Fiscal Data",
  ENDETTEMENT: "BRI, crédit",
  IMMOBILIER: "BRI, logement",
  COMMERCE: "Banque mondiale",
  CAL: "Fed, agenda",
  DISCOURS: "Fed, discours",
  RECESSION: "Fed H.15",
  EMPLOI: "BLS",
  PREVISIONS: "Polymarket",
  SAISON: "Binance, clôtures",
  MACRO: "BRI, taux directeurs",
  VIX: "Cboe",
  DECOUVERT: "FINRA, fichiers ajoutés",
  STOCKS: "EIA, pétrole",
  ELECTRICITE: "Energy-Charts.info, prix",
  SOUVERAINS: "Banques centrales et ministères",
  METEO: "NOAA, Open-Meteo",
  AGRI: "USDA, PSD",
  CONSENSUS: "Fed, projections",
  ACTU: "Annonces officielles",
  FUND: "SEC, EDGAR",
  RATIOS: "SEC, EDGAR",
  PAIRS: "SEC, EDGAR",
  RESULTATS: "SEC, EDGAR",
  DIVIDENDES: "SEC, EDGAR",
  RACHATS: "SEC, EDGAR",
  DETTE: "SEC, EDGAR",
  DEFAUT: "SEC, EDGAR",
  DOCS: "SEC, EDGAR",
  EVENTS: "SEC, EDGAR",
  SECTORIEL: "SEC, EDGAR",
  ACTSCAN: "SEC, EDGAR",
  CALRES: "SEC, EDGAR",
};
/** Les écrans se partagent entre plusieurs tests, qui avancent en même temps. */
const PARTS = 9;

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

for (let part = 0; part < PARTS; part++)
  test(`les écrans macro calculent sans valeur absurde, dans chaque onglet, ${part + 1}/${PARTS}`, async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const errors = watch(page);
    await open(page, "/?donnees-de-test");
    for (const code of Object.keys(SCREENS).filter((_, i) => i % PARTS === part)) {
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
        // Une étiquette de valeur ne recouvre aucun chiffre de l'axe.
        const hidden = await desk.locator(".plot.dated svg").evaluateAll((all) =>
          all.flatMap((svg) => {
            const chips = [...svg.querySelectorAll(".chip rect")].map((e) =>
              e.getBoundingClientRect(),
            );
            return [...svg.querySelectorAll("text")]
              .filter((e) => !e.closest(".chip"))
              .filter((e) => {
                const box = e.getBoundingClientRect();
                const middle = box.top + box.height / 2;
                return chips.some((c) => box.right > c.left && middle > c.top && middle < c.bottom);
              })
              .map((e) => e.textContent);
          }),
        );
        expect(hidden, `${code} ${i}`).toEqual([]);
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

test("l'agenda filtre par pays et montre l'avis des parieurs", async ({ page }) => {
  const errors = watch(page);
  await open(page, "/?donnees-de-test");
  await command(page, "CAL France");
  await page.keyboard.press("Alt+Enter");
  const desk = panel(page, "CAL");
  const area = desk.getByLabel("Zone");
  await expect(area.locator("option:checked")).toHaveText("France");
  // Un pays de l'euro partage les décisions de la BCE, et rien d'autre ici.
  const rows = desk.locator("section", { hasText: "Précédent" }).locator("tbody tr");
  await expect(rows.first()).toContainText("Décision de taux");
  const zones = await rows.locator("td:nth-child(3)").allTextContents();
  expect(new Set(zones)).toEqual(new Set(["Zone euro"]));

  await area.selectOption({ label: "Toutes les zones" });
  await desk.getByLabel("Type").selectOption({ label: "Statistiques" });
  await expect(rows).toHaveCount(6);
  await rows.filter({ hasText: "Inflation sur un an" }).first().click();
  const bets = desk.locator("section", { hasText: "Ce que les parieurs attendent" }).last();
  await expect(bets.locator("tbody tr")).toHaveCount(4);
  await expect(bets).toContainText("≤ 2,8 %");
  await expect(desk).toContainText("Dernier chiffre connu");

  // La grille du mois garde les filtres ; un mois plus loin, le rendez-vous reste choisi.
  await desk.getByRole("tab", { name: "Mois" }).click();
  await expect(desk.locator(".month b")).toHaveCount(7);
  await desk.getByRole("button", { name: "Mois suivant" }).click();
  await expect(desk.getByRole("button", { name: "Aujourd'hui" })).toBeVisible();
  await expect(bets).toContainText("≤ 2,8 %");
  expect(errors).toEqual([]);
});

test("une question fermée montre oui et non, et leur somme fait cent", async ({ page }) => {
  await open(page, "/?donnees-de-test");
  await command(page, "PREVISIONS");
  await page.keyboard.press("Alt+Enter");
  const desk = panel(page, "PREVISIONS");
  await desk.getByRole("tab", { name: "Crypto" }).click();
  const lists = desk.locator("section", { hasText: "Questions les plus suivies" });
  await lists.getByRole("button", { name: "Question de test 1", exact: true }).click();
  const answers = desk.locator("section", { hasText: "Vente, ¢" }).locator("tbody tr");
  await expect(answers).toHaveCount(2);
  const chances = await answers.locator("td:nth-child(2)").allTextContents();
  expect(chances.reduce((n, s) => n + Number.parseInt(s, 10), 0)).toBe(100);
  expect((await answers.locator("td:first-child").allTextContents()).sort()).toEqual([
    "Non",
    "Oui",
  ]);
});

test("la saisonnalité change d'instrument, de période et de mesure", async ({ page }) => {
  await open(page, "/?donnees-de-test");
  await command(page, "SAISON");
  await page.keyboard.press("Alt+Enter");
  const desk = panel(page, "SAISON");
  const grid = desk.locator(".matrix");
  await expect(grid.first()).toBeVisible();
  const years = () => desk.locator(".matrix tbody tr").count();
  const all = await years();
  expect(all).toBeGreaterThan(6);
  await desk.getByLabel("Années retenues").selectOption({ label: "3 dernières années" });
  await expect.poll(years).toBe(4);
  const bitcoin = await grid.first().innerText();
  await desk.getByLabel("Instrument").selectOption({ label: "EUR / USD" });
  await expect.poll(() => grid.first().innerText()).not.toBe(bitcoin);
  await desk.locator(".tools").getByRole("button", { name: "Médiane" }).click();
  await expect(desk).toContainText("Rendement médian de chaque mois");
  // Le choix se retrouve après une relance.
  await page.waitForTimeout(400);
  await page.reload();
  await expect(desk.getByLabel("Instrument").locator("option:checked")).toHaveText("EUR / USD");
});

test("le tableau de l'économie mène à l'explorateur, quatre courbes au plus", async ({ page }) => {
  const errors = watch(page);
  await open(page, "/?donnees-de-test");
  await command(page, "MACRO Japon");
  await page.keyboard.press("Alt+Enter");
  const desk = panel(page, "MACRO");
  await expect(desk.getByLabel("Pays").locator("option:checked")).toHaveText("Japon");
  const rows = desk.locator("tbody tr");
  const all = await rows.count();
  await desk.getByRole("button", { name: "Taux", exact: true }).click();
  await expect.poll(() => rows.count()).toBeLessThan(all);
  await desk.getByRole("button", { name: "Taux réel" }).click();
  await expect(desk.locator("tr[aria-selected=true]")).toContainText("Taux réel");
  await desk.getByRole("button", { name: "Comparer dans l'explorateur" }).click();
  await expect(desk.getByRole("tab", { name: "Explorateur" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  const curves = desk.locator(".curves li");
  await expect(curves.filter({ hasText: "Taux réel" }).first()).toBeVisible();
  const add = desk.getByRole("button", { name: "Ajouter une courbe" });
  while (await add.isEnabled()) {
    const before = await curves.count();
    await add.click();
    await expect(curves).toHaveCount(before + 1);
  }
  await expect(curves).toHaveCount(4);
  // L'inflation américaine a sa propre source : au Japon, la courbe reste une inflation.
  await desk.getByLabel("Pays, courbe 3").selectOption({ label: "États-Unis" });
  await desk.getByLabel("Indicateur, courbe 3").selectOption({ label: "Inflation sur un an" });
  await desk.getByLabel("Pays, courbe 3").selectOption({ label: "Suisse" });
  // Chaque menu dit ce que sa courbe montre.
  await expect(desk.locator(".legend span")).toHaveCount(4);
  const picked = await curves.evaluateAll((all) =>
    all.map((li) =>
      [...li.querySelectorAll("select")].map((s) => s.selectedOptions[0]?.textContent).join(", "),
    ),
  );
  expect(picked[2]).toBe("Suisse, Inflation sur un an");
  expect(await desk.locator(".legend span").allTextContents()).toEqual(picked);
  // Deux unités : deux graphiques, jamais deux échelles sur le même.
  await desk.getByLabel("Indicateur, courbe 4").selectOption({ label: "PIB" });
  await expect(desk.locator(".plot.dated")).toHaveCount(2);
  await desk.getByRole("button", { name: "Retirer la courbe 4" }).click();
  await expect(desk.locator(".plot.dated")).toHaveCount(1);
  expect(errors).toEqual([]);
});

test("un écran de devises suit le pays demandé, ou dit que sa monnaie n'est pas cotée", async ({
  page,
}) => {
  await open(page, "/?donnees-de-test");
  await command(page, "FX Suisse");
  const desk = panel(page, "FX");
  await expect(desk.getByLabel("Première monnaie").locator("option:checked")).toContainText("USD");
  await expect(desk.getByLabel("Contre").locator("option:checked")).toContainText("CHF");
  await command(page, "FX Pologne");
  await expect(desk.locator(".needs")).toContainText("USD/PLN : la Fed ne cote pas");
});

test("la fiche du globe ne propose que ce qui a des chiffres pour ce pays", async ({ page }) => {
  await open(page, "/?donnees-de-test");
  await page.getByRole("button", { name: "Globe", exact: true }).first().click();
  await page.keyboard.press("Alt+Enter");
  const globe = panel(page, "GLOBE");
  await expect(globe.locator(".globe")).toHaveAttribute("data-ready", "true");
  const card = globe.locator(".globe-card");
  const offered = () => card.locator(".functions kbd").allTextContents();
  await globe.getByLabel("Aller à un pays").fill("suisse");
  await expect(card.getByRole("button", { name: /Endettement/ })).toBeVisible();
  expect(await offered()).toEqual(
    expect.arrayContaining(["PAYS", "MACRO", "EMPLOI", "ENDETTEMENT", "IMMOBILIER", "FX"]),
  );
  await globe.getByLabel("Aller à un pays").fill("cuba");
  await expect(card.locator("h3")).toContainText("Cuba");
  for (const code of ["ENDETTEMENT", "IMMOBILIER", "FX", "PARITES", "BANQUES"])
    expect(await offered()).not.toContain(code);
});

test("un organisme en panne ne cache pas ce que les autres ont publié", async ({ page }) => {
  await open(page, "/?donnees-de-test&panne=policy,prices");
  await command(page, "PAYS France");
  const facts = panel(page, "PAYS").locator(".figures dd");
  await expect(facts.first()).toHaveText(/\d/);
  const label = panel(page, "PAYS").locator(".origins [data-quality=interrupted]");
  await expect(label.first()).toContainText("HTTP 503");
  // Une seule source, et en panne : l'écran attend et dit pourquoi.
  await command(page, "INFLATION");
  await expect(panel(page, "INFLATION").locator(".missing")).toContainText("HTTP 503");
});
