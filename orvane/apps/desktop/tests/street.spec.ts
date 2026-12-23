import { expect, test, type Locator, type Page } from "@playwright/test";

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
const number = (text: string | undefined) => {
  const [, value = "", unit = ""] = /^([-+]?[\d ]+(?:,\d+)?) ?(Md|M|k|%)?/.exec(text ?? "") ?? [];
  const scale = { Md: 1e9, M: 1e6, k: 1e3 }[unit] ?? 1;
  return Number(value.replaceAll(" ", "").replace(",", ".")) * scale;
};
const fact = async (where: Locator, name: string) =>
  plain(
    await where
      .locator("dl.figures > div", { has: where.page().getByText(name, { exact: true }) })
      .first()
      .locator("dd")
      .innerText(),
  );
const legend = (where: Locator) => where.locator(".legend > span");
const descending = (values: number[]) => expect(values).toEqual([...values].sort((a, b) => b - a));

test("volatilité : la prime se recalcule, et un niveau du VIX montre la suite", async ({
  page,
}) => {
  const screen = await open(page, "VIX");
  const [vix, real] = [await fact(screen, "VIX"), await fact(screen, "S&P 500 réalisée, 20 j")];
  const premium = number(await fact(screen, "Prime des options"));
  expect(premium).toBeCloseTo(number(vix) - number(real), 1);
  const list = await rows(block(screen, "Indices, en points"));
  expect(list[0]?.[1]).toBe(vix);
  await screen.getByRole("tab", { name: "Et ensuite" }).click();
  const levels = block(screen, "Le S&P 500 ensuite");
  // Le niveau du jour est choisi d'avance.
  await expect(levels.locator("tr[aria-selected=true]")).toHaveCount(1);
  const shares = (await rows(levels)).map((r) => number(r[1]));
  expect(Math.abs(shares.reduce((n, v) => n + v, 0) - 100)).toBeLessThan(4);
  await levels.getByRole("button", { name: "40 et plus" }).click();
  await expect(legend(block(screen, "dans l'année qui suit")).first()).toHaveText(
    "VIX de 40 et plus",
  );
  const peaks = await rows(block(screen, "Grandes frayeurs"));
  descending(peaks.map((r) => number(r[1])));
  await expect(block(screen, "VIX depuis 1990").locator("svg > g > circle")).toHaveCount(
    peaks.length,
  );
});

test("ventes à découvert : classement, recherche et division d'actions", async ({ page }) => {
  const screen = await open(page, "DECOUVERT");
  const table = screen.locator("section").first();
  descending((await rows(table)).map((r) => number(r[5])));
  await screen.getByLabel("Classement").selectOption({ label: "Les plus fortes hausses" });
  await expect(table.locator("h3")).toHaveText("Les plus fortes hausses");
  descending((await rows(table)).map((r) => number(r[3])));
  // La recherche passe outre le volume demandé, et cherche aussi dans les noms.
  await screen.getByLabel("Volume moyen d'une séance").selectOption({ index: 4 });
  await screen.getByLabel("Titre ou société").fill("coinb");
  await expect(table.locator("tbody tr")).toHaveCount(1);
  await expect(screen.locator("h3", { hasText: "COIN, Coinbase" })).toBeVisible();
  await screen.getByLabel("Titre ou société").fill("meta");
  const [meta] = await rows(table);
  expect([meta?.[0], meta?.[4]]).toEqual(["META", "–"]);
  await expect(screen).toContainText("Division d'actions");
  const position = number(await fact(screen, "Position, actions"));
  const days = position / number(await fact(screen, "Volume moyen"));
  expect(number(await fact(screen, "Jours de rachat")) / days).toBeCloseTo(1, 1);
});

