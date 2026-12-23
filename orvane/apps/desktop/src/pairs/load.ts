import { backend } from "../backend";
import { learn } from "./registry";

/** Demande une fois à la bourse les noms de ses paires. */
export async function loadPairs(): Promise<void> {
  const page = await backend.statistics({ kind: "pairs" }, 0).catch(() => null);
  if (page?.data?.pairs) learn(page.data.pairs);
}
