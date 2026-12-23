import { useMemo } from "react";
import {
  DEALS,
  dealsOf,
  FAMILIES,
  familyOf,
  formName,
  ITEMS,
  itemsOf,
  linkOf,
  type Deal,
  type DealKind,
  type Family,
} from "../companies/filings";
import { CompanyFrame } from "../companies/Frame";
import { fold } from "../commands/search";
import { formatTime } from "../format";
import { CopyLink } from "../macro/CopyLink";
import { useDesk } from "../macro/Frame";
import { yearOf } from "../macro/math";
import type { Company, Filing } from "../macro/source";
import { Pick } from "../market/MarketPanel";
import type { PanelModule, PanelProps } from "../modules";
import { plot, table, type Cell } from "../screens/model";
import { Line, Put, Section } from "../screens/Screen";

const DAY = 86_400_000;

/** Publication choisie : ce qu'elle est, et où la lire. */
function Chosen({
  c,
  filing,
  tr,
  when,
}: {
  c: Company;
  filing: Filing | undefined;
  tr: (t: string) => string;
  when: (ms: number) => string;
}) {
  if (!filing) return null;
  const [form, ms, period] = filing;
  return (
    <div className="prose">
      <p>
        <strong>
          {form} · {tr(formName(form))}
        </strong>
      </p>
      <p>
        {tr("Déposé le|Filed on")} {when(ms)}
        {period !== null && ` · ${tr("pour le|for")} ${when(period * DAY + DAY / 2).slice(0, 10)}`}
      </p>
      {itemsOf(filing).map((i) => (
        <p key={i}>
          {i} · {tr(ITEMS[i] ?? "Rubrique|Item")}
        </p>
      ))}
      <CopyLink link={linkOf(c, filing)} />
    </div>
  );
}

/* ---------- Dépôts officiels ---------- */

const DOCS = { own: "", family: "all", text: "", chosen: "" };

function Docs(props: PanelProps) {
  const desk = useDesk(props, DOCS, { family: ["all", ...Object.keys(FAMILIES)] });
  const { params, change, tr, settings } = desk;
  return (
    <CompanyFrame
      desk={desk}
      controls={
        <>
          <Pick
            label={tr("Famille|Family")}
            value={params.family}
            options={[
              ["all", tr("Tous les dépôts|All filings")] as const,
              ...(Object.keys(FAMILIES) as Family[]).map((f) => [f, tr(FAMILIES[f])] as const),
            ]}
            onChange={(family) => change({ family })}
          />
          <label className="entry">
            <input
              type="search"
              value={params.text}
              placeholder={tr("10-K, annuel, fusion…|10-K, annual, merger…")}
              aria-label={tr("Chercher un dépôt|Search a filing")}
              onChange={(e) => change({ text: e.target.value })}
            />
          </label>
        </>
      }
      note="Les mille derniers dépôts de la société à la SEC. Les documents se lisent sur sec.gov : Orvane en donne l'adresse.|The company's last thousand filings with the SEC. Documents are read on sec.gov: Orvane gives their address."
    >
      {(c) => {
        const wanted = params.text.trim().toUpperCase();
        const shown = c.filings.filter(
          ([form]) =>
            (params.family === "all" || familyOf(form) === params.family) &&
            (!wanted || form.startsWith(wanted) || fold(tr(formName(form))).includes(fold(wanted))),
        );
        const chosen = shown.find((f) => f[4] === params.chosen) ?? shown[0];
        const counts = (Object.keys(FAMILIES) as Family[]).map((f): Cell[] => {
          const own = c.filings.filter(([form]) => familyOf(form) === f);
          return [tr(FAMILIES[f]), own.length, own[0]?.[1] ?? null];
        });
        return (
          <Line weight={1}>
            <Put
              width={6}
              block={{
                ...table(
                  "Dépôts|Filings",
                  "Date:date;Heure|Time:t;Formulaire|Form;Période|Period:date;Contenu|Content:cut@0",
                ),
                bare: true,
              }}
              data={{
                type: "table",
                rows: shown.slice(0, 400).map((f): Cell[] => [
                  f[1],
                  formatTime(f[1], settings, "minute"),
                  f[0],
                  f[2] === null ? null : f[2] * DAY + DAY / 2,
                  familyOf(f[0]) === "events" && f[3]
                    ? itemsOf(f)
                        .map((i) => tr(ITEMS[i] ?? i))
                        .join(" ; ")
                    : tr(formName(f[0])),
                ]),
              }}
              pick={{
                is: (r) => chosen !== undefined && r[0] === chosen[1] && r[2] === chosen[0],
                on: (r) =>
                  change({ chosen: shown.find((f) => f[1] === r[0] && f[0] === r[2])?.[4] ?? "" }),
              }}
            />
            <div className="column" style={{ flexGrow: 3 }}>
              <Section title="Dépôt choisi|Chosen filing">
                <Chosen
                  c={c}
                  filing={chosen}
                  tr={tr}
                  when={(ms) => formatTime(ms, settings, "full")}
                />
              </Section>
              <Put
                block={table(
                  "Par famille|By family",
                  "Famille|Family;Dépôts|Filings:n0;Le dernier|Latest:date",
                )}
                data={{ type: "table", rows: counts }}
              />
            </div>
          </Line>
        );
      }}
    </CompanyFrame>
  );
}

