import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: { port: 5173, strictPort: true, watch: { ignored: ["**/src-tauri/**"] } },
  // WebView2 (Chromium) sous Windows ; WebKit sous macOS et Linux.
  build: {
    target: ["chrome120", "safari17"],
    chunkSizeWarningLimit: 1200,
    // La politique de sécurité refuse les polices intégrées en `data:`.
    assetsInlineLimit: 0,
  },
});
