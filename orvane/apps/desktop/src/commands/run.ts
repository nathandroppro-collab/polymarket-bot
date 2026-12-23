import { errorText, type Dictionary } from "../i18n";
import { activate, closePanel, createWorkspace, openPanel } from "../dock";
import { showCompany } from "../companies/show";
import { findArea } from "../macro/areas";
import { parseMarketArgs } from "../market/instruments";
import { MODULES } from "../modules";
import { app, dictionary, remember, updateSettings } from "../state";
import { parseCommand, type CommandName } from "./parse";
import { PLANNED } from "./planned";
import { fold } from "./search";

export interface Command extends CommandName {
  code: keyof Dictionary["title"];
  /** La commande attend un texte après son code. */
  takesArgs: boolean;
  market: boolean;
  /** Un nom de pays peut suivre le code. */
  country?: boolean;
  /** Une société cotée peut suivre le code, ou le précéder. */
  company?: boolean;
  run(args: string): void | Promise<void>;
}

/**
 * Calculée au premier appel : l'aide, qui est un module, lit elle-même cette liste.
 */
let cache: readonly Command[] | undefined;
export function commands(): readonly Command[] {
  return (cache ??= build());
}

const build = (): readonly Command[] => [
  ...MODULES.map((m) => ({
    code: m.code,
    aliases: m.aliases,
    takesArgs: false,
    market: m.market === true,
    country: m.country !== undefined,
    company: m.company === true,
    async run(args: string) {
      if (m.company && args) {
        await showCompany(args);
        openPanel(m.code, { own: "" });
        return;
      }
      if (m.country && args) {
        const area = findArea(args);
        if (!area) throw new Error("COUNTRY_ARGS");
        openPanel(m.code, m.country(area));
        return;
      }
      const wanted = parseMarketArgs(args);
      if (!wanted) throw new Error("MARKET_ARGS");
      openPanel(m.code, wanted);
    },
  })),
  {
    code: "ESPACE",
    aliases: ["WORKSPACE"],
    takesArgs: true,
    market: false,
    run(name) {
      const found = app.get().workspaces.find((w) => fold(w.name) === fold(name));
      return found ? activate(found.id) : createWorkspace(name);
    },
  },
  {
    code: "THEME",
    aliases: [],
    takesArgs: false,
    market: false,
    run: () => updateSettings({ theme: app.get().settings.theme === "dark" ? "light" : "dark" }),
  },
  { code: "FERMER", aliases: ["CLOSE"], takesArgs: false, market: false, run: closePanel },
];

/** Exécute une ligne. Renvoie le message à afficher si elle n'a pas abouti. */
export async function execute(line: string): Promise<string | null> {
  const t = dictionary();
  const parsed = parseCommand(line, commands(), PLANNED);
  switch (parsed.kind) {
    case "empty":
      return null;
    case "planned":
      return t.planned(parsed.code, parsed.phase);
    case "unknown":
      return t.noMatch(parsed.text);
    case "command": {
      const command = commands().find((c) => c.code === parsed.code)!;
      if (
        parsed.args &&
        !command.takesArgs &&
        !command.market &&
        !command.country &&
        !command.company
      )
        return t.noMatch(line.trim());
      try {
        await command.run(parsed.args);
      } catch (e) {
        return errorText(t, e);
      }
      remember(line);
      return null;
    }
  }
}