/* ---------- Événements ---------- */

const EVENTS = { own: "", tab: 0, item: "all", kind: "all", chosen: "" };
const EVENT_TABS = ["Événements|Events", "Opérations sur titres|Corporate actions"];

function Events(props: PanelProps) {
  const desk = useDesk(props, EVENTS, {
    tab: [0, 1],
    item: ["all", ...Object.keys(ITEMS)],
    kind: ["all", ...Object.keys(DEALS)],
  });
  const { params, change, tr, settings } = desk;
  return (
    <CompanyFrame
      desk={desk}
      tabs={EVENT_TABS}
      controls={
        params.tab === 0 ? (
          <Pick
            label={tr("Événement|Event")}
            value={params.item}
            options={[
              ["all", tr("Tous les événements|All events")] as const,
              ...Object.entries(ITEMS)
                .filter(([i]) => i !== "9.01")
                .map(([i, name]) => [i, `${i} ${tr(name)}`] as const),
            ]}
            onChange={(item) => change({ item })}
          />
        ) : (
          <Pick
            label={tr("Opération|Action")}
            value={params.kind}
            options={[
              ["all", tr("Toutes les opérations|All actions")] as const,
              ...Object.entries(DEALS).map(([k, name]) => [k, tr(name)] as const),
            ]}
            onChange={(kind) => change({ kind })}
          />
        )
      }
      note="Une société américaine doit signaler un événement important sous quatre jours ouvrés, dans un rapport 8-K. Les rubriques sont celles du formulaire. Une société étrangère dépose des 6-K, sans rubrique.|A US company must report a material event within four business days, in an 8-K report. Items are those of the form. A foreign company files 6-Ks, without items."
    >
      {(c) => {
        if (params.tab === 1)
          return <Deals {...{ c, tr, settings, change }} kind={params.kind} at={params.chosen} />;
        const all = c.filings.filter(([form]) => familyOf(form) === "events");
        const shown = all.filter((f) => params.item === "all" || itemsOf(f).includes(params.item));
        const chosen = shown.find((f) => f[4] === params.chosen) ?? shown[0];
        return <Told {...{ c, all, shown, chosen, tr, settings, change }} item={params.item} />;
      }}
    </CompanyFrame>
  );
}
function Told(props: {
  c: Company;
  all: readonly Filing[];
  shown: readonly Filing[];
  chosen: Filing | undefined;
  item: string;
  tr: (t: string) => string;
  settings: Parameters<typeof formatTime>[1];
  change: (c: { item?: string; chosen?: string }) => void;
}) {
  const { c, all, shown, chosen, tr, settings, change } = props;
  const counts = useMemo(() => {
    const byItem = new Map<string, Filing[]>();
    for (const f of all) for (const i of itemsOf(f)) byItem.set(i, [...(byItem.get(i) ?? []), f]);
    return [...byItem].sort((a, b) => b[1].length - a[1].length);
  }, [all]);
  const years = useMemo(() => {
    const last = yearOf(Math.floor((all[0]?.[1] ?? 0) / DAY));
    const first = yearOf(Math.floor((all.at(-1)?.[1] ?? 0) / DAY));
    return Array.from({ length: Math.max(1, last - first + 1) }, (_, i) => first + i);
  }, [all]);
  return (
    <>
      <Line weight={3}>
        <Put
          width={6}
          block={{
            ...table(
              "Événements|Events",
              "Date:date;Heure|Time:t;Formulaire|Form;Ce qui est arrivé|What happened:cut@0",
            ),
            bare: true,
          }}
          data={{
            type: "table",
            rows: shown.map((f): Cell[] => [
              f[1],
              formatTime(f[1], settings, "minute"),
              f[0],
              itemsOf(f)
                .map((i) => tr(ITEMS[i] ?? i))
                .join(" ; ") || tr(formName(f[0])),
            ]),
          }}
          pick={{
            is: (r) => chosen !== undefined && r[0] === chosen[1],
            on: (r) => change({ chosen: shown.find((f) => f[1] === r[0])?.[4] ?? "" }),
          }}
        />
        <div className="column" style={{ flexGrow: 4 }}>
          <Section title="Événement choisi|Chosen event">
            <Chosen
              {...{ c, tr }}
              filing={chosen}
              when={(ms) => formatTime(ms, settings, "full")}
            />
          </Section>
          <Put
            block={table(
              "Par nature ; un clic filtre|By kind; click to filter",
              "Événement|Event;Fois|Times:n0;Le dernier|Latest:date",
            )}
            data={{
              type: "table",
              rows: counts.map(([i, list]): Cell[] => [
                `${i} ${tr(ITEMS[i] ?? "")}`,
                list.length,
                list[0]![1],
              ]),
            }}
            pick={{
              is: (r) => String(r[0]).startsWith(`${props.item} `),
              on: (r) => {
                const item = String(r[0]).split(" ")[0]!;
                change({ item: item === props.item || !(item in ITEMS) ? "all" : item });
              },
            }}
          />
        </div>
      </Line>
      <Line weight={1}>
        <Put
          block={plot(
            "Événements signalés chaque année|Events reported each year",
            "Rapports|Reports",
            {
              style: "bars",
              digits: 0,
            },
          )}
          data={{
            type: "plot",
            x: years.map(String),
            values: [
              years.map((y) => shown.filter((f) => yearOf(Math.floor(f[1] / DAY)) === y).length),
            ],
          }}
        />
      </Line>
    </>
  );
}

