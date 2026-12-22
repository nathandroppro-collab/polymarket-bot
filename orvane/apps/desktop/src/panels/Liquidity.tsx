import { useMemo } from "react";
import { areaName, bankName } from "../macro/areas";
import { Picks, RangePick, RANGES, start } from "../macro/controls";
import { RECESSIONS } from "../macro/cycle";
import { Frame, useDesk, type Desk } from "../macro/Frame";
import { History } from "../macro/History";
import { monthEnds, netLiquidity, scale, total } from "../macro/liquidity";
import { at, change, growth, last, outline, today, yearly } from "../macro/math";
import { useSource, type Series } from "../macro/source";
import type { PanelModule, PanelProps } from "../modules";
import { facts, plot, table, type Cell, type Text } from "../screens/model";
import { Line, Put, Section } from "../screens/Screen";

const NORMAL = {
  tab: 0,
  range: 60,
  banks: ["US", "XM", "CN", "JP"] as string[],
};
const TABS = [
  "États-Unis|United States",
  "Banques centrales|Central banks",
  "Masse monétaire|Money supply",
];
type LiquidityDesk = Desk<typeof NORMAL>;
/* ---------- Liquidité nette ---------- */

const LINES: [key: string, name: Text][] = [
  ["assets", "Bilan de la Fed|Fed balance sheet"],
  ["treasuries", "dont obligations d'État|of which Treasuries"],
  ["mortgages", "dont titres hypothécaires|of which mortgage securities"],
  ["loans", "dont prêts aux banques|of which loans to banks"],
  ["reserves", "Réserves des banques|Bank reserves"],
  ["treasury", "Compte du Trésor|Treasury account"],
  ["reverse", "Prises en pension, toutes|Reverse repos, all"],
];
function Fed({ desk }: { desk: LiquidityDesk }) {
  const { params, change: save, tr } = desk;
  const balance = useSource({ kind: "balance" });
  const overnight = useSource({ kind: "overnight" });
  const all = useMemo(
    () => new Map(LINES.map(([key]) => [key, scale(balance.series.get(key), 1e-3)])),
    [balance],
  );
  const parked = useMemo(() => scale(overnight.series.get("RRP"), 1e-9), [overnight]);
  const net = useMemo(
    () => netLiquidity(all.get("assets"), all.get("treasury"), parked),
    [all, parked],
  );
  const end = Math.max(balance.last ?? 0, last(parked)?.day ?? 0) || today();
  const weeks = net.values.slice(-27);
  const row = (name: string, s: Series | undefined): Cell[] => {
    const now = last(s);
    const week = now && at(s, now.day - 7);
    return [
      name,
      now?.value ?? null,
      now && week !== null ? now.value - week : null,
      change(s, 1),
      change(s, 3),
      change(s, 12),
      outline(s, 24),
    ];
  };
  return (
    <Frame
      desk={desk}
      tabs={TABS}
      controls={<RangePick value={params.range} onChange={(range) => save({ range })} />}
      sources={[balance, overnight]}
      needed={[balance, overnight]}
      note="Liquidité nette : bilan de la Fed moins le compte du Trésor et les prises en pension au jour le jour. Elle monte quand la Fed achète ou quand le Trésor dépense.|Net liquidity: Fed balance sheet minus the Treasury account and overnight reverse repos. It rises when the Fed buys or the Treasury spends."
    >
      <Line fixed>
        <Put
          block={facts(
            "Milliards de dollars|Billion dollars",
            "Liquidité nette|Net liquidity:n0;Sur un mois|Over a month:c0;Sur un an|Over a year:c0;Bilan de la Fed|Fed balance sheet:n0;Réserves des banques|Bank reserves:n0;Compte du Trésor|Treasury account:n0;Pensions au jour le jour|Overnight reverse repos:n1",
          )}
          data={{
            type: "facts",
            values: [
              last(net)?.value ?? null,
              change(net, 1),
              change(net, 12),
              last(all.get("assets"))?.value ?? null,
              last(all.get("reserves"))?.value ?? null,
              last(all.get("treasury"))?.value ?? null,
              last(parked)?.value ?? null,
            ],
          }}
        />
      </Line>
      <Line weight={3}>
        <Section title="Liquidité nette, milliards de dollars|Net liquidity, billion dollars">
          <History
            title="Liquidité nette|Net liquidity"
            curves={[{ name: "Liquidité nette|Net liquidity", series: net }]}
            from={start(params.range, end, net.days[0] ?? end - 1)}
            to={end}
            digits={0}
            bands={RECESSIONS}
          />
        </Section>
        <Section title="Ce qui la compose, milliards de dollars|What it is made of, billion dollars">
          <History
            title="Composantes|Components"
            curves={[
              { name: "Bilan de la Fed|Fed balance sheet", series: all.get("assets") },
              { name: "Réserves des banques|Bank reserves", series: all.get("reserves") },
              { name: "Compte du Trésor|Treasury account", series: all.get("treasury") },
              { name: "Pensions au jour le jour|Overnight reverse repos", series: parked },
            ]}
            from={start(params.range, end, all.get("assets")?.days[0] ?? end - 1)}
            to={end}
            digits={0}
            zero
          />
        </Section>
      </Line>
      <Line weight={2}>
        <Put
          width={3}
          block={table(
            "Bilan de la Fed, milliards de dollars|Fed balance sheet, billion dollars",
            "Poste|Item;Niveau|Level:n0;Semaine|Week:c0;1M:c0;3M:c0;1A|1Y:c0;Deux ans|Two years:spark",
          )}
          data={{
            type: "table",
            rows: [
              row(tr("Liquidité nette|Net liquidity"), net),
              ...LINES.map(([key, name]) => row(tr(name), all.get(key))),
              row(tr("Pensions au jour le jour|Overnight reverse repos"), parked),
            ],
          }}
        />
        <Put
          width={2}
          block={plot(
            "Liquidité nette, variation de la semaine, milliards de dollars|Net liquidity, weekly change, billion dollars",
            "Semaine|Week",
            { style: "bars", digits: 0 },
          )}
          data={{
            type: "plot",
            x: net.days.slice(-26).map((d) => desk.date(d).slice(0, 5)),
            values: [weeks.slice(1).map((v, i) => v - weeks[i]!)],
          }}
        />
      </Line>
    </Frame>
  );
}

