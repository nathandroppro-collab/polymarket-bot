import { useMemo } from "react";
import { useDocument } from "../calc/useDocument";
import { useSources, type Company, type Source } from "../macro/source";
import type { Row } from "../pairs/assets";
import { useUniverse } from "../pairs/universe";
import { VENUES, type Venue } from "../pairs/venue";
import { findCompany, useCompanies, type Listed } from "./list";

/** Société que suivent tous les panneaux d'entreprise, et cours saisis à la main. */
interface Shared {
  ticker: string;
  prices: Record<string, number>;
}
export const SHARED = "societe";
export function parseShared(raw: unknown): Shared {
  const r = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const prices = Object.entries((r["prices"] ?? {}) as Record<string, unknown>).filter(
    (e): e is [string, number] => typeof e[1] === "number" && e[1] > 0 && Number.isFinite(e[1]),
  );
  return {
    ticker: typeof r["ticker"] === "string" && r["ticker"] ? r["ticker"] : "AAPL",
    prices: Object.fromEntries(prices),
  };
}

export interface Chosen {
  /** Symbole demandé, même s'il est inconnu. */
  ticker: string;
  listed: Listed | null;
  source: Source | undefined;
  company: Company | undefined;
  /** La liste des sociétés est lue. */
  ready: boolean;
  /** Change la société de tous les panneaux qui n'en ont pas une à eux. */
  share: (ticker: string) => void;
}
/** `own` : société propre au panneau ; vide, il suit les autres. */
export function useCompany(own: string): Chosen {
  const list = useCompanies();
  const [shared, save] = useDocument(SHARED, parseShared);
  const ticker = own || shared?.ticker || "";
  const listed = useMemo(() => findCompany(list, ticker), [list, ticker]);
  const queries = useMemo(
    () => (listed ? [{ kind: "company", cik: listed.cik } as const] : []),
    [listed],
  );
  const [source] = useSources(queries);
  return {
    ...{ ticker, listed, source, company: source?.contents.company },
    ready: list.length > 0 && shared !== undefined,
    share: (next) => save({ prices: {}, ...shared, ticker: next }),
  };
}

export interface Price {
  value: number;
  /** Plateforme qui le donne ; `null` : saisi à la main. */
  venue: Venue | null;
}
/** Marché de Binance ou d'un perpétuel qui suit l'action ; le plus échangé en est le plus près. */
function marketOf(rows: readonly Row[], listed: Listed): Price | null {
  const own = [listed.ticker, ...listed.others];
  const found = rows
    .filter((r) => r.asset.share && own.includes(r.asset.code))
    .sort((a, b) => b.quote.volume - a.quote.volume)[0];
  return found ? { value: found.quote.last, venue: found.asset.venue } : null;
}
/** Cours de plusieurs sociétés, dans leur ordre. */
export function usePrices(companies: readonly Listed[]): (Price | null)[] {
  const { rows } = useUniverse(VENUES, false);
  const [shared] = useDocument(SHARED, parseShared);
  return useMemo(
    () =>
      companies.map((c) => {
        const typed = shared?.prices[c.ticker];
        return marketOf(rows, c) ?? (typed ? { value: typed, venue: null } : null);
      }),
    [companies, rows, shared],
  );
}
/**
 * Cours d'une action : celui d'un jeton de Binance ou d'un contrat perpétuel, sinon celui que
 * l'utilisateur a saisi.
 */
export function usePrice(listed: Listed | null): {
  price: Price | null;
  type: (value: number | null) => void;
} {
  const [shared, save] = useDocument(SHARED, parseShared);
  const one = useMemo(() => (listed ? [listed] : []), [listed]);
  const [price = null] = usePrices(one);
  return {
    price,
    type(value) {
      if (!listed || !shared) return;
      const prices = Object.entries(shared.prices).filter(([k]) => k !== listed.ticker);
      if (value) prices.push([listed.ticker, value]);
      save({ ...shared, prices: Object.fromEntries(prices) });
    },
  };
}