test("ventes à découvert : sans fichier, l'écran dit quoi télécharger", async ({ page }) => {
  await page.goto("/?donnees-de-test&vide");
  await expect(page.locator(".dv-tab").first()).toBeVisible();
  await command(page, "DECOUVERT");
  const screen = panel(page, "DECOUVERT");
  await expect(screen).toContainText("Relevés à télécharger soi-même");
  await expect(screen.locator(".address")).toHaveCount(2);
  await expect(screen.locator("tbody, .plot")).toHaveCount(0);
  // Un fichier inconnu est refusé, et l'écran le dit.
  await screen.getByLabel("Ajouter des fichiers…").setInputFiles({
    ...{ name: "autre.csv", mimeType: "text/csv", buffer: Buffer.from("a|b") },
  });
  await expect(screen.getByRole("status")).toHaveText("0 fichier ajouté, 1 non reconnu");
});

test("stocks d'énergie : une région se choisit dans le tableau", async ({ page }) => {
  const screen = await open(page, "STOCKS");
  const chart = block(screen, "Brut commercial, millions");
  await expect(legend(chart)).toHaveText([/États-Unis/, /Moyenne \d{4}-\d{4}/, /Plus bas/]);
  const regions = block(screen, "Brut par région");
  await regions.getByRole("button", { name: "Golfe du Mexique" }).click();
  await expect(legend(chart).first()).toHaveText("Golfe du Mexique");
  await expect(screen.getByLabel("Région")).toHaveValue("3");
  await screen.getByRole("tab", { name: "Gaz naturel" }).click();
  const all = await rows(block(screen, "Par région"));
  const level = number(await fact(screen, "En stock"));
  expect(number(all[0]?.[1])).toBe(level);
  // Le sud réunit ses cavernes de sel et ses autres réservoirs dans les vrais chiffres.
  await block(screen, "Par région").getByRole("button", { name: "Pacifique" }).click();
  await expect(legend(block(screen, "Gaz en stock")).first()).toHaveText("Pacifique");
});

test("électricité : quatre zones au plus, et les parts de la production font cent", async ({
  page,
}) => {
  const screen = await open(page, "ELECTRICITE");
  const chart = block(screen, "Heure par heure");
  await expect(legend(chart)).toHaveCount(4);
  await screen.getByRole("button", { name: "Pologne" }).click();
  await expect(legend(chart)).toHaveCount(4);
  await expect(legend(chart).last()).toHaveText("Pologne");
  await expect(chart.locator(".aim")).toContainText("Maintenant");
  for (const name of ["Pologne", "Espagne", "Italie du Nord"])
    await screen.getByRole("button", { name }).click();
  // La dernière zone reste : un graphique vide ne dirait rien.
  await screen.getByRole("button", { name: "Allemagne" }).click();
  await expect(chart.locator("path[stroke]")).toHaveCount(1);
  await screen.getByRole("tab", { name: "Production" }).click();
  const list = await rows(block(screen, "Par filière"));
  const shares = list.map((r) => number(r[2]));
  expect(Math.abs(shares.reduce((n, v) => n + v, 0) - 100)).toBeLessThan(4);
  const [load, made] = [await fact(screen, "Consommation"), await fact(screen, "Production")];
  expect(number(await fact(screen, "Solde"))).toBeCloseTo(number(made) - number(load), 0);
});

test("dettes souveraines : la grille trace, et l'écart change de référence", async ({ page }) => {
  const screen = await open(page, "SOUVERAINS");
  const grid = block(screen, "un clic trace l'échéance");
  const chart = block(screen, "Échéances choisies");
  await expect(legend(chart)).toHaveCount(4);
  // Japon, trente ans.
  await grid.locator("tbody tr").nth(2).locator("td").last().click();
  await expect(legend(chart).last()).toHaveText("Japon, 30 ans");
  const list = await rows(block(screen, "Dix ans, variations"));
  const of = (name: string) => list.find((r) => r[0] === name)!;
  const spread = (number(of("États-Unis")[1]) - number(of("Allemagne")[1])) * 100;
  expect(number(of("États-Unis")[5])).toBeCloseTo(spread, -1);
  await screen.getByRole("tab", { name: "Écarts à dix ans" }).click();
  const far = block(screen, "Tous les pays");
  const before = (await rows(far)).find((r) => r[0] === "États-Unis")!;
  await screen.getByLabel("Écart avec").selectOption({ label: "contre États-Unis" });
  await expect(far.getByText("États-Unis")).toHaveCount(0);
  const after = (await rows(far)).find((r) => r[0] === "Allemagne")!;
  expect(number(after[1])).toBe(-number(before[1]));
});

