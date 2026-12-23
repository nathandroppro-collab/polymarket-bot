import { expect, test, type Page } from "@playwright/test";

const panel = (page: Page, code: string) =>
  page.locator(`[data-panel=${code}]`).filter({ visible: true });
const plain = (t: string) => t.replaceAll(/[\u00a0\u202f]/g, " ");
const press = (page: Page, name: string) =>
  panel(page, "REPLAY").getByRole("button", { name, exact: true }).click();
/** Page « Replay », avec le deuxième enregistrement ouvert. */
const open = async (page: Page) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto("/?donnees-de-test");
  await page.locator("nav button", { hasText: "Replay" }).click();
  await panel(page, "REPLAY").locator("tbody tr").nth(1).click();
  await expect(panel(page, "REPLAY").locator(".timeline-past")).toBeVisible();
};
/** Heure rejouée, en millisecondes depuis minuit. */
const clock = async (page: Page) => {
  const [h, m, s] = (await panel(page, "REPLAY").locator(".transport time b").innerText())
    .replace(",", ".")
    .split(":")
    .map(Number);
  return Math.round(((h! * 60 + m!) * 60 + s!) * 1000);
};

test("un enregistrement se rejoue dans tous les panneaux du groupe", async ({ page }) => {
  await open(page);
  for (const code of ["HEAT", "FLOW", "DOM"]) {
    await expect(panel(page, code).locator(".quality").first()).toContainText("REPLAY");
    await expect(panel(page, code).locator(".picker")).toHaveText("REPLAY BTC/USDT");
  }
  await expect(page.locator(".replay-chip")).toContainText("REPLAY");
  // Pas à pas : exactement une minute, puis une transaction de plus.
  const before = await clock(page);
  await press(page, "+1 min");
  await expect.poll(() => clock(page)).toBe(before + 60_000);
  await press(page, "+1 transaction");
  await expect.poll(() => clock(page)).toBeGreaterThan(before + 60_000);
  // Lecture à dix fois la vitesse, puis pause : l'heure s'arrête.
  await press(page, "×10");
  await press(page, "▶ Lire");
  await expect.poll(() => clock(page), { timeout: 8000 }).toBeGreaterThan(before + 75_000);
  await panel(page, "REPLAY").locator(".transport-play").click();
  await expect(panel(page, "REPLAY").locator(".transport-play")).toHaveText("▶ Lire");
  const paused = await clock(page);
  await page.waitForTimeout(400);
  expect(await clock(page)).toBe(paused);
  // Un clic sur la courbe mène à cet instant.
  const box = (await panel(page, "REPLAY").locator(".timeline").boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect.poll(async () => Math.abs((await clock(page)) - paused)).toBeGreaterThan(3_600_000);
});

test("un panneau qui passe au replay perd aussitôt les ordres du direct", async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto("/?donnees-de-test");
  await page.locator("nav button", { hasText: "Replay" }).click();
  const heat = panel(page, "HEAT");
  await expect(heat.locator(".picker")).toHaveText("BTC/USDT");
  await expect(heat.locator(".trade-chip").first()).toBeAttached();
  // Étiquettes encore posées deux images après que le panneau a changé de marché.
  const left = heat.evaluate(
    (root) =>
      new Promise<string[]>((done) => {
        const chips = () => [...root.querySelectorAll(".trade-chip")].map((c) => c.textContent);
        const watch = new MutationObserver(() => {
          if (!root.querySelector(".picker")?.textContent.includes("REPLAY")) return;
          watch.disconnect();
          requestAnimationFrame(() => requestAnimationFrame(() => done(chips())));
        });
        watch.observe(root, { subtree: true, childList: true, characterData: true });
      }),
  );
  await panel(page, "REPLAY").locator("tbody tr").nth(1).click();
  expect(await left).toEqual([]);
  await expect(heat.locator(".quality").first()).toContainText("REPLAY");
  await expect(heat.locator(".trade-chip")).toHaveCount(0);
});

test("la suite de la période ne se montre que si on le demande", async ({ page }) => {
  await open(page);
  const box = (await panel(page, "REPLAY").locator(".timeline").boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.4, box.y + box.height / 2);
  const next = panel(page, "REPLAY").locator(".timeline-next");
  const moments = panel(page, "REPLAY")
    .locator("section", { hasText: "Moments" })
    .locator("tbody tr");
  await expect.poll(() => moments.count()).toBeGreaterThan(2);
  const known = await moments.count();
  expect((await next.getAttribute("d"))!.length).toBeLessThan(30);
  await panel(page, "REPLAY").getByLabel("Montrer la suite").check();
  await expect.poll(async () => (await next.getAttribute("d"))!.length).toBeGreaterThan(1000);
  await expect.poll(() => moments.count()).toBeGreaterThan(known);
});

