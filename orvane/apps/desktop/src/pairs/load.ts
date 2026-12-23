import { backend } from "../backend";
import type { Query } from "../macro/source";
import { learn, learnContracts } from "./registry";

/** Demande une fois à chaque plateforme les noms de ses paires et de ses contrats. */
export async function loadPairs(): Promise<void> {
  const ask = async (query: Query) =>
    (await backend.statistics(query, 0).catch(() => null))?.data ?? null;
  // Binance d'abord : ses noms l'emportent.
  const pairs = await ask({ kind: "pairs" });
  if (pairs?.pairs) learn(pairs.pairs);
  await Promise.all(
    (["okx", "hyperliquid"] as const).map(async (venue) => {
      const found = await ask({ kind: "contracts", venue });
      if (found?.contracts) learnContracts(found.contracts);
    }),
  );
}
