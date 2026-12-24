import { useMemo, useState } from "react";
import { announced, expected, MOMENTS, momentOf } from "../companies/agenda";
import { useCompany } from "../companies/chosen";
import { INDUSTRIES } from "../companies/industries";
import { useCompanies } from "../companies/list";
import {
  FIELD_IDS,
  FIELDS,
  median,
  PRESETS,
  sectors,
  sheets,
  sum,
  type FieldId,
  type Sector,
  type Sheet,
} from "../companies/market";
import { formatTime } from "../format";
import { Frame, useDesk } from "../macro/Frame";
import { DAY_MS, noon } from "../macro/math";
import { useSource } from "../macro/source";
import { Pick } from "../market/MarketPanel";
import type { PanelModule, PanelProps } from "../modules";
import { facts, plot, scatter, table, type Cell, type Text } from "../screens/model";
import { Rules } from "../screens/RuleList";
import { match, parseRules, writeRules } from "../screens/rules";
import { Line, Put, Section } from "../screens/Screen";

/** Tableau de toutes les sociétés, et sa source. */
function useSheets() {
  const list = useCompanies();
  const source = useSource({ kind: "companies" });
  const data = source.contents.companies;
  const all = useMemo(() => (data && list.length ? sheets(data, list) : []), [data, list]);
  return { source, all, years: data?.years ?? [] };
}
const billion = (v: number | null) => (v === null ? null : v / 1000);
const of = (members: readonly Sheet[], key: FieldId) => median(members.map((m) => m[key]));
const ESTIMATED =
  "Rapports calculés par Orvane sur les comptes publiés|Ratios computed by Orvane on published accounts";

/* ---------- Secteurs ---------- */

const SECTOR = { tab: 0, industry: "software", x: "growth" as FieldId, y: "operating" as FieldId };
const SECTOR_TABS = ["Secteurs|Industries", "Sociétés|Companies"];
const AXES: FieldId[] = [
  ...(["growth", "pace", "lately", "gross", "operating", "net"] as const),
  ...(["free", "research", "roe", "debt"] as const),
];
/** Au-delà, un point écraserait tous les autres. */
const clip = (v: number) => Math.max(-60, Math.min(120, v));