/* ---------- Banques centrales ---------- */

/** Les banques nationales de la zone euro sont déjà dans « XM » : jamais les deux. */
const IN_EURO = new Set("DE FR IT ES NL BE AT LU GR PT IE FI SK SI LT LV EE HR".split(" "));
const MAIN = ["US", "XM", "CN", "JP", "CH", "GB"];
function Banks({ desk }: { desk: LiquidityDesk }) {
  const { params, change: save, tr, month, language } = desk;
  const assets = useSource({ kind: "assets" });
  const balance = useSource({ kind: "balance" });
  const all = useMemo(() => {
    const out = new Map([...assets.series].filter(([code]) => !IN_EURO.has(code)));
    const fed = monthEnds(scale(balance.series.get("assets"), 1e-3));
    return fed.days.length ? out.set("US", { ...fed, key: "US" }) : out;
  }, [assets, balance]);
  const sum = useMemo(() => total(all, MAIN), [all]);
  const now = last(sum);
  const codes = [...all.keys()].sort((a, b) => last(all.get(b))!.value - last(all.get(a))!.value);
  const chosen = params.banks.length ? params.banks : NORMAL.banks;
  const end = Math.max(assets.last ?? 0, last(all.get("US"))?.day ?? 0) || today();
  return (
    <Frame
      desk={desk}
      tabs={TABS}
      controls={
        <>
          <Picks
            value={chosen}
            options={codes.map((c) => [c, areaName(c, language)] as const)}
            onChange={(banks) => save({ banks })}
          />
          <RangePick value={params.range} onChange={(range) => save({ range })} />
        </>
      }
      sources={[assets, balance]}
      needed={[assets, balance]}
      note="Bilans convertis en dollars par la BRI : ils bougent aussi avec les changes. Total : Fed, BCE et zone euro, Chine, Japon, Suisse, Royaume-Uni.|Balance sheets converted to dollars by the BIS: exchange rates move them too. Total: Fed, ECB and euro area, China, Japan, Switzerland, United Kingdom."
    >
      <Line weight={3}>
        <Section
          title={`${tr("Six grandes banques centrales, milliards de dollars|Six main central banks, billion dollars")}${now ? ` : ${desk.number(now.value, 0)} (${month(now.day)})` : ""}`}
        >
          <History
            title="Total"
            curves={[{ name: "Total", series: sum }]}
            from={start(params.range, end, sum.days[0] ?? end - 1)}
            to={end}
            digits={0}
          />
        </Section>
        <Section title="Bilan par banque, milliards de dollars|Balance sheet by bank, billion dollars">
          <History
            title="Bilans|Balance sheets"
            curves={chosen.map((c) => ({ name: areaName(c, language), series: all.get(c) }))}
            from={start(params.range, end, all.get("US")?.days[0] ?? end - 1)}
            to={end}
            digits={0}
          />
        </Section>
      </Line>
      <Line weight={3}>
        <Put
          width={3}
          block={table(
            "Banques centrales|Central banks",
            "Banque|Bank;Bilan, Md$|Assets, $bn:n0;Mois|Month;3 mois|3 months:p1;1 an|1 year:p1;5 ans|5 years:p1;Part des six grandes|Share of the six:part;Dix ans|Ten years:spark",
          )}
          data={{
            type: "table",
            rows: codes.map((c): Cell[] => {
              const s = all.get(c)!;
              const level = last(s)!;
              const share = MAIN.includes(c) && now ? at(s, now.day)! / now.value : null;
              return [
                bankName(c, language),
                level.value,
                month(level.day),
                growth(s, 3),
                growth(s, 12),
                growth(s, 60),
                share,
                outline(s, 120),
              ];
            }),
          }}
        />
        <Section
          width={2}
          title="Total des six, variation sur un an, %|Total of the six, change over a year, %"
        >
          <History
            title="Sur un an|Over a year"
            curves={[{ name: "Sur un an|Over a year", series: yearly(sum) }]}
            from={start(params.range, end, yearly(sum).days[0] ?? end - 1)}
            to={end}
            digits={1}
            unit="%"
            zero
          />
        </Section>
      </Line>
    </Frame>
  );
}

