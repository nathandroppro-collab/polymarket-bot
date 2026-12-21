import { fold } from "./search";

export interface CommandName {
  code: string;
  aliases: readonly string[];
}
export type Parsed =
  | { kind: "empty" }
  | { kind: "command"; code: string; args: string }
  | { kind: "planned"; code: string; phase: number }
  | { kind: "unknown"; text: string };

/**
 * Lit « COMMANDE arguments ». Une commande prévue est aussi reconnue après un
 * symbole (« XAUUSD FLOW »), la forme que prendront les commandes de marché.
 */
export function parseCommand(
  input: string,
  commands: readonly CommandName[],
  planned: Readonly<Record<string, number>>,
): Parsed {
  const text = input.trim();
  if (!text) return { kind: "empty" };
  const [head = "", ...rest] = text.split(/\s+/);
  const wanted = fold(head);
  const command = commands.find((c) => [c.code, ...c.aliases].some((n) => fold(n) === wanted));
  if (command) return { kind: "command", code: command.code, args: rest.join(" ") };
  for (const token of [head, rest[0] ?? ""]) {
    const code = fold(token).toUpperCase();
    if (Object.hasOwn(planned, code)) return { kind: "planned", code, phase: planned[code]! };
  }
  return { kind: "unknown", text };
}
