import { expect, test, type Page } from "@playwright/test";

const tab = (page: Page, name: string) => page.locator(".dv-tab", { hasText: name });
const bar = (page: Page) => page.locator(".command input");
// Dockview garde en permanence une région d'annonce vide avec le même rôle.
const alert = (page: Page) => page.locator("[role=alert]:not(.dv-live-region-assertive)");
const saved = (page: Page) => expect(page.locator("footer [data-save=saved]")).toBeVisible();
const command = async (page: Page, line: string) => {
  await page.keyboard.press("Control+k");
  await bar(page).fill(line);
  await page.keyboard.press("Enter");
};

let errors: string[];
test.beforeEach(async ({ page }) => {
  errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto("/");
  await expect(tab(page, "Sources de données")).toBeVisible();
});
test.afterEach(() => expect(errors).toEqual([]));

test("la frappe directe ouvre la barre et lance une commande", async ({ page }) => {
  await page.keyboard.type("regl");
  await expect(bar(page)).toHaveValue("Regl");
  await page.keyboard.press("Enter");
  await expect(bar(page)).toHaveCount(0);
  await expect(page.locator("[data-panel=REGLAGES]")).toBeVisible();
});

test("une barre rouverte aussitôt garde la saisie", async ({ page }) => {
  // Retarde les images, comme sur une machine lente.
  await page.evaluate(() => {
    window.requestAnimationFrame = (f) => window.setTimeout(() => f(performance.now()), 300);
  });
  await command(page, "ESPACES");
  await expect(bar(page)).toHaveCount(0);
  await page.keyboard.press("d");
  await page.waitForTimeout(500);
  await expect(bar(page)).toBeFocused();
});

test("une commande future ou inconnue s'explique sans ouvrir de panneau", async ({ page }) => {
  const before = await page.locator(".dv-tab").count();
  await command(page, "XAUUSD ASSISTANT");
  await expect(alert(page)).toContainText("phase 10");
  await bar(page).fill("zzzz");
  await page.keyboard.press("Enter");
  await expect(alert(page)).toContainText("Aucune commande");
  await page.keyboard.press("Escape");
  await expect(page.locator(".dv-tab")).toHaveCount(before);
});

test("historique et complétion", async ({ page }) => {
  await command(page, "ESPACES");
  await page.keyboard.press("Control+k");
  await expect(page.locator(".command [role=option]").first()).toContainText("ESPACES");
  await expect(page.locator(".command [role=option]").first()).toContainText("Récentes");
  await bar(page).fill("dia");
  await page.keyboard.press("Tab");
  await expect(bar(page)).toHaveValue("DIAG");
});

test("la disposition revient après rechargement", async ({ page }) => {
  await tab(page, "Aide").click();
  await page.keyboard.press("Control+w");
  await expect(tab(page, "Aide")).toHaveCount(0);
  await command(page, "ESPACES");
  await saved(page);
  await page.waitForTimeout(400);
  await page.reload();
  await expect(tab(page, "Espaces de travail")).toBeVisible();
  await expect(tab(page, "Aide")).toHaveCount(0);
});

test("glisser un onglet change la disposition", async ({ page }) => {
  const groups = page.locator(".dv-groupview");
  await expect(groups).toHaveCount(5);
  const from = (await tab(page, "Transactions").boundingBox())!;
  const to = (await page.locator("[data-panel=SOURCES]").boundingBox())!;
  await page.mouse.move(from.x + 20, from.y + 10);
  await page.mouse.down();
  await page.mouse.move(from.x + 60, from.y + 60, { steps: 5 });
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 15 });
  await page.mouse.up();
  await expect(groups).toHaveCount(4);
});

test("focus, déplacement et agrandissement au clavier", async ({ page }) => {
  const active = page.locator(".dv-active-group .dv-active-tab");
  await tab(page, "Graphique").click();
  await page.keyboard.press("Alt+ArrowRight");
  await expect(active).toHaveText("BTC · Carnet d'ordres");
  await page.keyboard.press("Alt+Shift+ArrowLeft");
  await expect(page.locator(".dv-groupview")).toHaveCount(4);
  await page.keyboard.press("Alt+Shift+ArrowLeft");
  await expect(page.locator(".dv-groupview")).toHaveCount(5);
  const width = async () => (await page.locator("[data-panel=DOM]").boundingBox())!.width;
  await page.keyboard.press("Alt+Enter");
  await expect.poll(width).toBeGreaterThan(1200);
  await page.keyboard.press("Alt+Enter");
  await expect.poll(width).toBeLessThan(1000);
});

