import { existsSync } from "node:fs";
import { defineConfig } from "@playwright/test";

const local = "/opt/pw-browsers/chromium";

export const launchOptions = existsSync(local) ? { executablePath: local } : {};

export default defineConfig({
  testDir: "tests",
  fullyParallel: true,
  reporter: "list",
  timeout: 15_000,
  expect: { timeout: 3000 },
  use: {
    baseURL: "http://localhost:4173",
    viewport: { width: 1440, height: 900 },
    launchOptions,
  },
  webServer: { command: "pnpm exec vite preview --port 4173 --strictPort", port: 4173 },
});