/** Divisions, dividendes, fusions, cotations et émissions, de la plus récente à la plus ancienne. */
function Deals(props: {
  c: Company;
  kind: string;
  /** Opération choisie : son dépôt, ou son instant et sa nature. */
  at: string;
  tr: (t: string) => string;
  settings: Parameters<typeof formatTime>[1];
  change: (c: { kind?: string; chosen?: string }) => void;
}) {
  const { c, tr, settings, change } = props;
  const all = useMemo(() => dealsOf(c), [c]);
  const shown = all.filter((d) => props.kind === "all" || d.kind === props.kind);
  const keyOf = (d: Deal) => `${d.ms} ${d.kind}`;
  const chosen = shown.find((d) => keyOf(d) === props.at) ?? shown[0];
  const counts = (Object.keys(DEALS) as DealKind[]).map((kind): Cell[] => {
    const own = all.filter((d) => d.kind === kind);
    return [tr(DEALS[kind]), own.length, own[0]?.ms ?? null];
  });
  return (
    <Line weight={1}>
      <Put
        width={6}
        block={{
          ...table(
            "Opérations|Corporate actions",
            "Date:date;Opération|Action;Détail|Detail:cut@0;Par action|Per share:n3",
          ),
          bare: true,
        }}
        data={{
          type: "table",
          rows: shown.map((d): Cell[] => [d.ms, tr(DEALS[d.kind]), tr(d.detail), d.value]),
        }}
        pick={{
          is: (r) => chosen !== undefined && r[0] === chosen.ms && r[1] === tr(DEALS[chosen.kind]),
          on: (r) => {
            const found = shown.find((d) => d.ms === r[0] && tr(DEALS[d.kind]) === r[1]);
            if (found) change({ chosen: keyOf(found) });
          },
        }}
      />
      <div className="column" style={{ flexGrow: 4 }}>
        <Section title="Opération choisie|Chosen action">
          {chosen?.filing ? (
            <Chosen
              {...{ c, tr }}
              filing={chosen.filing}
              when={(ms) => formatTime(ms, settings, "full")}
            />
          ) : (
            chosen && (
              <div className="prose">
                <p>
                  <strong>{tr(DEALS[chosen.kind])}</strong>
                </p>
                <p>{tr(chosen.detail)}</p>
              </div>
            )
          )}
        </Section>
        <Put
          block={table(
            "Par nature ; un clic filtre|By kind; click to filter",
            "Opération|Action;Fois|Times:n0;La dernière|Latest:date",
          )}
          data={{ type: "table", rows: counts }}
          pick={{
            is: (r) => props.kind in DEALS && r[0] === tr(DEALS[props.kind as DealKind]),
            on: (r) => {
              const kind = (Object.keys(DEALS) as DealKind[]).find((k) => tr(DEALS[k]) === r[0])!;
              change({ kind: kind === props.kind ? "all" : kind });
            },
          }}
        />
      </div>
    </Line>
  );
}

export const modules: PanelModule[] = [
  { ...{ code: "DOCS", aliases: ["FILINGS"], Panel: Docs }, flush: true, company: true },
  { ...{ code: "EVENTS", aliases: ["8K"], Panel: Events }, flush: true, company: true },
];
