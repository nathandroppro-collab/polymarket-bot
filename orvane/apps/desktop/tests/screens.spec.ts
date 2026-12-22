import { expect, test, type Page } from "@playwright/test";

const command = async (page: Page, line: string) => {
  await page.keyboard.press("Control+k");
  await page.locator(".command input").fill(line);
  await page.keyboard.press("Enter");
};
/** Le clavier n'agit qu'une fois la disposition chargée. */
const open = async (page: Page, path = "/") => {
  await page.goto(path);
  await expect(page.locator(".dv-tab").first()).toBeVisible();
};
const panel = (page: Page, code: string) => page.locator(`[data-panel=${code}]`);

const PARTS = 6;
for (let part = 0; part < PARTS; part++)
  test(`sans source, un écran annonce ce qui manque et n'affiche aucune valeur, ${part + 1}/${PARTS}`, async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    await open(page);
    const all = await page.locator(".menu .waiting kbd").allTextContents();
    expect(all.length).toBe(107);
    for (const code of all.filter((_, i) => i % PARTS === part)) {
      await command(page, code);
      const screen = panel(page, code).filter({ visible: true });
      await expect(screen).toContainText("Source non connectée");
      const tabs = screen.getByRole("tab");
      for (let i = 0; i < (await tabs.count()); i++) {
        await tabs.nth(i).click();
        const values = await screen
          .locator(
            "tbody td:not(:first-child), .matrix td, .figures dd, .leaf, .news li, .plot path, .plot circle",
          )
          .evaluateAll((list) => list.map((e) => e.textContent).filter((s) => s !== "–"));
        expect(values, code).toEqual([]);
      }
      await page.keyboard.press("Control+w");
    }
    expect(errors).toEqual([]);
  });

test("les outils calculent sans valeur absurde", async ({ page }) => {
  test.setTimeout(60_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await open(page);
  const tools =
    "OPTION TERME TAYLOR CMPC SANTE COUVERTURE PIVOTS KELLY SEUIL MOYENNE VAR PROJECTION INTERETS UNITES HORLOGE ECHEANCES";
  for (const code of tools.split(" ")) {
    await command(page, code);
    const text = await panel(page, code).filter({ visible: true }).innerText();
    expect(text, code).not.toMatch(/NaN|∞|undefined|\|/);
    expect(text.length, code).toBeGreaterThan(60);
    await page.keyboard.press("Control+w");
  }
  await command(page, "OPTION");
  const option = panel(page, "OPTION");
  await option.getByLabel("Prix de marché").fill("3");
  await expect(option.locator("dd").last()).toHaveText("42,63 %");
  await command(page, "NOTES");
  await panel(page, "NOTES").getByRole("textbox").fill("Acheter sous 95 000");
  await page.keyboard.press("Control+w");
  await page.waitForTimeout(400);
  await page.reload();
  await expect(page.locator(".dv-tab").first()).toBeVisible();
  await command(page, "NOTES");
  await expect(panel(page, "NOTES").getByRole("textbox")).toHaveValue("Acheter sous 95 000");
  expect(errors).toEqual([]);
});

test("données de test : tri et filtre d'un tableau", async ({ page }) => {
  await open(page, "/?donnees-de-test");
  await command(page, "LISTE");
  const list = panel(page, "LISTE");
  await list.getByRole("button", { name: "Symbole" }).click();
  await expect(list.locator("tbody td").first()).toHaveText("XAUUSD");
  await list.getByRole("button", { name: "Symbole" }).click();
  await expect(list.locator("tbody td").first()).toHaveText("6E");
  await list.getByLabel("Filtrer").fill("eth");
  await expect(list.locator("tbody tr")).toHaveCount(1);
});

test("le menu reste affiché, cherche, replie et signale les fonctions ouvertes", async ({
  page,
}) => {
  await open(page);
  const menu = page.locator(".menu");
  await menu.getByRole("button", { name: "Calcul obligataire" }).click();
  await expect(panel(page, "OBLIG")).toBeVisible();
  await expect(menu.locator("[aria-current=true]")).toContainText("OBLIG");
  await menu.getByRole("searchbox").fill("kelly");
  await expect(menu.locator(".function")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(panel(page, "KELLY")).toBeVisible();
  await expect(menu.getByRole("searchbox")).toHaveValue("");
  await menu.getByRole("button", { name: "Tout replier" }).click();
  await expect(menu.locator(".function")).toHaveCount(0);
  await menu.getByRole("button", { name: /^Options/ }).click();
  await expect(menu.locator(".function")).toHaveCount(14);
  await page.waitForTimeout(400);
  await page.reload();
  await expect(menu.locator(".function")).toHaveCount(14);
});

test("les courbes de mêmes dates partagent leur repère", async ({ page }) => {
  await open(page, "/?donnees-de-test");
  await command(page, "VIX");
  const plots = panel(page, "VIX").locator(".plot");
  await expect(plots).not.toHaveCount(0);
  await command(page, "SENTIMENT");
  const mood = panel(page, "SENTIMENT").locator(".plot");
  await mood.first().hover();
  await expect(mood.nth(1).locator(".tip")).toBeVisible();
  await expect(plots).toHaveCount(0);
});

test("un modèle d'espace place ses panneaux", async ({ page }) => {
  await open(page);
  await command(page, "ESPACES");
  await page.getByLabel("Nom du nouvel espace").fill("Mon trading");
  await page.getByLabel("Modèle de disposition").selectOption({ label: "Trading" });
  await page.getByRole("button", { name: "Créer" }).click();
  await expect(page.locator(".dv-tab")).toHaveText([
    "Portefeuille",
    "Journal de trading",
    "Taille de position",
    "Ordres et positions",
    "Alertes",
    "Notes",
  ]);
});

test("taille de position : calcul, virgule, saisie refusée, mémoire", async ({ page }) => {
  await open(page);
  await command(page, "RISQUE");
  const risk = panel(page, "RISQUE");
  await risk.getByLabel("Entrée").fill("100");
  await risk.getByLabel("Stop").fill("97,5");
  await expect(risk.locator("dd").nth(1)).toHaveText("40");
  await risk.getByLabel("Stop").fill("abc");
  await expect(risk.getByLabel("Stop")).toHaveAttribute("aria-invalid", "true");
  await expect(risk.locator("dd").nth(1)).toHaveText("40");
  await page.waitForTimeout(400);
  await page.reload();
  await expect(page.locator(".dv-tab").first()).toBeVisible();
  await expect(risk.getByLabel("Stop")).toHaveValue("97,5");
});

test("le journal survit à la fermeture du panneau et au rechargement", async ({ page }) => {
  await open(page);
  await command(page, "JOURNAL");
  const journal = panel(page, "JOURNAL");
  const add = async (exit: string) => {
    await journal.getByLabel("Symbole").fill("btc");
    await journal.getByLabel("Entrée").fill("100");
    await journal.getByLabel("Sortie").fill(exit);
    await journal.getByRole("button", { name: "Ajouter le trade" }).click();
  };
  await add("110");
  await add("96");
  await expect(journal.locator("dd").nth(1)).toHaveText("+6,00");
  await page.keyboard.press("Control+w");
  await expect(journal).toHaveCount(0);
  await page.waitForTimeout(400);
  await page.reload();
  await expect(page.locator(".dv-tab").first()).toBeVisible();
  await command(page, "JOURNAL");
  await expect(journal.locator("dd").nth(0)).toHaveText("2");
  await journal.getByRole("button", { name: "Supprimer" }).first().click();
  await expect(journal.locator("dd").nth(1)).toHaveText("+10,00");
});