function Industries(props: PanelProps) {
  const desk = useDesk(props, SECTOR, {
    tab: [0, 1],
    industry: INDUSTRIES.map((i) => i.id),
    x: AXES,
    y: AXES,
  });
  const { params, change, tr } = desk;
  const { source, all, years } = useSheets();
  const groups = useMemo(() => sectors(all), [all]);
  const group = groups.find((g) => g.industry.id === params.industry) ?? groups[0];
  const axis = (key: "x" | "y", label: Text) => (
    <Pick
      label={tr(label)}
      value={params[key]}
      options={AXES.map((f) => [f, tr(FIELDS[f].name)] as const)}
      onChange={(f) => change({ [key]: f })}
    />
  );
  return (
    <Frame
      desk={desk}
      tabs={SECTOR_TABS}
      controls={
        <>
          <Pick
            label={tr("Secteur|Industry")}
            value={group?.industry.id ?? params.industry}
            options={[...groups]
              .map((g) => [g.industry.id, tr(g.industry.name)] as const)
              .sort((a, b) => a[1].localeCompare(b[1]))}
            onChange={(industry) => change({ industry })}
          />
          {axis("x", "Mesure en largeur|Horizontal measure")}
          {axis("y", "Mesure en hauteur|Vertical measure")}
        </>
      }
      sources={[source]}
      needed={[source]}
      estimated={ESTIMATED}
      note="Sociétés cotées aux États-Unis de plus de 5 millions de dollars de ventes, comptes en dollars. Chaque secteur est décrit par sa société du milieu : la moitié fait mieux. Banques et assurances publient rarement un résultat opérationnel.|Companies listed in the United States with over 5 million dollars of sales, accounts in dollars. Each industry is described by its middle company: half do better. Banks and insurers seldom publish operating income."
    >
      {group && <Industry {...{ desk, groups, group, years }} total={all.length} />}
    </Frame>
  );
}
function Industry(props: {
  desk: ReturnType<typeof useDesk<typeof SECTOR>>;
  groups: readonly Sector[];
  group: Sector;
  years: readonly number[];
  total: number;
}) {
  const { desk, groups, group, years } = props;
  const { params, change, tr } = desk;
  const { ticker, share } = useCompany("");
  const { members } = group;
  const [x, y] = [params.x, params.y];
  const cloud = (title: Text, points: { label: string; x: number | null; y: number | null }[]) => {
    const known = points.flatMap((p) =>
      p.x === null || p.y === null ? [] : [{ label: p.label, x: clip(p.x), y: clip(p.y) }],
    );
    const unit = (f: FieldId) => `${tr(FIELDS[f].name)}, ${FIELDS[f].unit}`;
    return {
      // Un nom s'écrit à côté de son point tant qu'il y a la place.
      block: scatter(title, unit(x), unit(y), " ", 20),
      data: { type: "scatter" as const, points: known },
    };
  };
  const margins = (["gross", "operating", "net"] as const).map((k) =>
    years.map((_, i) => median(members.map((m) => m.margins[k][i] ?? null))),
  );
  const lines = (
    <Put
      block={plot(
        `${tr(group.industry.name)} : ${tr("marge de la société du milieu, %|margin of the middle company, %")}`,
        "Brute|Gross;Opérationnelle|Operating;Nette|Net",
        { digits: 1, unit: "%", bridge: true },
      )}
      data={{ type: "plot", x: years.map(String), values: margins }}
    />
  );
  if (params.tab === 0) {
    const map = cloud(
      "Secteurs ; un clic choisit|Industries; click to choose",
      groups.map((g) => ({
        label: tr(g.industry.name),
        x: of(g.members, x),
        y: of(g.members, y),
      })),
    );
    const columns = ["growth", "lately", "gross", "operating", "net", "roe", "debt"] as const;
    return (
      <>
        <Line weight={4}>
          <Put
            block={table(
              `${groups.length} ${tr("secteurs|industries")}, ${desk.number(props.total, 0)} ${tr("sociétés|companies")}`,
              "Secteur|Industry;Sociétés|Companies:n0;Ventes, Md$|Sales, $bn:n0;Croissance|Growth:p1;Dernier trimestre|Last quarter:p1;Marge brute|Gross margin:r1;Opérationnelle|Operating:r1;Nette|Net:r1;Capitaux propres|Return on equity:r1;Dettes / actifs|Liabilities / assets:r0",
            )}
            data={{
              type: "table",
              rows: groups.map(({ industry, members: own }): Cell[] => [
                tr(industry.name),
                own.length,
                billion(sum(own.map((m) => m.revenue))),
                ...columns.map((k) => of(own, k)),
              ]),
            }}
            pick={{
              is: (r) => r[0] === tr(group.industry.name),
              on: (r) =>
                change({
                  industry: groups.find((g) => tr(g.industry.name) === r[0])!.industry.id,
                }),
            }}
          />
        </Line>
        <Line weight={3}>
          <Put
            {...map}
            choose={{
              on: (name) => {
                const found = groups.find((g) => tr(g.industry.name) === name);
                if (found) change({ industry: found.industry.id });
              },
              is: (name) => name === tr(group.industry.name),
            }}
          />
          {lines}
        </Line>
      </>
    );
  }
  const total = sum(members.map((m) => m.revenue));
  const ranked = [...members].sort((a, b) => (b.revenue ?? 0) - (a.revenue ?? 0));
  const first = cloud(
    "Quarante premières par les ventes|Forty largest by sales",
    ranked.slice(0, 40).map((m) => ({ label: m.listed.ticker, x: m[x], y: m[y] })),
  );
  const keys = ["growth", "lately", "gross", "operating", "net", "free", "roe", "debt"] as const;
  return (
    <>
      <Line weight={4}>
        <Put
          block={table(
            `${tr(group.industry.name)} : ${members.length} ${tr("sociétés|companies")}`,
            "Symbole|Symbol;Société|Company:cut@16;Exercice|Year;Ventes, M$|Sales, $M:n0;Part du secteur|Share of industry:part;Croissance|Growth:p1;Dernier trimestre|Last quarter:p1;Brute|Gross:r1;Opér.|Oper.:r1;Nette|Net:r1;Trésorerie libre|Free cash flow:r1;Capitaux propres|Return on equity:r1;Dettes / actifs|Liabilities / assets:r0;Ventes|Sales:spark",
          )}
          data={{
            type: "table",
            rows: ranked.map((m): Cell[] => [
              m.listed.ticker,
              m.listed.name,
              String(m.year),
              m.revenue,
              total && m.revenue !== null ? m.revenue / total : null,
              ...keys.map((k) => m[k]),
              m.sales.filter((v) => v !== null),
            ]),
          }}
          pick={{ is: (r) => r[0] === ticker, on: (r) => share(String(r[0])) }}
        />
      </Line>
      <Line weight={3}>
        <Put {...first} choose={{ on: share, is: (name) => name === ticker }} />
        {lines}
      </Line>
    </>
  );
}

