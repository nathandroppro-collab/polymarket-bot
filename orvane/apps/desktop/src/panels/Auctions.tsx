import { useMemo } from "react";
import {
  before,
  benchmark,
  family,
  history,
  lines,
  type Family,
  type Line as Term,
} from "../macro/auctions";
import { RangePick, start } from "../macro/controls";
import { RECESSIONS } from "../macro/cycle";
import { Frame, useDesk, type Desk } from "../macro/Frame";
import { History } from "../macro/History";
import { change, combine, growth, last, noon, outline, today, yearly } from "../macro/math";
import { useSource, type Auction } from "../macro/source";
import { Pick } from "../market/MarketPanel";
import type { PanelModule, PanelProps } from "../modules";
import { facts, plot, table, type Cell, type Text } from "../screens/model";
import { Line, Put, Section } from "../screens/Screen";

const NORMAL = { tab: 0, family: "all", line: "nominal|10Y", range: 60 };
const TABS = ["Résultats|Results", "Par échéance|By maturity", "Dette américaine|US debt"];
const RANGES = [12, 24, 60, 120, 0];
const FAMILIES: Record<Family, Text> = {
  bill: "Bons à court terme|Bills",
  nominal: "Obligations|Notes and bonds",
  linked: "Indexées sur l'inflation|Inflation-linked",
  floating: "Taux variable|Floating rate",
};
type AuctionDesk = Desk<typeof NORMAL>;
/** Au-delà, le fichier du Trésor n'est plus à jour : l'écran le dit. */
const LATE_DAYS = 14;

function useAuctions(desk: AuctionDesk) {
  const source = useSource({ kind: "auctions" });
  const all = useMemo(() => source.contents.auctions ?? [], [source]);
  const terms = useMemo(() => lines(all), [all]);
  const newest = all.find((a) => a.rate !== null)?.day ?? null;
  const chosen = terms.find((l) => l.id === desk.params.line) ?? terms[0];
  const late = newest !== null && today() - newest > LATE_DAYS;
  return {
    source: { ...source, last: newest },
    all,
    terms,
    chosen,
    newest,
    note: late
      ? `Le fichier ouvert du Trésor s'arrête au ${desk.date(newest)} : les adjudications plus récentes n'y sont pas.|The Treasury's open file stops on ${desk.date(newest)}: later auctions are not in it.`
      : "Demande / offre : montant demandé pour un dollar mis en vente. Indirects : surtout banques centrales et fonds étrangers. Banques : ce qui reste aux teneurs de marché.|Bid-to-cover: amount asked for each dollar on sale. Indirect: mostly foreign central banks and funds. Dealers: what is left to market makers.",
  };
}
/** « 10 ans », « 13 semaines », « 5 ans, indexée ». */
function termName(tr: (t: Text) => string, term: string, kind: Family): string {
  const count = Number.parseInt(term);
  const long = tr(
    term.endsWith("W") ? `${count} semaines|${count} weeks` : `${count} ans|${count} years`,
  );
  const more =
    kind === "linked"
      ? tr(", indexée|, inflation-linked")
      : kind === "floating"
        ? tr(", variable (marge)|, floating (margin)")
        : "";
  return long + more;
}