/* ---------- Masse monétaire ---------- */

const MONEY: [key: string, name: Text][] = [
  ["M2", "M2"],
  ["M1", "M1"],
  ["base", "Base monétaire|Monetary base"],
  ["cash", "Billets et pièces|Notes and coins"],
];
function Money({ desk }: { desk: LiquidityDesk }) {
  const { params, change: save, tr, month } = desk;
  const money = useSource({ kind: "money" });
  const prices = useSource({ kind: "prices" });
  const end = Math.max(money.last ?? 0, prices.last ?? 0) || today();
  const growths = useMemo(
    () => new Map(MONEY.map(([key]) => [key, yearly(money.series.get(key))])),
    [money],
  );
  const inflation = prices.series.get("US");
  const from = (s: Series | undefined) => start(params.range, end, s?.days[0] ?? end - 1);
  return (
    <Frame
      desk={desk}
      tabs={TABS}
      controls={<RangePick value={params.range} onChange={(range) => save({ range })} />}
      sources={[money, prices]}
    >
      <Line weight={3}>
        <Section title="M2 et inflation, variation sur un an, %|M2 and inflation, change over a year, %">
          <History
            title="M2 et inflation|M2 and inflation"
            curves={[
              { name: "M2", series: growths.get("M2") },
              { name: "Inflation", series: inflation },
            ]}
            from={from(growths.get("M2"))}
            to={end}
            digits={1}
            unit="%"
            zero
            bands={RECESSIONS}
          />
        </Section>
        <Section title="Monnaie, milliards de dollars|Money, billion dollars">
          <History
            title="Monnaie|Money"
            curves={MONEY.map(([key, name]) => ({ name, series: money.series.get(key) }))}
            from={from(money.series.get("M2"))}
            to={end}
            digits={0}
            zero
          />
        </Section>
      </Line>
      <Line>
        <Put
          block={table(
            "Agrégats américains, milliards de dollars|US aggregates, billion dollars",
            "Agrégat|Aggregate;Niveau|Level:n0;Mois|Month;1M:p1;3M:p1;6M:p1;1A|1Y:p1;5A|5Y:p1;Croissance, dix ans|Growth, ten years:spark",
          )}
          data={{
            type: "table",
            rows: MONEY.map(([key, name]): Cell[] => {
              const s = money.series.get(key);
              return [
                tr(name),
                last(s)?.value ?? null,
                month(last(s)?.day),
                ...[1, 3, 6, 12, 60].map((m) => growth(s, m)),
                outline(growths.get(key), 120),
              ];
            }),
          }}
        />
      </Line>
    </Frame>
  );
}
function Liquidity(props: PanelProps) {
  const desk = useDesk(props, NORMAL, { tab: [0, 1, 2], range: RANGES });
  if (desk.params.tab === 1) return <Banks desk={desk} />;
  if (desk.params.tab === 2) return <Money desk={desk} />;
  return <Fed desk={desk} />;
}
export const modules: PanelModule[] = [
  {
    code: "LIQUIDITE",
    aliases: ["M2", "BILANS", "FEDBS"],
    Panel: Liquidity,
    flush: true,
  },
];
