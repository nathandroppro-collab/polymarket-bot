import { expect, test, type Page } from "@playwright/test";

const panel = (page: Page, code: string) =>
  page.locator(`[data-panel=${code}]`).filter({ visible: true });
const plain = (t: string) => t.replaceAll(/[\u00a0\u202f]/g, " ");
/** « +0,05 », « 103 497,96 » ou « 12,5 $ · 0,5 % » en nombre : le premier seul. */
const number = (t: string) =>
  Number(
    plain(t)
      .split("·")[0]!
      .replaceAll(/[^\d,.+-]/g, "")
      .replace(",", "."),
  );
const command = async (page: Page, line: string) => {
  await page.keyboard.press("Control+k");
  await page.locator(".command input").fill(line);
  await page.keyboard.press("Enter");
};
const open = async (page: Page) => {
  await page.goto("/?donnees-de-test");
  await expect(page.locator(".dv-tab").first()).toBeVisible();
};
const ticket = async (page: Page) => {
  await open(page);
  await command(page, "TICKET");
  await page.keyboard.press("Alt+Enter");
  await expect(panel(page, "TICKET").locator(".order-sides b").first()).toHaveText(/\d/);
};
const row = (page: Page, symbol: string) =>
  panel(page, "TICKET").locator(`tr[data-symbol="${symbol}"]`);
const figure = async (page: Page, name: string) =>
  number(
    await panel(page, "TICKET")
      .locator(".figures > div", { has: page.locator("dt", { hasText: name }) })
      .first()
      .locator("dd")
      .innerText(),
  );
const press = (page: Page, name: string) =>
  panel(page, "TICKET").getByRole("button", { name, exact: true }).click();
const orders = (page: Page) => panel(page, "TICKET").locator("tr[data-order]");

test("un achat au marché pose son stop et ses objectifs", async ({ page }) => {
  await ticket(page);
  await expect(panel(page, "TICKET")).toContainText("aucun ordre réel");
  const form = panel(page, "TICKET").locator(".order");
  await panel(page, "TICKET").getByLabel("Symbole").click();
  const finder = page.getByRole("dialog", { name: "Choisir une paire" });
  await finder.getByLabel("Chercher une paire").fill("SOL");
  await finder.getByRole("option").first().click();
  await expect(form.locator(".order-send")).toContainText("SOL");
  await form.getByLabel("Montant, $").fill("1000");
  await press(page, "+ Objectif de sortie");
  await expect(form.getByLabel("Objectif 1", { exact: true })).toHaveValue("2");
  // Deux fois le risque de 1 % : gain visé à 2 %, frais déduits.
  expect(await figure(page, "Gain / perte")).toBeGreaterThan(1.4);
  await form.locator(".order-send").click();
  const held = row(page, "SOLUSDT");
  await expect(held).toBeVisible();
  const cells = (await held.locator("td").allInnerTexts()).map(plain);
  const [entry, stop, amount] = [number(cells[2]!), number(cells[5]!), number(cells[8]!)];
  expect(stop / entry).toBeCloseTo(0.99, 3);
  expect(Math.abs(amount - 1000)).toBeLessThan(5);
  const own = orders(page).filter({ hasText: "SOL" });
  await expect(own).toHaveCount(2);
  await expect(own.filter({ hasText: "Protection" })).toHaveCount(1);
  // Fermer la position annule ses sorties, et le trade rejoint l'historique.
  await held.getByRole("button", { name: "Fermer 100 % SOL" }).click();
  await expect(held).toHaveCount(0);
  await expect(own).toHaveCount(0);
  await panel(page, "TICKET").getByRole("tab", { name: "Trades finis" }).click();
  await expect(panel(page, "TICKET").locator("tbody tr").first()).toContainText("SOL");
  await panel(page, "TICKET").getByRole("tab", { name: "Journal d'audit" }).click();
  await expect(
    panel(page, "TICKET").locator("tbody tr", { hasText: "Exécution" }).first(),
  ).toContainText("frais");
});

test("un stop qui ne couvre pas toute la position le dit, et fermer reste à portée", async ({
  page,
}) => {
  await ticket(page);
  const held = row(page, "BTCUSDT");
  const stop = held.locator("td").nth(5);
  await expect(stop.locator(".partial")).toHaveCount(0);
  // Un second achat du même montant, sans stop : la moitié de la position n'est plus couverte.
  const form = panel(page, "TICKET").locator(".order");
  const amount = number(plain(await held.locator("td").nth(8).innerText()));
  await form.getByLabel("Montant, $").fill(`${amount}`);
  await form.getByRole("button", { name: "Oui", exact: true }).click();
  await form.locator(".order-send").click();
  await expect(stop.locator(".partial")).toHaveText(/ ?(49|50|51) ?%/);
  // Dans un panneau étroit, le bouton reste dans le cadre.
  const close = held.getByRole("button", { name: "Fermer 100 % BTC" });
  const [button, frame] = await Promise.all([
    close.boundingBox(),
    panel(page, "TICKET").boundingBox(),
  ]);
  expect(button!.x + button!.width).toBeLessThanOrEqual(frame!.x + frame!.width);
  await close.click();
  await expect(held).toHaveCount(0);
});