function LinePick({
  desk,
  terms,
  chosen,
}: {
  desk: AuctionDesk;
  terms: Term[];
  chosen: Term | undefined;
}) {
  return (
    <Pick
      label={desk.tr("Échéance|Maturity")}
      value={chosen?.id ?? ""}
      options={terms.map((l) => [l.id, termName(desk.tr, l.term, l.family)] as const)}
      onChange={(line) => desk.change({ line })}
    />
  );
}
/** Taux, demande et acheteurs d'une même échéance au fil du temps. */
function Charts({ desk, line, end }: { desk: AuctionDesk; line: Term | undefined; end: number }) {
  const { tr } = desk;
  const name = line ? termName(tr, line.term, line.family) : "";
  const curves = useMemo(
    () => ({
      rate: history(line, "rate"),
      cover: history(line, "cover"),
      buyers: (["indirect", "direct", "dealers"] as const).map((k) => history(line, k, 100)),
    }),
    [line],
  );
  const from = start(desk.params.range, end, curves.rate.days[0] ?? end - 1);
  return (
    <>
      <Section title={`${name} : ${tr("taux d'adjudication, %|auction rate, %")}`}>
        <History
          title="Taux d'adjudication|Auction rate"
          curves={[{ name: "Taux|Rate", series: curves.rate }]}
          from={from}
          to={end}
          digits={3}
          unit="%"
        />
      </Section>
      <Section title={`${name} : ${tr("demande / offre|bid-to-cover")}`}>
        <History
          title="Demande / offre|Bid-to-cover"
          curves={[{ name: "Demande / offre|Bid-to-cover", series: curves.cover }]}
          from={from}
          to={end}
        />
      </Section>
      <Section title={`${name} : ${tr("acheteurs, % du montant|buyers, % of the amount")}`}>
        <History
          title="Acheteurs|Buyers"
          curves={[
            { name: "Indirects|Indirect", series: curves.buyers[0] },
            { name: "Directs|Direct", series: curves.buyers[1] },
            { name: "Banques|Dealers", series: curves.buyers[2] },
          ]}
          from={from}
          to={end}
          digits={0}
          unit="%"
          zero
        />
      </Section>
    </>
  );
}

