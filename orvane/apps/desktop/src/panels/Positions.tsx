import { useMemo } from "react";
import { Picks, RangePick, start } from "../macro/controls";
import {
  CONTRACTS,
  detail,
  GROUPS,
  HOLDERS,
  net,
  placed,
  shock,
  sides,
  step,
  weekly,
  type Contract,
  type Group,
  type Holder,
} from "../macro/contracts";
import { Frame, useDesk, type Desk } from "../macro/Frame";
import { History } from "../macro/History";
import { combine, last, outline, position, today } from "../macro/math";
import { useSource, type Series } from "../macro/source";
import { Pick } from "../market/MarketPanel";
import type { PanelModule, PanelProps } from "../modules";
import { plot, table, type Cell } from "../screens/model";
import { Line, Put, Section } from "../screens/Screen";

const RANGES = [6, 12, 24, 60];
const THREE_YEARS = 36;
/** Les catégories présentes sur tous les marchés. */
const EVERYWHERE = ["fund", "large", "commercial", "small"] as const;
const COT = {
  tab: 0,
  range: 24,
  group: "all",
  holder: "fund",
  market: "088691",
  compared: ["088691", "067651", "099741", "133741"] as string[],
};
const COT_TABS = ["Marchés|Markets", "Extrêmes|Extremes", "Comparer|Compare"];
const NOTE =
  "Contrats à terme et options. Fonds : « leveraged funds » en finance, « managed money » pour les matières premières. Deux relevés par semaine depuis le 14 décembre 2026, un seul avant.|Futures and options. Funds: “leveraged funds” in finance, “managed money” in commodities. Two reports a week since 14 December 2026, one before.";
type CotDesk = Desk<typeof COT>;
const holderOf = (text: string): Holder => EVERYWHERE.find((h) => h === text) ?? "fund";

interface Row {
  contract: Contract;
  series: Series;
  open: number | null;
}
function useMarkets(holder: Holder) {
  const source = useSource({ kind: "positions" });
  const all = source.series;
  const rows = useMemo(
    () =>
      CONTRACTS.flatMap((contract): Row[] => {
        const series = net(all, contract.code, holder);
        return series
          ? [{ contract, series, open: last(all.get(`${contract.code}|open`))?.value ?? null }]
          : [];
      }),
    [all, holder],
  );
  return { source, all, rows, end: source.last ?? today() };
}
function HolderPick({ desk }: { desk: CotDesk }) {
  return (
    <Pick
      label={desk.tr("Qui|Who")}
      value={holderOf(desk.params.holder)}
      options={EVERYWHERE.map((h) => [h, desk.tr(HOLDERS[h])] as const)}
      onChange={(holder) => desk.change({ holder })}
    />
  );
}

