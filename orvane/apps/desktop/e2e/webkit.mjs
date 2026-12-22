// Pilotage de WebKitGTK par tauri-driver (protocole WebDriver).
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

const CODES = {
  Control: "\uE009",
  Enter: "\uE007",
  Shift: "\uE008",
  Alt: "\uE00A",
  ArrowLeft: "\uE012",
};

export async function connect(binary, env) {
  const driver = spawn("tauri-driver", [], { stdio: "inherit", env, detached: true });
  let session = null;

  async function call(method, path, body) {
    const r = await fetch(`http://127.0.0.1:4444${path}`, {
      method,
      ...(body && { body: JSON.stringify(body), headers: { "content-type": "application/json" } }),
    });
    const { value } = await r.json();
    if (!r.ok) throw new Error(`${method} ${path} : ${value?.error} ${value?.message}`);
    return value;
  }
  return {
    async open() {
      const s = await call("POST", "/session", {
        capabilities: { alwaysMatch: { "tauri:options": { application: binary } } },
      });
      session = s.sessionId;
      return true;
    },
    js: (script, ...args) =>
      call("POST", `/session/${session}/execute/sync`, { script: `return (${script})`, args }),
    async keys(...strokes) {
      const code = (k) => CODES[k] ?? k;
      const actions = strokes.flatMap(([mods, key]) => [
        ...mods.map((m) => ({ type: "keyDown", value: code(m) })),
        { type: "keyDown", value: code(key) },
        { type: "keyUp", value: code(key) },
        ...mods.map((m) => ({ type: "keyUp", value: code(m) })),
      ]);
      await call("POST", `/session/${session}/actions`, {
        actions: [{ type: "key", id: "k", actions }],
      });
    },
    screenshot: async () =>
      Buffer.from(await call("GET", `/session/${session}/screenshot`), "base64"),
    async close() {
      if (session) await call("DELETE", `/session/${session}`).catch(() => undefined);
      session = null;
    },
    async stop() {
      // Tout le groupe : seul, tauri-driver laisse WebKitWebDriver derrière lui, et
      // l'essai suivant se servirait de ce pilote et de son environnement.
      try {
        process.kill(-driver.pid, "SIGTERM");
      } catch (e) {
        if (e.code !== "ESRCH") throw e;
      }
      await sleep(300);
    },
  };
}
