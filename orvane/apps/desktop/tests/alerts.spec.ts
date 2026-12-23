import { expect, test, type Page } from "@playwright/test";

const panel = (page: Page) => page.locator("[data-panel=ALERTES]");
const plain = (t: string) => t.replaceAll(/[\u00a0\u202f]/g, " ");
const open = async (page: Page) => {
  await page.goto("/?donnees-de-test");
  await expect(page.locator(".dv-tab").first()).toBeVisible();
  await page.keyboard.press("Control+k");
  await page.locator(".command input").fill("ALERTES");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Alt+Enter");
  await expect(panel(page).locator(".alerts tbody tr")).toHaveCount(5);
};
const row = (page: Page, name: string) =>
  panel(page).locator(".alerts tbody tr", { hasText: name });
const press = (page: Page, name: string) =>
  panel(page).getByRole("button", { name, exact: true }).click();

test("chaque alerte montre ses conditions, leur valeur et ses déclenchements", async ({ page }) => {
  await open(page);
  const gold = row(page, "Or en surchauffe");
  await expect(gold).toContainText("Surveillée");
  await expect(gold.locator(".condition")).toHaveCount(2);
  await expect(gold.locator(".condition").nth(1)).toContainText("et");
  await expect(row(page, "Vague").locator(".condition").nth(1)).toContainText("ou");
  await expect(gold.locator("small").first()).toHaveText(/\d/);
  await expect(page.locator("footer")).toContainText("4 alertes actives");
  // Un déclenchement choisi montre ses barres.
  const chart = panel(page).getByRole("img", { name: "Barres avant le déclenchement" });
  await expect(chart).toBeVisible();
  const lines = panel(page).locator("tr.choice");
  await expect(lines).toHaveCount(5);
  await lines.filter({ hasText: "SOL, cassure" }).click();
  await expect(panel(page).locator("h3", { hasText: "SOL, cassure" })).toContainText("4h");
});

test("une alerte créée se déclenche, prévient, puis s'arrête", async ({ page }) => {
  await open(page);
  const threshold = panel(page).getByLabel("Seuil");
  // Le seuil proposé n'est pas encore atteint.
  await expect(threshold).toHaveValue(/^1\d{5}$/);
  await threshold.fill("1 000");
  await panel(page).getByLabel("Nom de l'alerte").fill("Tout de suite");
  await press(page, "Créer l'alerte");
  const notice = page.locator(".notice", { hasText: "Tout de suite" });
  await expect(notice).toContainText(/BTC \d/);
  await expect(row(page, "Tout de suite")).toContainText("Déclenchée");
  await expect(page.locator("footer")).toContainText("4 alertes actives");
  // L'avis se voit depuis n'importe quel écran, et mène aux alertes.
  await page.keyboard.press("Control+k");
  await page.locator(".command input").fill("AIDE");
  await page.keyboard.press("Enter");
  await notice.getByRole("button", { name: "Voir" }).click();
  await expect(panel(page)).toBeVisible();
  await expect(notice).toHaveCount(0);
});

test("une alerte se met en pause, se modifie et se supprime", async ({ page }) => {
  await open(page);
  const target = row(page, "BTC, sommet");
  await target.getByRole("button", { name: "Pause" }).click();
  await expect(target).toContainText("En pause");
  await target.getByRole("button", { name: "Relancer" }).click();
  await expect(target).toContainText("Surveillée");
  await target.getByRole("button", { name: "Modifier" }).click();
  await expect(panel(page).getByLabel("Nom de l'alerte")).toHaveValue("BTC, sommet de la semaine");
  await panel(page).getByLabel("Seuil").fill("250000");
  await panel(page).getByLabel("Répétition").selectOption({ label: "Répétée, 1 h au moins" });
  await panel(page).getByLabel("Fin", { exact: true }).selectOption({ label: "Finit dans 4 h" });
  await press(page, "Enregistrer");
  await expect(panel(page).locator(".alerts tbody tr")).toHaveCount(5);
  expect(plain(await target.innerText())).toMatch(/BTC Cours > 250 000/);
  await expect(target).toContainText("Répétée, 1 h au moins");
  await target.getByRole("button", { name: "Supprimer" }).click();
  await expect(target).toHaveCount(0);
});

test("l'essai sur le passé compte, situe et dit ce qu'il ignore", async ({ page }) => {
  await open(page);
  await panel(page).getByLabel("Mesure").selectOption({ label: "RSI 14" });
  await press(page, "Essayer sur le passé");
  const facts = panel(page).locator(".figures dd");
  await expect(facts.first()).toHaveText(/^\d+$/);
  const count = Number(await facts.first().innerText());
  expect(count).toBeGreaterThan(0);
  const chart = panel(page).getByRole("img", { name: "Essai sur le passé" });
  await expect(chart.locator("circle")).toHaveCount(count);
  // Le carnet n'a pas de passé : avec « toutes à la fois », l'essai ne peut rien dire.
  await press(page, "+ Ajouter une condition");
  await panel(page).getByLabel("Mesure 2").selectOption({ label: "Écart entre achat et vente" });
  await press(page, "Essayer sur le passé");
  await expect(panel(page)).toContainText("l'essai ne peut rien dire");
  await expect(facts.first()).toHaveText("–");
  await press(page, "Une seule suffit");
  await press(page, "Essayer sur le passé");
  await expect(panel(page)).toContainText("Les déclenchements dus à ces conditions manquent");
  await expect(facts.first()).toHaveText(`${count}`);
  await press(page, "Fermer l'essai");
  await expect(chart).toHaveCount(0);
});

test("un refus du moteur se lit, et un marché ne garde que ses mesures", async ({ page }) => {
  await open(page);
  const measure = panel(page).getByLabel("Mesure");
  await expect(measure).not.toContainText("Financement");
  await measure.selectOption({ label: "Plus gros ordre en une minute" });
  await panel(page).getByLabel("Seuil").fill("500");
  await press(page, "Créer l'alerte");
  await expect(panel(page).getByRole("alert")).toContainText("10 000");
  await panel(page).getByLabel("Marché", { exact: true }).click();
  const finder = page.getByRole("dialog", { name: "Choisir une paire" });
  await finder.getByLabel("Chercher une paire").fill("XAU");
  await finder.getByRole("option").first().click();
  await expect(measure).toContainText("Financement");
  await expect(measure).toContainText("Liquidé");
});
