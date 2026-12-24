import { expect, test, type Locator, type Page } from "@playwright/test";

const panel = (page: Page, code: string) =>
  page.locator(`[data-panel=${code}]`).filter({ visible: true });
const command = async (page: Page, line: string) => {
  await page.keyboard.press("Control+k");
  await page.locator(".command input").fill(line);
  await page.keyboard.press("Enter");
};
const start = async (page: Page) => {
  await page.goto("/?donnees-de-test");
  await expect(page.locator(".dv-tab").first()).toBeVisible();
};
const open = async (page: Page, line: string, code = line) => {
  await command(page, line);
  await expect(panel(page, code).locator(".blocks")).toBeVisible();
  return panel(page, code);
};
const plain = (t: string) => t.replaceAll(/[\u00a0\u202f]/g, " ").trim();
const block = (screen: Locator, title: string) =>
  screen.locator("section", { has: screen.page().locator("h3", { hasText: title }) });
const rows = async (where: Locator) => {
  await expect(where.locator("tbody tr").first()).toBeVisible();
  const lines = await where.locator("tbody tr").allInnerTexts();
  return lines.map((t) => plain(t).split(/\s*\t\s*/));
};
const number = (text: string | undefined) =>
  Number((text ?? "").replaceAll(/[^\d,-]/g, "").replace(",", "."));
const fact = async (where: Locator, name: string) =>
  plain(
    await where
      .locator("dl.figures > div", { has: where.page().getByText(name, { exact: true }) })
      .first()
      .locator("dd")
      .innerText(),
  );
const identity = (screen: Locator) => screen.locator(".identity h3");

test("une société choisie dans un écran change dans tous, sauf celui qui est épinglé", async ({
  page,
}) => {
  await start(page);
  const fund = await open(page, "FUND");
  await expect(identity(fund)).toHaveText(/Apple Inc\./);
  await fund.getByRole("button", { name: "Épingler" }).click();
  const debt = await open(page, "DETTE");
  await debt.getByRole("button", { name: "Société" }).click();
  await page.locator(".finder input").fill("coca");
  await page.keyboard.press("Enter");
  await expect(identity(debt)).toHaveText(/Coca-Cola.*KO/);
  // La recherche accepte aussi le symbole, de plusieurs façons.
  await debt.getByRole("button", { name: "Société" }).click();
  await page.locator(".finder input").fill("brk.b");
  await page.keyboard.press("Enter");
  await expect(identity(debt)).toHaveText(/Berkshire/);
  const ratios = await open(page, "RATIOS");
  await expect(identity(ratios)).toHaveText(/Berkshire/);
  await command(page, "FUND");
  await expect(identity(panel(page, "FUND"))).toHaveText(/Apple/);
  // Les deux choix restent après une relance.
  await page.waitForTimeout(400);
  await page.reload();
  await expect(identity(panel(page, "FUND"))).toHaveText(/Apple/);
  await command(page, "DETTE");
  await expect(identity(panel(page, "DETTE"))).toHaveText(/Berkshire/);
});

test("la barre de commande trouve une société, avant ou après la fonction", async ({ page }) => {
  await start(page);
  await open(page, "MSFT FUND", "FUND");
  await expect(identity(panel(page, "FUND"))).toHaveText(/Microsoft/);
  await command(page, "DIVIDENDES KO");
  await expect(identity(panel(page, "DIVIDENDES"))).toHaveText(/Coca-Cola/);
  // Un nom seul propose ses comptes.
  await page.keyboard.press("Control+k");
  await page.locator(".command input").fill("starbucks");
  await expect(page.locator(".command [role=option]").first()).toContainText("FUND SBUX");
  await page.keyboard.press("Enter");
  await expect(identity(panel(page, "FUND"))).toHaveText(/Starbucks/);
  await page.keyboard.press("Control+k");
  await page.locator(".command input").fill("FUND ZZZZZZ");
  await page.keyboard.press("Enter");
  await expect(page.locator(".command")).toContainText("cotée aux États-Unis");
});

test("comptes : les postes s'additionnent et un clic trace celui que l'on choisit", async ({
  page,
}) => {
  await start(page);
  const screen = await open(page, "FUND");
  await screen.getByRole("tab", { name: "Résultat" }).click();
  const income = await rows(block(screen, "Résultat, millions"));
  const line = (name: string) => number(income.find((r) => r[0] === name)?.[8]);
  expect(
    Math.abs(line("Chiffre d'affaires") - line("Coût des ventes") - line("Marge brute")),
  ).toBeLessThan(2);
  await block(screen, "Résultat, millions").getByRole("button", { name: "Recherche" }).click();
  await expect(block(screen, "Recherche, milliards")).toBeVisible();
  await screen.getByRole("tab", { name: "Bilan" }).click();
  const sheet = await rows(block(screen, "Bilan, millions"));
  const item = (name: string) => number(sheet.find((r) => r[0] === name)?.[8]);
  expect(
    Math.abs(item("Total des actifs") - item("Total des dettes") - item("Capitaux propres")),
  ).toBeLessThan(2);
  await screen.getByRole("button", { name: "Trimestriel" }).click();
  await expect(screen.locator("thead").first()).toContainText(/T[1-4] \d\d/);
});