/* ---------- Recherche d'actions ---------- */

const SCREEN = { tab: 0, industry: "all", rules: PRESETS[0]![1] };
const SHOWN = 200;
/** Noms courts, en tête de colonne. */
const HEADS: Record<FieldId, Text> = {
  ...{ revenue: "Ventes|Sales", growth: "Croissance|Growth", pace: "3 ans|3 years" },
  ...{ lately: "Trimestre|Quarter", gross: "Brute|Gross", operating: "Opér.|Oper." },
  ...{ net: "Nette|Net", free: "Tréso. libre|Free cash", research: "Recherche|Research" },
  ...{ roe: "Cap. propres|Equity", debt: "Dettes|Liabilities", returned: "Rendu|Returned" },
};

function Screener(props: PanelProps) {
  const desk = useDesk(props, SCREEN, {
    tab: [0],
    industry: ["all", ...INDUSTRIES.map((i) => i.id)],
  });
  const { params, change, tr, number } = desk;
  const { source, all } = useSheets();
  const { ticker, share } = useCompany("");
  const rules = parseRules(params.rules, FIELD_IDS);
  const pool = all.filter((s) => params.industry === "all" || s.industry.id === params.industry);
  const found = pool.flatMap((s) => {
    const values = match(rules, (f) => s[f]);
    return values ? [{ s, values }] : [];
  });
  const preset = PRESETS.findIndex(([, text]) => text === params.rules);
  const asked = new Set<FieldId>(rules.map((r) => r.field));
  const extra = (["revenue", "growth", "lately", "operating", "roe"] as const).filter(
    (f) => !asked.has(f),
  );
  const head = (f: FieldId) => {
    const [fr, en] = HEADS[f].split("|");
    const { unit } = FIELDS[f];
    return `${fr}, ${unit}|${en}, ${unit}:n${f === "revenue" ? 0 : 1}`;
  };
  const byIndustry = sectors(found.map((x) => x.s)).sort(
    (a, b) => b.members.length - a.members.length,
  );
  return (
    <Frame
      desk={desk}
      sources={[source]}
      needed={[source]}
      estimated={ESTIMATED}
      note="Une société doit respecter toutes les règles, sur son dernier exercice publié ; une mesure absente ne respecte aucune règle. Un clic la montre dans les écrans d'entreprise. Un filtre n'est pas un conseil.|A company must meet every rule, on its last published fiscal year; a missing measure meets none. Click to show it in the company screens. A filter is not advice."
      controls={
        <>
          <Pick
            label={tr("Modèle de règles|Rule preset")}
            value={preset}
            options={[
              ...(preset < 0 ? [[-1, tr("Mes règles|My rules")] as const] : []),
              ...PRESETS.map(([name], i) => [i, tr(name)] as const),
            ]}
            onChange={(i) => change({ rules: PRESETS[i]![1] })}
          />
          <Pick
            label={tr("Secteur|Industry")}
            value={params.industry}
            options={[
              ["all", tr("Tous les secteurs|All industries")] as const,
              ...INDUSTRIES.map((i) => [i.id, tr(i.name)] as const).sort((a, b) =>
                a[1].localeCompare(b[1]),
              ),
            ]}
            onChange={(industry) => change({ industry })}
          />
        </>
      }
    >
      <Line fixed>
        <Section fixed title="Règles|Rules">
          <Rules
            fields={FIELDS}
            rules={rules}
            onChange={(r) => change({ rules: writeRules(r) })}
            tr={tr}
          />
        </Section>
      </Line>
      <Line>
        <Put
          width={5}
          block={table(
            `${number(found.length, 0)} ${tr("sociétés sur|companies out of")} ${number(pool.length, 0)}${found.length > SHOWN ? `, ${tr(`les ${SHOWN} plus grandes|the ${SHOWN} largest`)}` : ""}`,
            [
              "Symbole|Symbol;Société|Company:cut@14;Secteur|Industry:cut@12",
              ...rules.map((r) => head(r.field)),
              ...extra.map(head),
              "Ventes|Sales:spark",
            ].join(";"),
          )}
          data={{
            type: "table",
            rows: found
              .slice(0, SHOWN)
              .map(({ s, values }): Cell[] => [
                s.listed.ticker,
                s.listed.name,
                tr(s.industry.name),
                ...values,
                ...extra.map((f) => s[f]),
                s.sales.filter((v) => v !== null),
              ]),
          }}
          pick={{ is: (r) => r[0] === ticker, on: (r) => share(String(r[0])) }}
        />
        <Put
          width={1.4}
          block={{
            ...table(
              "Par secteur ; un clic filtre|By industry; click to filter",
              "Secteur|Industry:cut@0;Trouvées|Found:n0",
            ),
            bare: true,
          }}
          data={{
            type: "table",
            rows: byIndustry.map((g): Cell[] => [tr(g.industry.name), g.members.length]),
          }}
          pick={{
            is: (r) => r[0] === tr(INDUSTRIES.find((i) => i.id === params.industry)?.name ?? ""),
            on: (r) => {
              const id = INDUSTRIES.find((i) => tr(i.name) === r[0])!.id;
              change({ industry: id === params.industry ? "all" : id });
            },
          }}
        />
      </Line>
    </Frame>
  );
}

