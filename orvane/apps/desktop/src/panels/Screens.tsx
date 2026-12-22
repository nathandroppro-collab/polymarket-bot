import type { ModuleCode, PanelModule } from "../modules";
import { SCREENS } from "../screens/catalog";
import { ScreenPanel } from "../screens/Screen";

/** Écrans décrits par `screens/catalog.ts`. */
export const modules: PanelModule[] = SCREENS.map((screen) => ({
  code: screen.code as ModuleCode,
  aliases: screen.aliases,
  Panel: () => <ScreenPanel screen={screen} />,
  flush: true,
  waiting: true,
}));
