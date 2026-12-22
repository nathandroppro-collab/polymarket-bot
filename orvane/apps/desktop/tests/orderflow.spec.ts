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
/** Pixels peints dans la couleur d'un élément du thème, dans le canevas du dessus. */
const inked = (page: Page, code: string, token: string) =>
  panel(page, code)
    .locator("canvas")
    .last()
    .evaluate((c: HTMLCanvasElement, name) => {
      const probe = document.createElement("canvas").getContext("2d")!;
      probe.fillStyle = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
      probe.fillRect(0, 0, 1, 1);
      const [r, g, b] = probe.getImageData(0, 0, 1, 1).data;
      const { data } = c.getContext("2d")!.getImageData(0, 0, c.width, c.height);
      let n = 0;
      for (let i = 0; i < data.length; i += 4)
        if (data[i] === r && data[i + 1] === g && data[i + 2] === b && data[i + 3] === 255) n++;
      return n;
    }, token);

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

test("les niveaux et les POC se superposent au graphique", async ({ page }) => {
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
  await flow.getByRole("button", { name: "Options" }).click();
  const signals = flow.getByRole("button", { name: "Signaux" });
  await expect(signals).toHaveAttribute("aria-pressed", "true");
  await signals.click();
  await expect(signals).toHaveAttribute("aria-pressed", "false");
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
  await heat.getByLabel("Bulles").selectOption({ index: 0 });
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
