import { changeDocument } from "../calc/useDocument";
import { parseShared, SHARED } from "./chosen";
import { findCompany, loadCompanies } from "./list";

/** Montre une société dans tous les panneaux d'entreprise ; refuse un nom inconnu. */
export async function showCompany(text: string): Promise<void> {
  const found = findCompany(await loadCompanies(), text);
  if (!found) throw new Error("COMPANY_ARGS");
  await changeDocument(SHARED, parseShared, (s) => ({ ...s, ticker: found.ticker }));
}
