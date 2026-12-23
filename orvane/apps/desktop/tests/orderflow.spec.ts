import { expect, test, type Page } from "@playwright/test";

const panel = (page: Page, code: string) => page.locator(`[data-panel=${code}]`);
const command = async (page: Page, line: string) => {
  await page.keyboard.press("Control+k");
  await page.locator(".command input").fill(line);
  await page.keyboard.press("Enter");
};
/** Ouvre un écran en grand, avec des données de test. */
const open = async (page: Page, line: string) => {
  await page.goto("/?donnees-de-test");
  await expect(page.locator(".dv-tab").first()).toBeVisible();
  await command(page, line);
  await page.keyboard.press("Alt+Enter");
};
/** Pixels peints dans la couleur d'un élément du thème, dans le canevas du dessus, à partir de `top`. */
const inked = (page: Page, code: string, token: string, top = 0) =>
  panel(page, code)
    .locator("canvas")
    .last()
    .evaluate(
      (c: HTMLCanvasElement, { token, top }) => {
        const probe = document.createElement("canvas").getContext("2d")!;
        probe.fillStyle = getComputedStyle(document.documentElement).getPropertyValue(token).trim();
        probe.fillRect(0, 0, 1, 1);
        const [r, g, b] = probe.getImageData(0, 0, 1, 1).data;
        const from = Math.ceil((top * c.width) / c.clientWidth);
        const { data } = c.getContext("2d")!.getImageData(0, from, c.width, c.height - from);
        // Le bord d'une lettre est à demi transparent : il compte pour sa part.
        const near = (x: number, y: number) => Math.abs(x - y) < 6;
        let n = 0;
        for (let i = 0; i < data.length; i += 4)
          if (near(data[i]!, r!) && near(data[i + 1]!, g!) && near(data[i + 2]!, b!))
            n += data[i + 3]! / 255;
        return n;
      },
      { token, top },
    );

test("une zone tracée sur le graphique affiche son profil, se garde et s'efface", async ({
  page,
}) => {
  await open(page, "GRAPH");
  const chart = panel(page, "GRAPH");
  const readout = chart.locator(".readout");
  await expect(readout).toContainText("O ");
  const clear = chart.getByRole("button", { name: "Effacer la zone" });
  await expect(clear).toHaveCount(0);
  const box = (await chart.locator(".surface").boundingBox())!;
  const drag = async (from: number, to: number) => {
    await page.keyboard.down("Shift");
    await page.mouse.move(box.x + from, box.y + 100);
    await page.mouse.down();
    await page.mouse.move(box.x + to, box.y + 100, { steps: 4 });
    await page.mouse.up();
    await page.keyboard.up("Shift");
  };
  // Un simple clic ne fait pas de zone.
  await drag(300, 300);
  await expect(clear).toHaveCount(0);
  await drag(300, 600);
  await expect(readout).toContainText(/Zone : Vol .+ POC .+ VA .+ – .+ESTIMÉ/);
  await page.waitForTimeout(500);
  await page.reload();
  await expect(readout).toContainText("Zone : Vol");
  await clear.click();
  await expect(readout).not.toContainText("Zone");
});

test("un clic pendant qu'une barre s'ajoute ne trace aucune zone", async ({ page }) => {
  await page.clock.setFixedTime("2026-12-22T04:00:59Z");
  await open(page, "GRAPH");
  const chart = panel(page, "GRAPH");
  await expect(chart.locator(".readout")).toContainText("O ");
  const box = (await chart.locator(".surface").boundingBox())!;
  const [x, y] = [box.x + 300, box.y + 100];
  await page.keyboard.down("Shift");
  await page.mouse.move(x, y);
  await page.mouse.down();
  const before = await chart.locator(".readout").innerText();
  await page.clock.setFixedTime("2026-12-22T04:01:01Z");
  // Toutes les barres se décalent d'un rang : une autre passe sous la souris immobile.
  await expect(chart.locator(".readout")).not.toHaveText(before);
  await page.mouse.move(x + 1, y);
  await page.mouse.up();
  await page.keyboard.up("Shift");
  await expect(chart.getByRole("button", { name: "Effacer la zone" })).toHaveCount(0);
});