test("espaces : créer, dupliquer, renommer, supprimer, isoler les dispositions", async ({
  page,
}) => {
  const nav = page.locator("nav button");
  const ready = [
    ...["Marchés", "Order flow", "Options", "Économie"],
    ...["Devises", "Crypto", "Matières premières", "Entreprises", "Trading", "Replay"],
  ];
  await command(page, "ESPACE Or matin");
  await expect(nav).toHaveText(["Principal", ...ready, "Or matin"]);
  await tab(page, "Aide").click();
  await page.keyboard.press("Control+w");
  await nav.first().click();
  await expect(tab(page, "Aide")).toBeVisible();
  await nav.last().click();
  await expect(tab(page, "Aide")).toHaveCount(0);

  await command(page, "ESPACES");
  const row = (name: string) => page.locator("[data-panel=ESPACES] tbody tr", { hasText: name });
  await row("Principal").getByRole("button", { name: "Renommer" }).click();
  await page.locator("[data-panel=ESPACES] tbody input").fill("or MATIN");
  await page.keyboard.press("Enter");
  await expect(alert(page)).toHaveText("Un espace porte déjà ce nom.");
  await page.locator("[data-panel=ESPACES] tbody input").fill("Macro");
  await page.keyboard.press("Enter");
  await expect(nav).toHaveText(["Macro", ...ready, "Or matin"]);
  await row("Or matin").getByRole("button", { name: "Dupliquer" }).click();
  await expect(nav).toHaveText(["Macro", ...ready, "Or matin", "Or matin (copie)"]);
  await expect(tab(page, "Aide")).toHaveCount(0);
  await row("Or matin (copie)").getByRole("button", { name: "Supprimer" }).click();
  await page.getByRole("button", { name: "Confirmer la suppression" }).click();
  await expect(nav).toHaveText(["Macro", ...ready, "Or matin"]);
});

test("réglages : langue, thème et raccourci persistent", async ({ page }) => {
  await command(page, "REGLAGES");
  await page.getByLabel("Thème").selectOption("light");
  await page.getByRole("combobox", { name: "Langue" }).selectOption("en");
  await expect(tab(page, "Settings")).toBeVisible();
  const key = page.getByRole("button", { name: /Open the command bar/ });
  await key.click();
  await page.keyboard.press("Control+w");
  await expect(alert(page)).toContainText("Close the panel");
  await page.keyboard.press("Control+j");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(tab(page, "Data sources")).toBeVisible();
  await page.keyboard.press("Control+j");
  await expect(bar(page)).toBeVisible();
});

test("une disposition illisible est conservée et remplacée", async ({ page }) => {
  await saved(page);
  await page.evaluate(() => {
    const db = JSON.parse(localStorage.getItem("orvane.dev")!) as {
      workspaces: { layout: unknown }[];
    };
    db.workspaces[0]!.layout = { panels: {}, grid: "cassé" };
    localStorage.setItem("orvane.dev", JSON.stringify(db));
    // Empêche la page qui se ferme de réécrire une disposition valide.
    Storage.prototype.setItem = () => undefined;
  });
  await page.reload();
  await expect(alert(page)).toContainText("était illisible");
  await expect(tab(page, "Sources de données")).toBeVisible();
  const kept = await page.evaluate(() => localStorage.getItem("orvane.dev.rejected.1"));
  expect(kept).toContain("cassé");
  errors = [];
});

test("un échec d'enregistrement est signalé", async ({ page }) => {
  await saved(page);
  await page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new Error("disque plein");
    };
  });
  await tab(page, "Aide").click();
  await page.keyboard.press("Control+w");
  await expect(page.locator("footer [data-save=failed]")).toBeVisible();
  await expect(alert(page)).toContainText("disque plein");
});

test("tout panneau vide propose la frappe", async ({ page }) => {
  // La disposition de départ s'enrichit : fermer autant de panneaux qu'elle en ouvre.
  const count = await page.locator(".dv-tab").count();
  for (let i = 0; i < count; i += 1) await command(page, "FERMER");
  await expect(page.getByRole("heading", { name: "Espace vide" })).toBeVisible();
  await page.keyboard.type("aide");
  await page.keyboard.press("Enter");
  await expect(tab(page, "Aide")).toBeVisible();
});
