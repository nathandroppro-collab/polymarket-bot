// Pilotage de WebView2 par son port de débogage, que Playwright sait utiliser.
//
// Le port s'ouvre par WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS. WebView2 a ignoré cette
// variable sur les machines de GitHub, qui tournent en administrateur : la CI pose
// alors la stratégie système équivalente. L'application n'a aucune option de débogage.
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "@playwright/test";

const PORT = 9222;

export async function connect(binary, env) {
  let child = null;
  let browser = null;
  let page = null;

  return {
    async open() {
      if (!child || child.exitCode !== null || child.signalCode !== null) {
        child = spawn(binary, [], {
          stdio: "inherit",
          env: { ...env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT}` },
        });
      }
      // La webview s'ouvre d'abord sur une page vide : s'y accrocher à cet instant
      // bloque Playwright. Il faut attendre la page de l'application.
      const pages = await fetch(`http://127.0.0.1:${PORT}/json/list`).then((r) => r.json());
      if (!pages.some((p) => p.type === "page" && p.url.includes("tauri.localhost"))) return false;
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`, { timeout: 15000 });
      page = browser.contexts()[0]?.pages()[0] ?? null;
      return page !== null;
    },
    // Une chaîne passe par le débogueur : la CSP de l'application interdit `eval`.
    js: (script, ...args) =>
      page.evaluate(`(function () { return (${script}); }).apply(null, ${JSON.stringify(args)})`),
    async keys(...strokes) {
      for (const [mods, key] of strokes) await page.keyboard.press([...mods, key].join("+"));
    },
    screenshot: () => page.screenshot(),
    async close() {
      await browser?.close().catch(() => undefined);
      if (child && child.exitCode === null && child.signalCode === null) child.kill();
      page = null;
    },
    stop: () => sleep(300),
  };
}