test("les niveaux et les POC se superposent au graphique", async ({ page }) => {
  // À cette heure, le POC tombe entre deux rangées de pixels : sans calage, sa ligne serait floue.
  await page.clock.setFixedTime("2026-12-22T04:00:00Z");
  await open(page, "GRAPH");
  const chart = panel(page, "GRAPH");
  await expect(chart.locator(".readout")).toContainText("O ");
  await page.mouse.move(0, 0);
  expect(await inked(page, "GRAPH", "--accent")).toBe(0);
  await chart.getByRole("button", { name: "POC", exact: true }).click();
  await expect.poll(() => inked(page, "GRAPH", "--accent")).toBeGreaterThan(200);
  await chart.getByRole("button", { name: "POC", exact: true }).click();
  await expect.poll(() => inked(page, "GRAPH", "--accent")).toBe(0);
});

test("le footprint affiche barres, options et signaux", async ({ page }) => {
  await open(page, "BTC FLOW 5m");
  const flow = panel(page, "FLOW").filter({ visible: true });
  await expect(flow.locator(".quality")).toContainText("ESTIMÉ · TEST");
  await expect(flow.locator(".readout")).toContainText(/Vol .+ Δ .+ POC/);
  await flow.getByRole("button", { name: "Réglages" }).click();
  const signals = flow.getByRole("button", { name: "Signaux" });
  await expect(signals).toHaveAttribute("aria-pressed", "true");
  await signals.click();
  await expect(signals).toHaveAttribute("aria-pressed", "false");
  // Le profil des barres visibles se lit sous le curseur, et disparaît quand on le retire.
  const box = (await flow.locator(".surface").boundingBox())!;
  const beside = () => page.mouse.move(box.x + box.width - 140, box.y + box.height / 3);
  await beside();
  await expect(flow.locator(".readout")).toContainText("Profil de la vue");
  await flow.getByRole("button", { name: "Profil de la vue" }).click();
  await beside();
  await expect(flow.locator(".readout")).not.toContainText("Profil de la vue");
  for (const name of ["Delta", "Volume", "Déséquilibres seuls"])
    await flow.getByLabel("Fond des cellules").selectOption({ label: name });
  await flow.getByRole("button", { name: "VWAP du jour" }).click();
  await expect(flow.locator(".readout")).toContainText(/Vol .+ Δ .+ POC/);
});

test("un panneau caché pendant un changement de réglages revient intact", async ({ page }) => {
  await open(page, "HEAT");
  const heat = panel(page, "HEAT").filter({ visible: true });
  await expect(heat.locator(".readout").first()).toContainText("carnet visible");
  await expect.poll(() => inked(page, "HEAT", "--muted")).toBeGreaterThan(20);
  const before = await inked(page, "HEAT", "--muted");
  await command(page, "SIGFLUX");
  // Le thème change les réglages alors que la heatmap n'est plus dans la page.
  await command(page, "THEME");
  await command(page, "THEME");
  await page.waitForTimeout(1500);
  await page.locator(".dv-tab", { hasText: "Heatmap de liquidité" }).click();
  await expect(heat.locator(".readout").first()).toContainText("carnet visible");
  await expect.poll(() => inked(page, "HEAT", "--muted")).toBeGreaterThan(before / 2);
});

