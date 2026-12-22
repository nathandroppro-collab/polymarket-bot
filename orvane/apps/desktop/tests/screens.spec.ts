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

test("sans source, chaque écran annonce ce qui manque et n'affiche aucune valeur", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await open(page);
  const codes = await page.locator(".menu .waiting kbd").allTextContents();
  expect(codes.length).toBe(33);
  for (const code of codes) {
    await command(page, code);
    const screen = panel(page, code).filter({ visible: true });
    await expect(screen).toContainText("Source non connectée");
    const tabs = screen.getByRole("tab");
    for (let i = 0; i < (await tabs.count()); i++) {
      await tabs.nth(i).click();
      const values = await screen
        .locator("tbody td:not(:first-child), .matrix td, .figures dd, .leaf, .news li, .plot path")
        .evaluateAll((all) => all.map((e) => e.textContent).filter((s) => s !== "–"));
      expect(values, code).toEqual([]);
    }
    await page.keyboard.press("Control+w");
  }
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

test("le menu ouvre une fonction, se masque et le reste", async ({ page }) => {
  await open(page);
  await page.locator(".menu").getByRole("button", { name: "Calcul obligataire" }).click();
  await expect(panel(page, "OBLIG")).toBeVisible();
  await page.getByRole("button", { name: "Masquer le menu", exact: true }).click();
  await expect(page.locator(".menu")).toHaveCount(0);
  await page.waitForTimeout(400);
  await page.reload();
  await expect(page.locator(".dv-tab").first()).toBeVisible();
  await expect(page.locator("header")).toBeVisible();
  await expect(page.locator(".menu")).toHaveCount(0);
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