const SHOWN = 300;
function Results({ desk }: { desk: AuctionDesk }) {
  const { params, change: save, tr } = desk;
  const { source, all, terms, chosen, newest, note } = useAuctions(desk);
  const places = useMemo(() => {
    const out = new Map<Auction, readonly [Term, number]>();
    for (const l of terms) l.results.forEach((a, i) => out.set(a, [l, i]));
    return out;
  }, [terms]);
  const shown = all
    // Une annonce passée dont le résultat n'est jamais arrivé ne dit rien.
    .filter((a) => a.rate !== null || a.day >= today())
    .filter((a) => params.family === "all" || family(a) === params.family)
    .slice(0, SHOWN);
  const ids = useMemo(() => {
    const out = new Map<string, string>();
    for (const l of terms) out.set(termName(tr, l.term, l.family), l.id);
    return out;
    // La langue change les noms.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [terms, desk.language]);
  return (
    <Frame
      desk={desk}
      tabs={TABS}
      controls={
        <>
          <Pick
            label={tr("Titres|Securities")}
            value={params.family}
            options={[
              ["all", tr("Tous les titres|All securities")] as const,
              ...(Object.keys(FAMILIES) as Family[]).map((f) => [f, tr(FAMILIES[f])] as const),
            ]}
            onChange={(f) => save({ family: f })}
          />
          <RangePick value={params.range} options={RANGES} onChange={(range) => save({ range })} />
        </>
      }
      sources={[source]}
      note={note}
    >
      <Line>
        <Put
          width={7}
          block={table(
            "Adjudications, de la plus récente à la plus ancienne|Auctions, newest first",
            "Date:date;Titre|Security;Offert, Md$|Offered, $bn:n0;Taux|Rate:r3;Écart, pb|Change, bp:c0;Demande / offre|Bid-to-cover:n2;Contre moyenne|Vs average:c2;Indirects|Indirect:part;Directs|Direct:part;Banques|Dealers:part",
          )}
          data={{
            type: "table",
            rows: shown.map((a): Cell[] => {
              const term = benchmark(a);
              const [line, i] = places.get(a) ?? [undefined, 0];
              const previous = line?.results[i + 1]?.rate ?? null;
              const usual = before(line, i, "cover");
              return [
                noon(a.day),
                term ? termName(tr, term, family(a)) : a.term,
                a.offered === null ? null : a.offered / 1e9,
                a.rate,
                a.rate !== null && previous !== null ? (a.rate - previous) * 100 : null,
                a.cover,
                a.cover !== null && usual !== null ? a.cover - usual : null,
                a.indirect,
                a.direct,
                a.dealers,
              ];
            }),
          }}
          pick={{
            is: (r) => ids.get(String(r[1])) === chosen?.id,
            on: (r) => save({ line: ids.get(String(r[1])) ?? params.line }),
          }}
        />
        <div className="column" style={{ flexGrow: 3 }}>
          <Charts desk={desk} line={chosen} end={newest ?? today()} />
        </div>
      </Line>
    </Frame>
  );
}

function ByTerm({ desk }: { desk: AuctionDesk }) {
  const { params, change: save, tr } = desk;
  const { source, terms, chosen, newest, note } = useAuctions(desk);
  const names = new Map(terms.map((l) => [termName(tr, l.term, l.family), l.id]));
  return (
    <Frame
      desk={desk}
      tabs={TABS}
      controls={
        <>
          <LinePick desk={desk} terms={terms} chosen={chosen} />
          <RangePick value={params.range} options={RANGES} onChange={(range) => save({ range })} />
        </>
      }
      sources={[source]}
      note={note}
    >
      <Line weight={5}>
        <Put
          block={table(
            "Dernière adjudication, contre la moyenne des six précédentes|Latest auction, against the average of the previous six",
            "Échéance|Maturity;Date:date;Offert, Md$|Offered, $bn:n0;Taux|Rate:r3;Écart, pb|Change, bp:c0;Demande / offre|Bid-to-cover:n2;Moyenne|Average:n2;Écart|Gap:c2;Indirects|Indirect:part;Moyenne |Average :part;Banques|Dealers:part;Moyenne  |Average  :part;Demande, un an|Demand, one year:spark",
          )}
          data={{
            type: "table",
            rows: terms.map((l): Cell[] => {
              const [now, previous] = l.results;
              const usual = before(l, 0, "cover");
              return [
                termName(tr, l.term, l.family),
                noon(now!.day),
                now!.offered === null ? null : now!.offered / 1e9,
                now!.rate,
                now!.rate !== null && previous?.rate != null
                  ? (now!.rate - previous.rate) * 100
                  : null,
                now!.cover,
                usual,
                now!.cover !== null && usual !== null ? now!.cover - usual : null,
                now!.indirect,
                before(l, 0, "indirect"),
                now!.dealers,
                before(l, 0, "dealers"),
                outline(history(l, "cover"), 12),
              ];
            }),
          }}
          pick={{
            is: (r) => names.get(String(r[0])) === chosen?.id,
            on: (r) => save({ line: names.get(String(r[0])) ?? params.line }),
          }}
        />
      </Line>
      <Line weight={3}>
        <Charts desk={desk} line={chosen} end={newest ?? today()} />
      </Line>
    </Frame>
  );
}

const KINDS: [key: string, name: Text][] = [
  ["Total Interest-bearing Debt", "Toute la dette|All debt"],
  ["Treasury Bills", "Bons (moins d'un an)|Bills (under a year)"],
  ["Treasury Notes", "Notes (2 à 10 ans)|Notes (2 to 10 years)"],
  ["Treasury Bonds", "Obligations (20 et 30 ans)|Bonds (20 and 30 years)"],
];
function UsDebt({ desk }: { desk: AuctionDesk }) {
  const { params, change: save, tr, month, date } = desk;
  const debt = useSource({ kind: "debt" });
  const output = useSource({ kind: "world", indicator: "NY.GDP.MKTP.CD" });
  const shown = useMemo(() => {
    const whole = debt.series.get("total");
    const open = debt.series.get("public");
    const trillions = (s: typeof whole) => s && { ...s, values: s.values.map((v) => v / 1e12) };
    return {
      total: trillions(whole),
      open: trillions(open),
      inside: combine("inside", [whole, open], (a, b) => (a - b) / 1e12),
      growth: yearly(whole),
    };
  }, [debt]);
  const end = debt.last ?? today();
  const rate = debt.series.get("Total Interest-bearing Debt");
  const [now, average] = [last(shown.total), last(rate)];
  const gdp = last(output.series.get("US"));
  const from = (first: number | undefined) => start(params.range, end, first ?? end - 1);
  return (
    <Frame
      desk={desk}
      tabs={TABS}
      controls={
        <RangePick value={params.range} options={RANGES} onChange={(range) => save({ range })} />
      }
      sources={[debt, output]}
      estimated="intérêts sur un an : dette × taux moyen payé|interest over a year: debt × average rate paid"
    >
      <Line fixed>
        <Put
          block={facts(
            `${tr("Dette fédérale au|Federal debt on")} ${date(now?.day)}`,
            "Total, milliers de Md$|Total, $tn:n2;Sur un mois, Md$|Over a month, $bn:c0;Sur un an|Over a year:p1;Détenue par le public|Held by the public:n2;Dette / PIB|Debt / GDP:r0;Taux moyen payé|Average rate paid:r2;Intérêts sur un an, Md$|Interest over a year, $bn:n0",
          )}
          data={{
            type: "facts",
            values: [
              now?.value ?? null,
              ((v) => (v === null ? null : v * 1000))(change(shown.total, 1)),
              growth(shown.total, 12),
              last(shown.open)?.value ?? null,
              now && gdp ? (now.value / (gdp.value / 1e12)) * 100 : null,
              average?.value ?? null,
              now && average ? now.value * average.value * 10 : null,
            ],
          }}
        />
      </Line>
      <Line weight={3}>
        <Section title="Dette, milliers de milliards de dollars|Debt, trillion dollars">
          <History
            title="Dette fédérale|Federal debt"
            curves={[
              { name: "Total", series: shown.total },
              { name: "Détenue par le public|Held by the public", series: shown.open },
              {
                name: "Détenue par l'État lui-même|Held by the government itself",
                series: shown.inside,
              },
            ]}
            from={from(shown.total?.days[0])}
            to={end}
            digits={1}
            zero
          />
        </Section>
        <Section title="Dette, variation sur un an, %|Debt, change over a year, %">
          <History
            title="Sur un an|Over a year"
            curves={[{ name: "Sur un an|Over a year", series: shown.growth }]}
            from={from(shown.growth.days[0])}
            to={end}
            digits={1}
            unit="%"
            bands={RECESSIONS}
          />
        </Section>
      </Line>
      <Line weight={3}>
        <Section title="Taux moyen payé, %|Average rate paid, %">
          <History
            title="Taux moyen payé|Average rate paid"
            curves={KINDS.map(([key, name]) => ({ name, series: debt.series.get(key) }))}
            from={from(rate?.days[0])}
            to={end}
            unit="%"
          />
        </Section>
        <div className="column">
          <Put
            block={table(
              "Taux moyen par type de titre|Average rate by type",
              "Titre|Security;Taux|Rate:r2;Mois|Month;3 mois, pb|3 months, bp:c0;1 an, pb|1 year, bp:c0;5 ans, pb|5 years, bp:c0;Dix ans|Ten years:spark",
            )}
            data={{
              type: "table",
              rows: KINDS.map(([key, name]): Cell[] => {
                const s = debt.series.get(key);
                const bp = (m: number) => ((v) => (v === null ? null : v * 100))(change(s, m));
                return [
                  tr(name),
                  last(s)?.value ?? null,
                  month(last(s)?.day),
                  bp(3),
                  bp(12),
                  bp(60),
                  outline(s, 120),
                ];
              }),
            }}
          />
          <Put
            block={plot(
              "Dette nouvelle par an, milliards de dollars|New debt each year, billion dollars",
              "Dette nouvelle|New debt",
              { style: "bars", digits: 0 },
            )}
            data={newDebt(shown.total)}
          />
        </div>
      </Line>
    </Frame>
  );
}
/** Dette en fin d'année moins celle de la fin d'année d'avant ; l'année en cours s'arrête au dernier jour. */
function newDebt(s: ReturnType<typeof history> | undefined) {
  const ends = new Map<number, number>();
  s?.days.forEach((day, i) => ends.set(new Date(noon(day)).getUTCFullYear(), s.values[i]!));
  const years = [...ends.keys()].slice(1).slice(-16);
  return {
    type: "plot" as const,
    x: years.map(String),
    values: [years.map((y) => (ends.get(y)! - ends.get(y - 1)!) * 1000)],
  };
}
function Auctions(props: PanelProps) {
  const desk = useDesk(props, NORMAL, {
    tab: [0, 1, 2],
    range: RANGES,
    family: ["all", ...Object.keys(FAMILIES)],
  });
  if (desk.params.tab === 1) return <ByTerm desk={desk} />;
  if (desk.params.tab === 2) return <UsDebt desk={desk} />;
  return <Results desk={desk} />;
}
export const modules: PanelModule[] = [
  { code: "ADJUDICATIONS", aliases: ["AUCTIONS"], Panel: Auctions, flush: true },
];
