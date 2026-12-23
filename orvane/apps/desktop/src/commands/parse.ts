import { INTERVALS } from "../market/instruments";
import { findSymbol } from "../pairs/registry";
import { fold } from "./search";

export interface CommandName {
  code: string;
  aliases: readonly string[];
  /** La commande accepte un symbole et une période. */
  market?: boolean;
  /** La commande accepte une société cotée. */
  company?: boolean;
}
export type Parsed =
  | { kind: "empty" }
  | { kind: "command"; code: string; args: string }
  | { kind: "planned"; code: string; phase: number }
  | { kind: "unknown"; text: string };

/**
 * Lit « COMMANDE arguments » ou « SYMBOLE COMMANDE période ». Un symbole seul
 * ouvre son graphique. Une commande prévue est reconnue après n'importe quel mot.
 * Des cryptomonnaies s'appellent FLOW et FLUX : seul, un tel mot est la commande ; suivi d'une
 * commande de marché, c'est le symbole.
 */
export function parseCommand(
  input: string,
  commands: readonly CommandName[],
  planned: Readonly<Record<string, number>>,
): Parsed {
  const text = input.trim();
  if (!text) return { kind: "empty" };
  const [head = "", ...rest] = text.split(/\s+/);
  const named = (word: string) =>
    commands.find((c) => [c.code, ...c.aliases].some((n) => fold(n) === fold(word)));
  const [next = "", ...others] = rest;
  const isSymbol = findSymbol(head) !== null;
  const market = next ? named(next) : undefined;
  if (isSymbol && market?.market)
    return { kind: "command", code: market.code, args: [head, ...others].join(" ") };
  const command = named(head);
  if (command) return { kind: "command", code: command.code, args: rest.join(" ") };
  // « MSFT FUND » vaut « FUND MSFT », que la société soit cotée ici ou non.
  if (market?.company)
    return { kind: "command", code: market.code, args: [head, ...others].join(" ") };
  if (isSymbol && (!next || INTERVALS.some((i) => i === next.toLowerCase())))
    return { kind: "command", code: "GRAPH", args: [head, ...rest].join(" ") };
  for (const token of [head, rest[0] ?? ""]) {
    const code = fold(token).toUpperCase();
    if (Object.hasOwn(planned, code)) return { kind: "planned", code, phase: planned[code]! };
  }
  return { kind: "unknown", text };
}