test("le compte du replay est séparé de celui du direct", async ({ page }) => {
  await open(page);
  const ticket = panel(page, "TICKET");
  await expect(ticket).toContainText("COMPTE DU REPLAY");
  await expect(ticket).toContainText("Positions, 0");
  await ticket.locator(".order-send").click();
  // Le temps est arrêté : l'ordre attend.
  await expect(ticket.locator("tr[data-order]").first()).toContainText("En route");
  await press(page, "+1 s");
  await expect(ticket).toContainText("Positions, 1");
  await ticket.getByRole("button", { name: "Fermer 100 % BTC" }).click();
  await press(page, "+1 s");
  await expect(ticket).toContainText("Positions, 0");
  await ticket.getByRole("tab", { name: "Trades finis" }).click();
  await expect(ticket.locator("table tbody tr")).toHaveCount(1);
  // Le direct garde les siens.
  await press(page, "Fermer le replay");
  await expect(ticket.locator(".quality")).toContainText("COMPTE SIMULÉ");
  await expect(ticket.locator(".picker")).toHaveText("BTC/USDT");
  expect(await ticket.locator("table tbody tr").count()).toBeGreaterThan(5);
  await page.locator(".dv-tab", { hasText: "Journal de trading" }).click();
  await panel(page, "JOURNAL").getByRole("button", { name: "Compte du replay" }).click();
  await expect(panel(page, "JOURNAL").locator(".scroll.fixed tbody tr")).toHaveCount(1);
});

test("les options suivent le replay, sauf à l'aveugle", async ({ page }) => {
  await open(page);
  await page.keyboard.press("Control+k");
  await page.locator(".command input").fill("OPTIONS");
  await page.keyboard.press("Enter");
  const chain = panel(page, "OPTIONS");
  await expect(chain.locator(".quality").first()).toContainText("LIVE");
  const underlying = chain.getByLabel("Sous-jacent");
  await underlying.selectOption({ label: "REPLAY ETH" });
  const tag = chain.locator(".quality").first();
  await expect(tag).toContainText("REPLAY · enregistrement TEST");
  // L'heure de la chaîne est celle du replay, qui est arrêté : elle ne bouge pas.
  const chip = (await page.locator(".replay-chip time").innerText()).slice(0, 5);
  await expect(tag).toContainText(chip);
  // Fermé, le replay rend la main au direct.
  await page.locator(".replay-chip").click();
  await press(page, "Fermer le replay");
  await page.locator(".dv-tab", { hasText: /^Chaîne d'options/ }).click();
  await expect(chain.locator(".quality").first()).toContainText("LIVE");
  await expect(underlying.locator("option")).toHaveCount(2);
  await page.locator(".dv-tab", { hasText: /^Replay$/ }).click();
  await press(page, "Exercice à l'aveugle");
  await expect(panel(page, "REPLAY")).toContainText("date cachée");
  await page.locator(".dv-tab", { hasText: /^Chaîne d'options/ }).click();
  await expect(underlying.locator("option")).toHaveCount(2);
});

test("un exercice à l'aveugle cache le marché et la date", async ({ page }) => {
  await open(page);
  await press(page, "Exercice à l'aveugle");
  const replay = panel(page, "REPLAY");
  await expect(replay).toContainText("date cachée");
  await expect(panel(page, "DOM").locator(".picker")).toHaveText("REPLAY X/USDT");
  await expect(replay.locator(".timeline-past")).toBeVisible();
  for (const code of ["REPLAY", "TICKET", "HEAT", "FLOW", "DOM"]) {
    const text = plain(await panel(page, code).innerText());
    expect(text).not.toMatch(/BTC|ETH|202\d/);
  }
  await expect(replay.locator("input[type=datetime-local]")).toHaveCount(0);
  await press(page, "Montrer la réponse");
  await expect(replay).toContainText("C'était BTC/USDT");
});

test("un panneau dont le replay est fermé propose de revenir au direct", async ({ page }) => {
  await open(page);
  await expect(panel(page, "DOM").locator(".picker")).toHaveText("REPLAY BTC/USDT");
  await expect(page.locator("[data-save=saved]")).toBeVisible();
  await page.reload();
  const dom = panel(page, "DOM");
  await expect(dom).toContainText("Ce replay n'est pas ouvert");
  await dom.getByRole("button", { name: "Revenir au direct" }).click();
  await expect(dom.locator(".picker")).toHaveText("BTC/USDT");
  // Les panneaux du même groupe le suivent.
  await expect(panel(page, "FLOW").locator(".picker")).toHaveText("BTC/USDT");
});