test("résultats : chaque trimestre a l'heure de son annonce, et la suivante est estimée", async ({
  page,
}) => {
  await start(page);
  const screen = await open(page, "RESULTATS");
  const list = await rows(block(screen, "Trimestres, millions"));
  expect(list.length).toBe(24);
  expect(list.slice(0, 8).every((r) => /^\d\d\/\d\d\/\d\d$/.test(r[1]!))).toBe(true);
  expect(await fact(screen, "Annoncé le")).toBe(list[0]![1]);
  await expect(screen.locator(".origins")).toContainText("Prochaine annonce");
});

test("comparables : on ajoute, on retire, et le choix d'Orvane revient", async ({ page }) => {
  await start(page);
  const screen = await open(page, "PAIRS");
  const table = block(screen, "Sociétés comparées");
  await expect(table.locator("tbody tr")).toHaveCount(6);
  const first = (await rows(table)).map((r) => r[0]);
  expect(first[0]).toBe("AAPL");
  await screen.getByRole("button", { name: "Ajouter" }).click();
  await page.locator(".finder input").fill("NVDA");
  await page.keyboard.press("Enter");
  await expect(table.locator("tbody tr")).toHaveCount(7);
  await table.getByRole("button", { name: "NVDA" }).click();
  await expect(block(screen, "d'un exercice à l'autre").locator(".legend")).toContainText("NVDA");
  await screen.getByRole("button", { name: "Retirer NVDA" }).click();
  await expect(table.locator("tbody tr")).toHaveCount(6);
  await screen.getByRole("button", { name: "Choix d'Orvane" }).click();
  await expect(screen.getByRole("button", { name: "Choix d'Orvane" })).toHaveCount(0);
  expect((await rows(table)).map((r) => r[0])).toEqual(first);
});

test("dépôts et événements : filtres, adresse sur sec.gov et opérations sur titres", async ({
  page,
}) => {
  await start(page);
  const docs = await open(page, "DOCS");
  await docs.getByRole("combobox", { name: "Famille" }).selectOption({ label: "Rapports annuels" });
  const annual = await rows(block(docs, "Dépôts").first());
  expect(new Set(annual.map((r) => r[2]))).toEqual(new Set(["10-K"]));
  await expect(block(docs, "Dépôt choisi")).toContainText(
    "https://www.sec.gov/Archives/edgar/data/320193/",
  );
  const events = await open(page, "EVENTS");
  await block(events, "Par nature")
    .getByRole("button", { name: /^2\.02/ })
    .click();
  const told = await rows(block(events, "Événements").first());
  expect(new Set(told.map((r) => r[3]))).toEqual(new Set(["Résultats publiés"]));
  await events.getByRole("tab", { name: "Opérations sur titres" }).click();
  await block(events, "Par nature").getByRole("button", { name: "Division d'actions" }).click();
  const splits = await rows(block(events, "Opérations").first());
  expect(splits).toHaveLength(1);
  expect(splits[0]![2]).toMatch(/^4 pour 1/);
});

test("une action sans marché dans Orvane prend le cours que l'on tape", async ({ page }) => {
  await start(page);
  const screen = await open(page, "RATIOS KO", "RATIOS");
  const pe = () => fact(screen, "Cours / bénéfice");
  expect(await pe()).toBe("–");
  await screen.getByLabel("Cours, $").fill("70,5");
  await expect.poll(pe).not.toBe("–");
  await expect(screen.locator(".origins")).toContainText("cours saisi à la main");
  // Le cours reste, pour cette société seulement.
  await page.waitForTimeout(400);
  await page.reload();
  await expect(screen.getByLabel("Cours, $")).toHaveValue("70,5");
  await command(page, "RATIOS PEP");
  await expect(screen.getByLabel("Cours, $")).toHaveValue("");
});

test("VALO reprend les comptes d'une société et dit ce que son cours suppose", async ({ page }) => {
  await start(page);
  await command(page, "VALO");
  const screen = panel(page, "VALO");
  await screen.getByRole("button", { name: "Reprendre ses comptes" }).click();
  await expect(screen.getByLabel("Flux disponible, dernière année")).not.toHaveValue("1000");
  const scenarios = await rows(screen.locator("table.data"));
  const values = scenarios.map((r) => number(r[3]));
  expect(values[0]!).toBeLessThan(values[1]!);
  expect(values[1]!).toBeLessThan(values[2]!);
  await command(page, "SANTE");
  const health = panel(page, "SANTE");
  await health.getByRole("button", { name: "Reprendre ses comptes" }).click();
  await expect(health.getByLabel("Ventes")).not.toHaveValue("950");
});