/* ---------- Calendrier des résultats ---------- */

const AGENDA = { tab: 0 };
const AHEAD = 45;
const BEHIND = 45;

function Agenda(props: PanelProps) {
  const desk = useDesk(props, AGENDA, { tab: [0, 1] });
  const { params, tr, settings } = desk;
  const list = useCompanies();
  const source = useSource({ kind: "releases" });
  const { source: accounts, all } = useSheets();
  const { ticker, share } = useCompany("");
  // L'heure d'ouverture de l'écran suffit : ces dates changent une fois par jour.
  const [now] = useState(() => Date.now());
  const byCik = useMemo(() => new Map(list.map((c) => [c.cik, c])), [list]);
  const bySheet = useMemo(() => new Map(all.map((s) => [s.listed.cik, s])), [all]);
  const releases = source.contents.releases ?? [];
  const who = (cik: number): Cell[] => {
    const c = byCik.get(cik);
    const s = bySheet.get(cik);
    return [c?.ticker ?? "", c?.name ?? "", s ? tr(s.industry.name) : null];
  };
  const coming = expected(releases, now, AHEAD);
  const past = announced(releases, now, BEHIND);
  const [from, moments] =
    params.tab === 0 ? [now - 7 * DAY_MS, coming] : [now - BEHIND * DAY_MS, past];
  const days = Array.from(
    { length: params.tab === 0 ? 7 + AHEAD : BEHIND + 1 },
    (_, i) => Math.floor(from / DAY_MS) + i,
    // Les bourses sont fermées le samedi et le dimanche.
  ).filter((d) => [1, 2, 3, 4, 5].includes(new Date(noon(d)).getUTCDay()));
  const count = (d: number) => moments.filter((x) => Math.floor(x.ms / DAY_MS) === d).length;
  const pick = { is: (r: Cell[]) => r[2] === ticker, on: (r: Cell[]) => share(String(r[2])) };
  const next = coming.find((c) => c.ms > now);
  return (
    <Frame
      desk={desk}
      tabs={["À venir|Upcoming", "Publiés|Released"]}
      sources={[source, accounts]}
      needed={[source]}
      estimated={
        "Dates à venir : celles de l'an dernier, cinquante-deux semaines plus tard|Upcoming dates: last year's, fifty-two weeks later"
      }
      note="Parmi les deux cents plus grandes sociétés, celles qui annoncent leurs résultats à la SEC. Les dates à venir sont estimées, pas confirmées ; les autres viennent des rapports 8-K. Un clic montre la société ailleurs.|Among the two hundred largest companies, those that report results to the SEC. Upcoming dates are estimates, not confirmed; the others come from 8-K reports. Click to show the company elsewhere."
    >
      <Line fixed>
        <Put
          block={facts(
            "Annonces|Releases",
            "Sociétés suivies|Companies followed:n0;Attendues sous 7 jours|Expected within 7 days:n0;Sous 30 jours|Within 30 days:n0;Prochaine, vers le|Next, around:date;Société|Company:t;Publiées en 7 jours|Released in 7 days:n0",
          )}
          data={{
            type: "facts",
            values: [
              releases.length,
              ...[7, 30].map(
                (n) => coming.filter((c) => c.ms > now && c.ms < now + n * DAY_MS).length,
              ),
              next?.ms ?? null,
              next ? String(who(next.cik)[0]) : null,
              announced(releases, now, 7).length,
            ],
          }}
        />
      </Line>
      <Line weight={1.4}>
        <Put
          block={plot(
            params.tab === 0
              ? "Annonces attendues chaque jour|Releases expected each day"
              : "Annonces faites chaque jour|Releases made each day",
            "Sociétés|Companies",
            { style: "bars", digits: 0 },
          )}
          data={{
            type: "plot",
            x: days.map((d) =>
              formatTime(noon(d), { ...settings, timeZone: "UTC" }, "date").slice(0, 5),
            ),
            values: [days.map(count)],
          }}
        />
      </Line>
      <Line weight={4}>
        {params.tab === 0 ? (
          <Put
            block={table(
              "Attendues, de la plus proche à la plus lointaine|Expected, nearest first",
              "Vers le|Around:date;Moment habituel|Usual time;Symbole|Symbol;Société|Company:cut@18;Secteur|Industry:cut@16;Dernière annonce|Last release:date;Ventes, M$|Sales, $M:n0;Dernier trimestre|Last quarter:p1;Marge nette|Net margin:r1",
            )}
            data={{
              type: "table",
              rows: coming.map((c): Cell[] => {
                const s = bySheet.get(c.cik);
                return [
                  c.ms,
                  tr(MOMENTS[momentOf(c.last)]),
                  ...who(c.cik),
                  ...[c.last, s?.revenue ?? null, s?.lately ?? null, s?.net ?? null],
                ];
              }),
            }}
            pick={pick}
          />
        ) : (
          <Put
            block={table(
              "Publiées, la plus récente d'abord|Released, latest first",
              "Date:date;Heure|Time;Symbole|Symbol;Société|Company:cut@18;Secteur|Industry:cut@16;Trimestre clos le|Quarter ended:date;Moment;Ventes sur un an|Sales, year on year:p1",
            )}
            data={{
              type: "table",
              rows: past.map((c): Cell[] => {
                const s = bySheet.get(c.cik);
                // Un trimestre clos fin octobre compte pour celui de septembre ; les ventes d'un autre
                // trimestre tromperaient.
                const isSame = s?.quarter != null && Math.abs(s.quarter - c.end) < 46;
                return [
                  c.ms,
                  formatTime(c.ms, settings, "minute"),
                  ...who(c.cik),
                  noon(c.end),
                  tr(MOMENTS[momentOf(c.ms)]),
                  isSame ? s.lately : null,
                ];
              }),
            }}
            pick={pick}
          />
        )}
      </Line>
    </Frame>
  );
}

export const modules: PanelModule[] = [
  { code: "SECTORIEL", aliases: ["BI", "INDUSTRIE"], Panel: Industries, flush: true },
  { code: "ACTSCAN", aliases: ["EQS"], Panel: Screener, flush: true },
  { code: "CALRES", aliases: ["EARNINGSCAL"], Panel: Agenda, flush: true },
];
