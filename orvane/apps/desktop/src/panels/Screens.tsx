import type { ModuleCode, PanelModule } from "../modules";
import { SCREENS } from "../screens/catalog";
import { MORE_SCREENS } from "../screens/more";
import { ScreenPanel } from "../screens/Screen";

/** Écrans décrits par `screens/catalog.ts` et `screens/more.ts`. */
export const modules: PanelModule[] = [...SCREENS, ...MORE_SCREENS].map((screen) => ({
  code: screen.code as ModuleCode,
  aliases: screen.aliases,
  Panel: () => <ScreenPanel screen={screen} />,
  flush: true,
  waiting: true,
}));
