import type { Text } from "../screens/model";
import { at, last, shift } from "./math";
import type { Series } from "./source";

/** Marchés à terme suivis par la CFTC ; le code est celui de ses rapports. */
export const GROUPS = {
  currency: "Devises|Currencies",
  rates: "Taux|Rates",
  index: "Indices|Indexes",
  metal: "Métaux|Metals",
  energy: "Énergie|Energy",
  farm: "Agricole|Farm goods",
  crypto: "Crypto",
} as const satisfies Record<string, Text>;
export type Group = keyof typeof GROUPS;
export interface Contract {
  code: string;
  name: Text;
  group: Group;
}
const TABLE: Record<Group, string> = {
  currency:
    "099741 Euro;097741 Yen;096742 Livre sterling|Pound sterling;092741 Franc suisse|Swiss franc;232741 Dollar australien|Australian dollar;090741 Dollar canadien|Canadian dollar;112741 Dollar néo-zélandais|New Zealand dollar;095741 Peso mexicain|Mexican peso;102741 Réal brésilien|Brazilian real;098662 Indice dollar|Dollar index",
  rates:
    "134741 SOFR 3 mois|3-month SOFR;045601 Fonds fédéraux|Fed funds;042601 Trésor 2 ans|2-year Treasury;044601 Trésor 5 ans|5-year Treasury;043602 Trésor 10 ans|10-year Treasury;020601 Trésor 30 ans|Treasury bond;020604 Trésor ultra-long|Ultra Treasury bond",
  index: "13874A S&P 500;209742 Nasdaq 100;124603 Dow Jones;239742 Russell 2000;1170E1 VIX",
  metal:
    "088691 Or|Gold;084691 Argent|Silver;085692 Cuivre|Copper;076651 Platine|Platinum;075651 Palladium",
  energy:
    "067651 Pétrole WTI|WTI crude oil;023651 Gaz naturel|Natural gas;111659 Essence|Gasoline;022651 Fioul|Heating oil",
  farm: "002602 Maïs|Corn;001602 Blé|Wheat;005602 Soja|Soybeans;073732 Cacao|Cocoa;083731 Café|Coffee;080732 Sucre|Sugar;033661 Coton|Cotton;057642 Bovins|Live cattle;054642 Porcs|Lean hogs",
  crypto: "133741 Bitcoin;146021 Ether",
};
export const CONTRACTS: readonly Contract[] = (Object.keys(TABLE) as Group[]).flatMap((group) =>
  TABLE[group].split(";").map((line) => ({
    code: line.slice(0, 6),
    name: line.slice(7),
    group,
  })),
);

/** Catégories de la CFTC ; les deux rapports détaillés n'ont pas les mêmes. */
export const HOLDERS = {
  fund: "Fonds spéculatifs|Hedge funds",
  manager: "Gestionnaires d'actifs|Asset managers",
  dealer: "Banques de marché|Dealers",
  producer: "Producteurs et utilisateurs|Producers and users",
  swap: "Banques, contrats d'échange|Swap dealers",
  other: "Autres déclarants|Other reportables",
  large: "Gros spéculateurs|Large speculators",
  commercial: "Commerciaux|Commercials",
  small: "Petits porteurs|Small traders",
} as const satisfies Record<string, Text>;
export type Holder = keyof typeof HOLDERS;
const FINANCIAL: readonly Group[] = ["currency", "rates", "index", "crypto"];
/** Les quatre catégories du rapport détaillé d'un marché. */
export const detail = (group: Group): readonly Holder[] =>
  FINANCIAL.includes(group)
    ? ["fund", "manager", "dealer", "other"]
    : ["fund", "producer", "swap", "other"];

const pair = (all: ReadonlyMap<string, Series>, code: string, holder: Holder) =>
  [all.get(`${code}|${holder}.long`), all.get(`${code}|${holder}.short`)] as const;
/** Achats moins ventes, en contrats, à chaque relevé. */
export function net(
  all: ReadonlyMap<string, Series>,
  code: string,
  holder: Holder,
): Series | undefined {
  const [long, short] = pair(all, code, holder);
  if (!long || long.days.length !== short?.days.length) return undefined;
  return {
    key: `${code}|${holder}`,
    days: long.days,
    values: long.values.map((v, i) => v - short.values[i]!),
  };
}
export const sides = (all: ReadonlyMap<string, Series>, code: string, holder: Holder) =>
  pair(all, code, holder).map((s) => last(s)?.value ?? null) as [number | null, number | null];

/** Place de chaque relevé entre le plus bas et le plus haut des `months` mois d'avant, en %. */
export function placed(s: Series, months = 36): Series {
  const out: Series = { key: s.key, days: [], values: [] };
  s.days.forEach((day, i) => {
    const start = shift(day, -months);
    if (s.days[0]! > start + 7) return;
    let [low, high] = [Infinity, -Infinity];
    for (let k = i; k >= 0 && s.days[k]! >= start; k--) {
      low = Math.min(low, s.values[k]!);
      high = Math.max(high, s.values[k]!);
    }
    if (high <= low) return;
    out.days.push(day);
    out.values.push(((s.values[i]! - low) / (high - low)) * 100);
  });
  return out;
}
/** Variation du dernier relevé au précédent : deux jours ou une semaine selon les dates. */
export const step = (s: Series | undefined): number | null =>
  s && s.values.length > 1 ? s.values.at(-1)! - s.values.at(-2)! : null;
/** Variation en une semaine : la CFTC est passée de un à deux relevés par semaine fin 2026. */
export function weekly(s: Series | undefined): number | null {
  const end = last(s);
  const before = end && at(s, end.day - 7);
  return end && before !== null ? end.value - before : null;
}
/** Cette variation, en écarts types des variations hebdomadaires des trois dernières années. */
export function shock(s: Series | undefined): number | null {
  const by = weekly(s);
  if (!s || by === null) return null;
  const start = shift(s.days.at(-1)!, -36);
  const moves = s.days.flatMap((day, i) => {
    const before = day > start ? at(s, day - 7) : null;
    return before === null ? [] : [s.values[i]! - before];
  });
  if (moves.length < 30) return null;
  const mean = moves.reduce((n, v) => n + v, 0) / moves.length;
  const spread = Math.sqrt(moves.reduce((n, v) => n + (v - mean) ** 2, 0) / (moves.length - 1));
  return spread > 0 ? (by - mean) / spread : null;
}
