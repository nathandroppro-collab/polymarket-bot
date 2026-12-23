import { backend } from "../backend";
import { PENDING_MS, RETRY_MS, type Contents, type Query } from "../macro/source";
import { learn, learnContracts } from "./registry";

/** Redemande jusqu'à obtenir la réponse : elle peut tarder, ou la liaison manquer à l'ouverture. */
async function ask(query: Query): Promise<Partial<Contents>> {
  for (;;) {
    const page = await backend.statistics(query, 0).catch(() => null);
    if (page?.data) return page.data;
    await new Promise((done) => setTimeout(done, page?.pending ? PENDING_MS : RETRY_MS));
  }
}

/** Demande à chaque plateforme les noms de ses paires et de ses contrats. */
export async function loadPairs(): Promise<void> {
  if (!backend.engine) return;
  const contracts = (["okx", "hyperliquid"] as const).map(async (venue) =>
    learnContracts((await ask({ kind: "contracts", venue })).contracts ?? []),
  );
  await Promise.all([ask({ kind: "pairs" }).then(({ pairs }) => learn(pairs ?? [])), ...contracts]);
}