function CotMarkets({ desk }: { desk: CotDesk }) {
  const { params, change: save, tr, date } = desk;
  const holder = holderOf(params.holder);
  const { source, all, rows, end } = useMarkets(holder);
  const shown = rows.filter((r) => params.group === "all" || r.contract.group === params.group);
  const chosen = CONTRACTS.find((c) => c.code === params.market) ?? CONTRACTS[0]!;
  const names = new Map(CONTRACTS.map((c) => [tr(c.name), c.code]));
  const holders = detail(chosen.group);
  const curves = holders.map((h) => ({ name: HOLDERS[h], series: net(all, chosen.code, h) }));
  const open = all.get(`${chosen.code}|open`);
  const from = start(params.range, end, open?.days[0] ?? end - 1);
  const groups = [
    ["all", tr("Tous les marchés|All markets")],
    ...(Object.keys(GROUPS) as Group[]).map((g) => [g, tr(GROUPS[g])]),
  ] as [string, string][];
  return (
    <Frame
      desk={desk}
      tabs={COT_TABS}
      controls={
        <>
          <Pick
            label={tr("Marchés|Markets")}
            value={params.group}
            options={groups}
            onChange={(group) => save({ group })}
          />
          <HolderPick desk={desk} />
          <RangePick value={params.range} options={RANGES} onChange={(range) => save({ range })} />
        </>
      }
      sources={[source]}
      note={NOTE}
    >
      <Line weight={5}>
        <Put
          width={6}
          block={table(
            `${tr(HOLDERS[holder])}, ${tr("contrats, au|contracts, on")} ${date(end)}`,
            "Marché|Market;Position nette|Net position:n0;Relevé|Report:c0;Semaine|Week:c0;% ouverte|% of open:c1;Place sur 3 ans|Place over 3 years:part;Position ouverte|Open interest:n0;Un an|One year:spark",
          )}
          data={{
            type: "table",
            rows: shown.map(({ contract, series, open: total }): Cell[] => {
              const now = last(series)!.value;
              return [
                tr(contract.name),
                now,
                step(series),
                weekly(series),
                total ? (now / total) * 100 : null,
                position(series, THREE_YEARS),
                total,
                outline(series, 12),
              ];
            }),
          }}
          pick={{
            is: (r) => names.get(String(r[0])) === chosen.code,
            on: (r) => save({ market: names.get(String(r[0])) ?? "088691" }),
          }}
        />
        <div className="column" style={{ flexGrow: 5 }}>
          <Section
            width={3}
            title={`${tr(chosen.name)} : ${tr("position nette par catégorie, contrats|net position by category, contracts")}`}
          >
            <History
              title="Position nette|Net position"
              curves={curves}
              from={from}
              to={end}
              digits={0}
              zero
            />
          </Section>
          <Section
            width={2}
            title={`${tr(chosen.name)} : ${tr("position ouverte, contrats|open interest, contracts")}`}
          >
            <History
              title="Position ouverte|Open interest"
              curves={[{ name: "Position ouverte|Open interest", series: open }]}
              from={from}
              to={end}
              digits={0}
            />
          </Section>
        </div>
      </Line>
      <Line weight={2}>
        <Put
          width={6}
          block={table(
            `${tr(chosen.name)} : ${tr("qui tient quoi|who holds what")}`,
            "Catégorie|Category;Achats|Longs:n0;Ventes|Shorts:n0;Net:c0;Semaine|Week:c0;Part des achats|Share of longs:part;Part des ventes|Share of shorts:part;Place sur 3 ans|Place over 3 years:part;Un an|One year:spark",
          )}
          data={{
            type: "table",
            rows: [...holders, "small" as const].map((h): Cell[] => {
              const [long, short] = sides(all, chosen.code, h);
              const series = net(all, chosen.code, h);
              const total = last(open)?.value;
              return [
                tr(HOLDERS[h]),
                long,
                short,
                last(series)?.value ?? null,
                weekly(series),
                long !== null && total ? long / total : null,
                short !== null && total ? short / total : null,
                position(series, THREE_YEARS),
                outline(series, 12),
              ];
            }),
          }}
        />
        <Put
          width={5}
          block={plot(
            `${tr(chosen.name)} : ${tr("achats et ventes, contrats|longs and shorts, contracts")}`,
            "Achats|Longs;Ventes|Shorts",
            { style: "bars", digits: 0, opposite: true },
          )}
          data={{
            type: "plot",
            x: [...holders, "small" as const].map((h) => tr(HOLDERS[h]).split(/[ ,]/)[0]!),
            values: [0, 1].map((side) =>
              [...holders, "small" as const].map((h) => {
                const v = sides(all, chosen.code, h)[side]!;
                return side ? -v : v;
              }),
            ),
          }}
        />
      </Line>
    </Frame>
  );
}