test("les signaux se listent, se filtrent et se gardent", async ({ page }) => {
  await open(page, "BTC SIGFLUX 5m");
  await expect(page.locator(".dv-tab", { hasText: "BTC 5m · Signaux d'order flow" })).toBeVisible();
  const list = panel(page, "SIGFLUX").filter({ visible: true });
  const readout = list.locator(".readout");
  const count = async () => Number(/^\d+/.exec((await readout.textContent()) ?? "")?.[0] ?? -1);
  await expect.poll(count).toBeGreaterThan(20);
  const all = await count();
  await list.getByRole("button", { name: "Gros ordres" }).click();
  await expect.poll(count).toBeLessThan(all);
  for (const name of ["Suites", "Divergences", "Épuisements", "Extrêmes fragiles", "Absorptions"])
    await list.getByRole("button", { name }).click();
  await expect(readout).toContainText("0 signal");
  await page.waitForTimeout(500);
  await page.reload();
  await expect(list.getByRole("button", { name: "Suites" })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await list.getByRole("button", { name: "Suites" }).click();
  await expect.poll(count).toBeGreaterThan(0);
});

test("le carnet montre son équilibre, et les transactions un seul côté", async ({ page }) => {
  await open(page, "DOM");
  const book = panel(page, "DOM").filter({ visible: true });
  await expect(book.locator(".readout")).toContainText(/achats \d+ % du carnet visible/);
  await expect(book.getByRole("button", { name: "Cumul" })).toHaveAttribute("aria-pressed", "true");
  await book.getByLabel("Mur :").selectOption({ label: "Sans murs" });
  await page.keyboard.press("Alt+Enter");
  await command(page, "TAPE");
  const tape = panel(page, "TAPE").filter({ visible: true });
  await expect(tape.locator(".readout")).toContainText(/achats \d+ %/);
  // Sous la barre d'équilibre, qui garde ses deux couleurs. Peu de pixels d'un chiffre fin
  // ont exactement la couleur demandée.
  const lines = (token: string) => inked(page, "TAPE", token, 3);
  await expect.poll(() => lines("--sell")).toBeGreaterThan(5);
  await tape.getByRole("button", { name: "Achats", exact: true }).click();
  await expect.poll(() => lines("--sell")).toBe(0);
  await expect.poll(() => lines("--buy")).toBeGreaterThan(5);
});

test("la heatmap se fige, reprend et change de regroupement", async ({ page }) => {
  await open(page, "HEAT");
  const heat = panel(page, "HEAT").filter({ visible: true });
  await expect(heat.locator(".quality")).toContainText("ESTIMÉ · TEST");
  await expect.poll(() => heat.locator(".surface").getAttribute("data-api")).toBeTruthy();
  await expect(heat.locator(".readout")).toContainText("case 1 s");
  await heat.getByRole("button", { name: "24 h" }).click();
  await expect(heat.locator(".readout")).toContainText(/case (120|300) s/);
  await heat.getByRole("button", { name: "Figer" }).click();
  const follow = heat.getByRole("button", { name: "Reprendre le direct" });
  await follow.click();
  await expect(follow).toHaveCount(0);
});

test("la heatmap se règle : modèle, couleurs, seuils, bulles et colonnes", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await open(page, "HEAT");
  const heat = panel(page, "HEAT").filter({ visible: true });
  const look = (name: string) => heat.getByRole("button", { name, exact: true });
  await expect(look("Standard")).toHaveAttribute("aria-pressed", "true");
  await heat.getByRole("button", { name: "Réglages" }).click();
  const drawer = heat.getByRole("complementary", { name: "Réglages" });
  // Toucher un réglage quitte le modèle.
  await drawer.getByRole("button", { name: "Cuivre" }).click();
  await expect(look("Standard")).toHaveAttribute("aria-pressed", "false");
  await drawer.getByLabel("Contraste").fill("2.1");
  await drawer.getByLabel("Seuil bas").fill("70");
  await drawer.getByLabel("Taille minimale des ordres").selectOption({ index: 3 });
  await drawer.getByLabel("Dessin des bulles").selectOption({ label: "Anneau" });
  await drawer.getByLabel("Bandeau du bas").selectOption({ label: "Delta cumulé" });
  for (const name of ["VWAP du jour", "Chandeliers", "Cumul du carnet", "Montants écrits"])
    await drawer.getByRole("button", { name, exact: true }).click();
  // En dernier : c'est le réglage le plus lourd à dessiner sans carte graphique.
  await drawer.getByLabel("Lissage").selectOption({ label: "Fort" });
  await page.waitForTimeout(600);
  await page.reload();
  await heat.getByRole("button", { name: "Réglages" }).click();
  await expect(drawer.getByLabel("Contraste")).toHaveValue("2.1");
  await expect(drawer.getByLabel("Seuil bas")).toHaveValue("70");
  await expect(drawer.getByLabel("Lissage")).toHaveValue("2");
  await expect(drawer.getByRole("button", { name: "Cuivre" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect(errors).toEqual([]);
});

test("les modèles de la heatmap s'appliquent, et le curseur lit chaque zone", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await open(page, "HEAT");
  const heat = panel(page, "HEAT").filter({ visible: true });
  const look = (name: string) => heat.getByRole("button", { name, exact: true });
  for (const name of ["Murs", "Sobre", "Complet", "Standard", "Échanges"]) {
    await look(name).click();
    await expect(look(name)).toHaveAttribute("aria-pressed", "true");
  }
  // Le curseur lit le carnet passé, le volume échangé, le carnet du moment et le bandeau.
  const box = (await heat.locator(".surface").boundingBox())!;
  const readout = heat.locator(".readout");
  const at = (x: number, y: number) => page.mouse.move(box.x + x, box.y + y);
  await at(box.width / 3, 200);
  await expect(readout).toContainText(/\d\d:\d\d:\d\d .+ : /);
  await at(box.width - 230, 200);
  await expect(readout).toContainText("Échangé");
  await at(box.width - 120, 200);
  await expect(readout).toContainText(": Carnet");
  await at(box.width / 3, box.height - 40);
  await expect(readout).toContainText("CVD de la vue");
  expect(errors).toEqual([]);
});

test("la heatmap s'étire par ses axes et reste sombre dans le thème clair", async ({ page }) => {
  await open(page, "HEAT");
  const heat = panel(page, "HEAT").filter({ visible: true });
  const surface = heat.locator(".surface");
  await expect(heat.locator(".readout")).toContainText("case 1 s × 10,00");
  const box = (await surface.boundingBox())!;
  const drag = async (x: number, y: number, dx: number, dy: number) => {
    await page.mouse.move(box.x + x, box.y + y);
    await page.mouse.down();
    await page.mouse.move(box.x + x + dx, box.y + y + dy, { steps: 5 });
    await page.mouse.up();
  };
  await drag(box.width - 30, 200, 0, 250);
  await expect(heat.locator(".readout")).toContainText(/case 1 s × [2-9]\d,00/);
  await drag(400, box.height - 6, -300, 0);
  await expect(heat.locator(".readout")).toContainText(/case (5|10|20|30) s/);
  await expect(surface).toHaveAttribute("data-theme", "dark");
  const ground = () => surface.evaluate((e) => getComputedStyle(e).getPropertyValue("--ground"));
  const before = await ground();
  await page.evaluate(() => (document.documentElement.dataset["theme"] = "light"));
  expect(await ground()).toBe(before);
});

test("les profils couvrent la séance comme les vingt derniers jours", async ({ page }) => {
  await open(page, "PROFIL");
  const profile = panel(page, "PROFIL").filter({ visible: true });
  await expect(profile.locator(".readout")).toContainText("TPO");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  for (const label of ["5 jours", "20 jours", "Mois"]) {
    await profile.locator("select", { hasText: label }).selectOption({ label });
    await expect(profile.locator(".readout")).toContainText("TPO");
  }
  expect(errors).toEqual([]);
});

test("les niveaux rechargés se filtrent, et leur trace se voit sur la heatmap", async ({
  page,
}) => {
  // Une minute après le début d'un niveau : le précédent vient à peine de finir.
  await page.clock.setFixedTime("2026-12-23T17:01:10Z");
  await page.goto("/?donnees-de-test");
  await expect(page.locator(".dv-tab").first()).toBeVisible();
  await page.keyboard.press("Control+k");
  await page.locator(".command input").fill("ICEBERG");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Alt+Enter");
  const screen = page.locator("[data-panel=ICEBERG]").filter({ visible: true });
  const rows = screen.locator("table.data tbody tr");
  await expect(rows.nth(10)).toBeVisible();
  await expect(screen.locator(".quality")).toContainText("ESTIMÉ");
  await expect(rows.first()).toContainText("Tient");
  const all = await rows.count();
  await screen.getByRole("button", { name: "Vendeurs", exact: true }).click();
  await expect.poll(() => rows.count()).toBeLessThan(all);
  await expect(rows.filter({ hasText: "Acheteur" })).toHaveCount(0);
  await screen.getByRole("button", { name: "Tous", exact: true }).click();
  await screen.getByLabel("Score minimal").selectOption({ label: "score ≥ 75 %" });
  await expect.poll(() => rows.count()).toBeLessThan(all / 2);
  for (const text of await rows.locator(".part").allInnerTexts())
    expect(Number.parseInt(text)).toBeGreaterThanOrEqual(75);
  // Une heure où Orvane était fermé n'a pas de barre ; les autres en ont une, même vide.
  await expect(screen.locator(".figures")).toContainText("22,0");
});