test("une taille par risque perd ce qui est prévu, pas plus", async ({ page }) => {
  await ticket(page);
  const form = panel(page, "TICKET").locator(".order");
  await press(page, "Risque");
  await form.getByLabel("Risque, % du capital").fill("0,5");
  const equity = await figure(page, "Valeur");
  await expect.poll(() => figure(page, "Perte au stop")).toBeGreaterThan(equity * 0.0049);
  expect(await figure(page, "Perte au stop")).toBeLessThanOrEqual(equity * 0.005 + 0.01);
  // Un stop deux fois plus loin : un ordre environ deux fois plus petit, la même perte.
  const amount = await figure(page, "Montant");
  await form.getByLabel("Stop de protection").fill("2");
  await expect.poll(async () => (await figure(page, "Montant")) / amount).toBeLessThan(0.6);
  expect(await figure(page, "Perte au stop")).toBeLessThanOrEqual(equity * 0.005 + 0.01);
  // Sans stop, le risque n'a pas de sens : rien ne peut partir.
  await press(page, "Oui");
  await expect(form).toContainText("demande un stop de protection");
  await expect(form.locator(".order-send")).toBeDisabled();
});

test("un ordre se pose, se glisse et s'annule sur le graphique", async ({ page }) => {
  await open(page);
  const chart = panel(page, "GRAPH").locator(".surface");
  await expect(panel(page, "GRAPH").locator(".readout")).toHaveText(/VWAP/);
  const box = (await chart.boundingBox())!;
  await chart.click({ button: "right", position: { x: box.width * 0.4, y: box.height * 0.2 } });
  const menu = page.getByRole("menu");
  await expect(menu).toContainText("Compte simulé");
  await expect(menu.getByRole("menuitem", { name: "Alerte à ce prix" })).toBeVisible();
  // Au-dessus ou au-dessous du cours, la vente est un ordre limite ou un stop.
  await menu.getByRole("menuitem", { name: /Vendre/ }).click();
  await expect(menu).toHaveCount(0);
  const chip = chart.locator(".trade-line[data-tone=sell] .trade-chip:visible");
  await expect(chip).toContainText("Vente");
  const before = number((await chip.innerText()).split(/\s{3}/).at(-1)!);
  const at = (await chip.boundingBox())!;
  const middle = { x: at.x + at.width / 2, y: at.y + at.height / 2 };
  await page.mouse.move(middle.x, middle.y);
  await page.mouse.down();
  await page.mouse.move(middle.x, middle.y - 15, { steps: 4 });
  await page.mouse.up();
  await expect
    .poll(async () => number((await chip.innerText()).split(/\s{3}/).at(-1)!))
    .toBeGreaterThan(before);
  // Le graphique n'a pas défilé, et le ticket montre le même ordre.
  await command(page, "TICKET");
  const mine = orders(page).filter({ hasText: "Graphique" });
  await expect(mine).toHaveCount(1);
  await mine.getByRole("button", { name: /Annuler/ }).click();
  await expect(mine).toHaveCount(0);
  await command(page, "GRAPH");
  await expect(chart.locator(".trade-line[data-tone=sell]:visible")).toHaveCount(0);
});

test("un clic dans le carnet n'envoie rien sans l'avoir demandé", async ({ page }) => {
  await open(page);
  const dom = panel(page, "DOM");
  const surface = dom.locator(".surface");
  await expect(dom.locator(".readout")).toHaveText(/achats/);
  const box = (await surface.boundingBox())!;
  // Colonne des achats, quelques lignes sous le cours.
  const at = { x: box.width * 0.23, y: box.height * 0.8 };
  const lines = surface.locator(".trade-line[data-tone=buy]:visible");
  await surface.click({ position: at });
  await page.waitForTimeout(600);
  await expect(lines).toHaveCount(0);
  await dom.getByRole("button", { name: "Ordres au clic" }).click();
  await surface.click({ position: at });
  await expect(lines).toHaveCount(1);
  await expect(lines).toContainText("Achat limite");
  // La ligne est à la hauteur du clic, à une rangée près.
  const line = (await lines.locator(".trade-chip").boundingBox())!;
  expect(Math.abs(line.y + line.height / 2 - (box.y + at.y))).toBeLessThan(20);
  await lines.getByRole("button", { name: /Annuler/ }).click();
  await expect(lines).toHaveCount(0);
});

