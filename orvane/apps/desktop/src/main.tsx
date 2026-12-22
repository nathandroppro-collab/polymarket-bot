import "@fontsource/ibm-plex-sans-condensed/400.css";
import "@fontsource/ibm-plex-sans-condensed/600.css";
import "dockview-react/dist/styles/dockview.css";
import "@orvane/ui/theme.css";
import "./styles.css";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { backend } from "./backend";
import { documentsSaved } from "./calc/useDocument";
import { flush } from "./dock";
import { settingsSaved, start, dictionary } from "./state";

const root = document.getElementById("root")!;

try {
  start(await backend.load());
  await backend.beforeClose(async () => {
    await flush();
    await settingsSaved();
    await documentsSaved();
  });
  createRoot(root).render(<App />);
} catch (e) {
  const p = document.createElement("p");
  p.className = "fatal";
  p.textContent = `${dictionary().loadFailed} : ${e instanceof Error ? e.message : String(e)}`;
  root.replaceChildren(p);
}