test("météo : la pondération et le lieu changent les chiffres", async ({ page }) => {
  const screen = await open(page, "METEO");
  const heat = await fact(screen, "Chauffage");
  await screen
    .getByLabel("Pondération")
    .selectOption({ label: "Pondéré par le chauffage au fioul" });
  await expect.poll(() => fact(screen, "Chauffage")).not.toBe(heat);
  // La climatisation n'a qu'une pondération : elle reste.
  await expect(block(screen, "climatisation").locator("tbody tr")).toHaveCount(10);
  await screen.getByRole("tab", { name: "Prévisions" }).click();
  await screen.getByRole("button", { name: "Odessa" }).click();
  await expect(screen.locator("h3", { hasText: "Odessa, °C" })).toBeVisible();
  await expect(block(screen, "Odessa, °C").locator(".aim")).toContainText("Prévision");
});

test("récoltes : le tableau et les boutons choisissent la même", async ({ page }) => {
  const screen = await open(page, "AGRI");
  await block(screen, "Bilan mondial").getByRole("button", { name: "Soja" }).click();
  await expect(screen.locator(".tools").getByRole("button", { name: "Soja" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  const [stocks, used] = [await fact(screen, "Stocks de fin"), await fact(screen, "Consommation")];
  const cover = number(await fact(screen, "Stocks / consommation"));
  expect(cover).toBeCloseTo((number(stocks) / number(used)) * 100, 0);
  const growers = await rows(block(screen, "producteurs et exportateurs"));
  descending(growers.map((r) => number(r[1])));
  expect(growers[0]?.[0]).toBe("Brésil");
});

test("prévisions : les points de la Fed, les révisions de la BCE et le monde", async ({ page }) => {
  const screen = await open(page, "CONSENSUS");
  const dots = block(screen, "Taux jugé approprié");
  // Dix-neuf membres par horizon.
  const horizons = await dots.locator("svg > g:has(circle)").count();
  await expect(dots.locator("circle")).toHaveCount(horizons * 19);
  await screen.getByLabel("Réunion").selectOption({ index: 1 });
  await expect(dots.locator("h3")).not.toContainText("undefined");
  const table = block(screen, "un clic trace la ligne");
  await table.getByRole("button", { name: "Chômage" }).click();
  await expect(screen.locator("h3", { hasText: "Chômage : médiane" })).toBeVisible();
  // Quatre lectures par variable, choisies ensemble.
  await expect(table.locator("tr[aria-selected=true]")).toHaveCount(4);

  await screen.getByRole("tab", { name: "BCE" }).click();
  const staff = block(screen, "Projections de");
  const now = (await rows(staff)).find((r) => r[0] === "Croissance du PIB")!;
  await screen.getByLabel("Exercice").selectOption({ index: 1 });
  const old = (await rows(staff)).find((r) => r[0] === "Croissance du PIB")!;
  expect(number(now[5])).toBeCloseTo(number(now[1]) - number(old[1]), 1);

  await screen.getByRole("tab", { name: "Monde" }).click();
  const growth = block(screen, "Croissance du PIB");
  await block(screen, "Pays, croissance").getByRole("button", { name: "Brésil" }).click();
  await expect(legend(growth).last()).toHaveText("Brésil");
  await expect(legend(growth)).toHaveCount(4);
});

test("annonces : émetteur, recherche et lien", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const screen = await open(page, "ACTU");
  const table = block(screen, "Annonces officielles");
  await screen.getByLabel("Émetteur").selectOption({ label: "OKX" });
  for (const r of await rows(table)) expect(r[2]).toBe("OKX");
  await screen.getByLabel("Émetteur").selectOption({ index: 0 });
  await screen.getByLabel("Chercher un mot").fill("n° 42");
  await expect(table.locator("tbody tr")).toHaveCount(1);
  await table.getByRole("button").last().click();
  await screen.getByRole("button", { name: "Copier le lien" }).click();
  await expect(screen.getByRole("button", { name: "Lien copié" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("https://exemple.test/18");
});
