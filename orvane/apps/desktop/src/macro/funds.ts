import type { Cell, Text } from "../screens/model";
import { net, placed, weekly, type Contract } from "./contracts";
import { last } from "./math";
import type { Source } from "./source";

export const FUNDS_TITLE: Text = "Fonds spéculatifs, rapport de la CFTC|Hedge funds, CFTC report";
export const FUNDS =
  "Marché officiel|Official market;Position nette, contrats|Net position, contracts:c0;Semaine|Week:c0;Place sur 3 ans|Place over 3 years:part;Un an|One year:spark";
/** Position nette des fonds spéculatifs sur des marchés à terme officiels. */
export function fundsRows(source: Source, contracts: readonly Contract[]): Cell[][] {
  return contracts.map((c): Cell[] => {
    const s = net(source.series, c.code, "fund");
    const place = s && last(placed(s))?.value;
    return [
      c.name,
      last(s)?.value ?? null,
      weekly(s),
      place === undefined ? null : place / 100,
      s ? s.values.slice(-52) : null,
    ];
  });
}