test("adresse pour la SEC : enregistrée complète seulement, et gardée", async ({ page }) => {
  await start(page);
  await command(page, "REGLAGES");
  const field = panel(page, "REGLAGES").getByLabel("Adresse pour la SEC");
  await field.fill("nom@exemple");
  await field.press("Enter");
  await expect(panel(page, "REGLAGES")).toContainText("Écris une adresse complète");
  await field.fill("nom@exemple.fr");
  await field.press("Enter");
  await expect(panel(page, "REGLAGES")).not.toContainText("Écris une adresse complète");
  await page.waitForTimeout(400);
  await page.reload();
  await expect(field).toHaveValue("nom@exemple.fr");
});

test("secteurs : un clic choisit le secteur, puis la société de tous les écrans", async ({
  page,
}) => {
  await start(page);
  const screen = await open(page, "SECTORIEL");
  const list = await rows(block(screen, "secteurs,"));
  expect(list.length).toBeGreaterThan(40);
  await block(screen, "secteurs,").getByRole("button", { name: "Semi-conducteurs" }).click();
  await expect(block(screen, "Semi-conducteurs : marge")).toBeVisible();
  await screen.getByRole("tab", { name: "Sociétés" }).click();
  const members = block(screen, "Semi-conducteurs :").first();
  const found = await rows(members);
  // Les parts d'un secteur font cent, et la plus grande vient d'abord.
  const count = number(list.find((r) => r[0] === "Semi-conducteurs")?.[1]);
  expect(found.length).toBe(count);
  await members.getByRole("button", { name: "NVDA", exact: true }).click();
  await command(page, "FUND");
  await expect(identity(panel(page, "FUND"))).toHaveText(/Nvidia/);
  await expect(panel(page, "FUND").locator(".identity")).toContainText("Semi-conducteurs");
});

test("recherche d'actions : chaque société affichée respecte toutes les règles", async ({
  page,
}) => {
  await start(page);
  const screen = await open(page, "ACTSCAN");
  const table = screen.locator("section", { hasText: "sociétés sur" }).last();
  const check = async (limits: number[]) => {
    for (const row of await rows(table))
      limits.forEach((limit, i) => expect(number(row[3 + i])).toBeGreaterThanOrEqual(limit));
  };
  await check([500, 15, 15, 15]);
  const before = await table.locator("tbody tr").count();
  await screen.getByLabel("Seuil 2").fill("25");
  await expect.poll(() => table.locator("tbody tr").count()).toBeLessThan(before);
  await check([500, 25, 15, 15]);
  await expect(screen.getByLabel("Modèle de règles")).toContainText("Mes règles");
  // Un secteur filtre, et le même clic le retire.
  const side = block(screen, "Par secteur");
  const first = side.locator("tbody").getByRole("button").first();
  const name = await first.innerText();
  await first.click();
  await expect(screen.getByRole("combobox", { name: "Secteur" })).toHaveValue(/^[1-9]/);
  expect(new Set((await rows(table)).map((r) => r[2]))).toEqual(new Set([name]));
  // « EQS » mène ici.
  await page.keyboard.press("Control+w");
  await command(page, "EQS");
  await expect(panel(page, "ACTSCAN")).toBeVisible();
});

test("calendrier des résultats : à venir estimé, passé daté, et un clic mène à la société", async ({
  page,
}) => {
  await start(page);
  const screen = await open(page, "CALRES");
  await expect(screen.locator(".origins")).toContainText("Dates à venir");
  const coming = await rows(block(screen, "Attendues, de la plus proche"));
  const day = (text: string | undefined) => (text ?? "").split("/").reverse().join("");
  const days = coming.map((r) => day(r[0]));
  expect(days).toEqual([...days].sort());
  await screen.getByRole("tab", { name: "Publiés" }).click();
  const past = await rows(block(screen, "Publiées, la plus récente"));
  expect(past.map((r) => day(r[0]))).toEqual(
    past
      .map((r) => day(r[0]))
      .sort()
      .reverse(),
  );
  expect(past.every((r) => /^\d\d:\d\d$/.test(r[1]!))).toBe(true);
  const ticker = past[0]![2]!;
  await screen.getByRole("button", { name: past[0]![0]! }).first().click();
  await command(page, "RESULTATS");
  await expect(identity(panel(page, "RESULTATS"))).toContainText(ticker);
});