test("l'arrêt d'urgence ferme tout et bloque le compte", async ({ page }) => {
  await ticket(page);
  await expect(row(page, "BTCUSDT")).toBeVisible();
  await press(page, "ARRÊT D'URGENCE");
  await expect(row(page, "BTCUSDT")).toHaveCount(0);
  await expect(orders(page)).toHaveCount(0);
  await expect(panel(page, "TICKET").getByRole("status")).toContainText("Arrêt d'urgence");
  await panel(page, "TICKET").locator(".order-send").click();
  await expect(panel(page, "TICKET").getByRole("alert")).toContainText("Le compte est bloqué");
  await press(page, "Débloquer le compte");
  await expect(panel(page, "TICKET").getByRole("status")).toHaveCount(0);
  await panel(page, "TICKET").locator(".order-send").click();
  await expect(row(page, "BTCUSDT")).toBeVisible();
});

test("le compte repart de zéro avec un autre capital", async ({ page }) => {
  await ticket(page);
  await panel(page, "TICKET").getByRole("tab", { name: "Réglages" }).click();
  const capital = panel(page, "TICKET").getByLabel("Capital de départ, $");
  await capital.fill("50");
  await press(page, "Enregistrer les réglages");
  await expect(panel(page, "TICKET").getByRole("alert")).toContainText("hors limites");
  await capital.fill("25000");
  await press(page, "Enregistrer les réglages");
  await expect(panel(page, "TICKET").getByRole("alert")).toHaveCount(0);
  await press(page, "Remettre le compte à zéro");
  await press(page, "Effacer et repartir");
  await expect.poll(() => figure(page, "Valeur")).toBe(25000);
  await panel(page, "TICKET").getByRole("tab", { name: "Trades finis" }).click();
  await expect(panel(page, "TICKET").locator("tbody tr")).toHaveCount(0);
});

test("le coût d'un ordre se compare entre plateformes avant l'envoi", async ({ page }) => {
  await open(page);
  await command(page, "EXECUTION");
  await page.keyboard.press("Alt+Enter");
  const desk = panel(page, "EXECUTION");
  await expect(desk.locator(".figures dd").first()).toHaveText(/^\d+$/);
  await desk.getByRole("tab", { name: "Avant d'envoyer" }).click();
  const cells = async (i: number) =>
    (await desk.locator("tbody tr").nth(i).locator("td").allInnerTexts()).slice(4).map(number);
  await expect(desk.locator("tbody tr")).toHaveCount(4);
  await expect(desk.locator("tbody tr").first()).toContainText(/\d/);
  const costs = await cells(0);
  // Plus l'ordre est gros, plus il coûte cher.
  expect(costs).toEqual([...costs].sort((a, b) => a - b));
  await desk.getByRole("button", { name: "Frais compris" }).click();
  expect(costs[0]! - (await cells(0))[0]!).toBeCloseTo(10, 5);
});

test("un algorithme se lance, se met en pause et s'arrête", async ({ page }) => {
  await open(page);
  await command(page, "ALGOS");
  await page.keyboard.press("Alt+Enter");
  const desk = panel(page, "ALGOS");
  await expect(desk.locator(".order-send")).toBeDisabled();
  await desk.getByLabel("Quantité, BTC").fill("0,2");
  await expect(desk.locator(".figures dd").first()).toHaveText(/\d.*\$/);
  await desk.locator(".order-send").click();
  const first = desk.locator("tr.choice").first();
  await expect(first).toContainText("TWAP");
  await expect(first).toContainText("En route");
  await expect(desk.locator("tr.choice")).toHaveCount(2);
  await first.getByRole("button", { name: "Pause" }).click();
  await expect(first).toContainText("En pause");
  await first.getByRole("button", { name: "Reprendre" }).click();
  await first.getByRole("button", { name: "Arrêter" }).click();
  await expect(first).toContainText("Arrêté");
  await expect(desk.getByRole("img", { name: "Prévu et réalisé" })).toBeVisible();
});

test("le journal analyse aussi les trades du compte simulé", async ({ page }) => {
  await open(page);
  await command(page, "JOURNAL");
  const book = panel(page, "JOURNAL");
  await expect(book.getByRole("button", { name: "Ajouter le trade" })).toBeVisible();
  await book.getByRole("button", { name: "Compte simulé" }).click();
  await expect(book.locator(".figures dd").first()).toHaveText("12");
  await expect(book.getByRole("button", { name: "Ajouter le trade" })).toHaveCount(0);
  await expect(book).toContainText("Par marché");
});