function CotExtremes({ desk }: { desk: CotDesk }) {
  const { change: save, tr } = desk;
  const holder = holderOf(desk.params.holder);
  const { source, rows } = useMarkets(holder);
  const places = rows
    .map((r) => ({ ...r, place: position(r.series, THREE_YEARS) ?? 0.5 }))
    .sort((a, b) => b.place - a.place);
  const shocks = rows
    .map((r) => ({ ...r, by: shock(r.series) ?? 0 }))
    .sort((a, b) => Math.abs(b.by) - Math.abs(a.by));
  const names = new Map(CONTRACTS.map((c) => [tr(c.name), c.code]));
  const pick = {
    is: () => false,
    on: (r: Cell[]) => save({ tab: 0, group: "all", market: names.get(String(r[0])) ?? "088691" }),
  };
  const columns =
    "Marché|Market;Place sur 3 ans|Place over 3 years:part;Position nette|Net position:n0;Semaine|Week:c0;Trois ans|Three years:spark";
  const line = (r: (typeof places)[number]): Cell[] => [
    tr(r.contract.name),
    r.place,
    last(r.series)!.value,
    weekly(r.series),
    outline(r.series, THREE_YEARS),
  ];
  return (
    <Frame
      desk={desk}
      tabs={COT_TABS}
      controls={<HolderPick desk={desk} />}
      sources={[source]}
      note="100 % : position la plus acheteuse des trois dernières années ; 0 % : la plus vendeuse. Un extrême dit que le marché est encombré, pas quand il se retournera. Un clic ouvre le marché.|100%: the most bullish position of the last three years; 0%: the most bearish. An extreme says the market is crowded, not when it will turn. Click to open the market."
    >
      <Line>
        <Put
          block={table("Les plus acheteurs|Most bullish", columns)}
          data={{ type: "table", rows: places.slice(0, 12).map(line) }}
          pick={pick}
        />
        <Put
          block={table("Les plus vendeurs|Most bearish", columns)}
          data={{ type: "table", rows: places.slice(-12).reverse().map(line) }}
          pick={pick}
        />
      </Line>
      <Line>
        <Put
          block={table(
            "Plus forts mouvements de la semaine, en écarts types|Largest moves of the week, in standard deviations",
            "Marché|Market;Mouvement|Move:c1;Semaine, contrats|Week, contracts:c0;Position nette|Net position:n0;Place sur 3 ans|Place over 3 years:part;Un an|One year:spark",
          )}
          data={{
            type: "table",
            rows: shocks
              .slice(0, 12)
              .map((r): Cell[] => [
                tr(r.contract.name),
                r.by,
                weekly(r.series),
                last(r.series)!.value,
                position(r.series, THREE_YEARS),
                outline(r.series, 12),
              ]),
          }}
          pick={pick}
        />
        <Put
          block={plot(
            "Place moyenne par famille de marchés, %|Average place by group of markets, %",
            "Place",
            { style: "bars", digits: 0, unit: "%" },
          )}
          data={{
            type: "plot",
            x: (Object.keys(GROUPS) as Group[]).map((g) => tr(GROUPS[g])),
            values: [
              (Object.keys(GROUPS) as Group[]).map((g) => {
                const inside = places.filter((r) => r.contract.group === g);
                return inside.length
                  ? (inside.reduce((n, r) => n + r.place, 0) / inside.length) * 100
                  : null;
              }),
            ],
          }}
        />
      </Line>
    </Frame>
  );
}

function CotCompare({ desk }: { desk: CotDesk }) {
  const { params, change: save, tr } = desk;
  const holder = holderOf(params.holder);
  const { source, all, end } = useMarkets(holder);
  const name = (code: string) => CONTRACTS.find((c) => c.code === code)?.name ?? code;
  const compared = params.compared.length ? params.compared : COT.compared;
  const lists = useMemo(
    () =>
      compared.map((code) => {
        const series = net(all, code, holder);
        return {
          code,
          share: combine(code, [series, all.get(`${code}|open`)], (v, open) => (v / open) * 100),
          place: series && placed(series),
        };
      }),
    [all, holder, compared],
  );
  const first = lists[0]?.share.days[0] ?? end - 1;
  const from = start(params.range, end, first);
  return (
    <Frame
      desk={desk}
      tabs={COT_TABS}
      controls={
        <>
          <Picks
            value={compared}
            options={CONTRACTS.map((c) => [c.code, tr(c.name)] as const)}
            onChange={(codes) => save({ compared: codes })}
          />
          <HolderPick desk={desk} />
          <RangePick value={params.range} options={RANGES} onChange={(range) => save({ range })} />
        </>
      }
      sources={[source]}
      note={NOTE}
    >
      <Line>
        <Section title="Position nette, % de la position ouverte|Net position, % of open interest">
          <History
            title="Position nette|Net position"
            curves={lists.map((l) => ({ name: name(l.code), series: l.share }))}
            from={from}
            to={end}
            digits={1}
            unit="%"
            zero
          />
        </Section>
      </Line>
      <Line>
        <Section title="Place entre le plus bas et le plus haut des trois années d'avant, %|Place between the low and high of the previous three years, %">
          <History
            title="Place sur trois ans|Place over three years"
            curves={lists.map((l) => ({ name: name(l.code), series: l.place }))}
            from={from}
            to={end}
            digits={0}
            unit="%"
          />
        </Section>
      </Line>
    </Frame>
  );
}
function Cot(props: PanelProps) {
  const desk = useDesk(props, COT, {
    tab: [0, 1, 2],
    range: RANGES,
    group: ["all", ...Object.keys(GROUPS)],
    market: CONTRACTS.map((c) => c.code),
  });
  if (desk.params.tab === 1) return <CotExtremes desk={desk} />;
  if (desk.params.tab === 2) return <CotCompare desk={desk} />;
  return <CotMarkets desk={desk} />;
}

export const modules: PanelModule[] = [{ code: "COT", aliases: ["CFTC"], Panel: Cot, flush: true }];
