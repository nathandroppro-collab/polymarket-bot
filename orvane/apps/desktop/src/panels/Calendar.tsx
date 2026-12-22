import { useMemo, useState } from "react";
import { areaName, policyArea } from "../macro/areas";
import {
  events,
  isDaily,
  isFedDecision,
  KINDS,
  written,
  type Event,
  type Kind,
} from "../macro/calendar";
import { Frame, useDesk, type Desk } from "../macro/Frame";
import { DAY_MS, today } from "../macro/math";
import { previous } from "../macro/previous";
import { useSource, type News } from "../macro/source";
import { talk } from "../macro/talks";
import { formatTime } from "../format";
import type { Settings } from "../settings";
import { Pick } from "../market/MarketPanel";
import type { PanelModule, PanelProps } from "../modules";
import { facts, table, type Cell, type Text } from "../screens/model";
import { Line, Put, Section } from "../screens/Screen";
import { useNow } from "../useNow";

/* ---------- Calendrier ---------- */

const NORMAL = { tab: 0, kind: "all", area: "all", weight: 1, daily: false, chosen: "", month: 0 };
const TABS = ["À venir|Upcoming", "Mois|Month"];
const NOTE =
  "Fed : agenda officiel. Ailleurs : jour où se ferme la question sur Polymarket, et issue jugée la plus probable par les parieurs. Dates du BLS et consensus d'économistes : non connectés.|Fed: official calendar. Elsewhere: day the question closes on Polymarket, and the outcome bettors find most likely. BLS dates and economists' consensus: not connected.";
type CalendarDesk = Desk<typeof NORMAL>;
const DOTS = ["", "●", "●●", "●●●"];

/** « 2 j 4 h », « 3 h 12 min », « 8 min ». */
function until(ms: number, tr: (t: Text) => string): string {
  const minutes = Math.max(0, Math.round(ms / 60_000));
  const [days, hours] = [Math.floor(minutes / 1440), Math.floor((minutes % 1440) / 60)];
  if (days) return `${days} ${tr("j|d")} ${hours} h`;
  return hours ? `${hours} h ${minutes % 60} min` : `${minutes} min`;
}

function useEvents() {
  const agenda = useSource({ kind: "agenda" });
  const auctions = useSource({ kind: "auctions" });
  const rates = useSource({ kind: "questions", topic: "rates" });
  const economy = useSource({ kind: "questions", topic: "economy" });
  const all = useMemo(
    () =>
      events({
        agenda: agenda.contents.agenda,
        auctions: auctions.contents.auctions,
        questions: [...(rates.contents.questions ?? []), ...(economy.contents.questions ?? [])],
      }),
    [agenda, auctions, economy, rates],
  );
  return { all, sources: [agenda, rates, auctions] };
}
/** Dernier chiffre connu de ce que mesure un rendez-vous. */
function usePrevious() {
  const prices = useSource({ kind: "prices" });
  const policy = useSource({ kind: "policy" });
  const labor = useSource({ kind: "labor" });
  return useMemo(
    () => (e: Event) => previous(e, { prices, policy, labor }),
    [labor, policy, prices],
  );
}
/** Jour d'un rendez-vous : celui de l'utilisateur si l'heure est connue, sinon celui de la source. */
const dayOf = (e: Event, settings: Settings) =>
  formatTime(e.ms, e.timed ? settings : { ...settings, timeZone: "UTC" }, "date");

function Calendar(props: PanelProps) {
  const desk = useDesk(props, NORMAL, {
    tab: [0, 1],
    kind: ["all", ...Object.keys(KINDS)],
    weight: [1, 2, 3],
  });
  const { params, change: save, tr, language, settings, number } = desk;
  const { all, sources } = useEvents();
  const known = usePrevious();
  const before = (e: Event) => {
    const p = known(e);
    return p && `${number(p.value, p.digits)} %`;
  };
  const now = useNow(30_000);
  const midnight = Math.floor(now / DAY_MS) * DAY_MS;
  const ahead = useMemo(
    () => all.filter((e) => (e.timed ? e.ms : e.ms + DAY_MS / 2) >= midnight),
    [all, midnight],
  );
  // Le pays venu du globe reste dans la liste, même sans rendez-vous.
  const wanted = params.area === "all" ? [] : [params.area];
  const areas = [...new Set([...ahead.map((e) => e.area), ...wanted])].sort((a, b) =>
    areaName(a, language).localeCompare(areaName(b, language), language),
  );
  const keep = (e: Event) =>
    (params.kind === "all" || e.kind === params.kind) &&
    // Un pays de la zone euro partage ses décisions de taux.
    (params.area === "all" || e.area === params.area || e.area === policyArea(params.area)) &&
    e.weight >= params.weight &&
    (params.daily || !isDaily(e));
  const shown = ahead.filter(keep).slice(0, 400);
  const coming = (e: Event) => (e.timed ? e.ms : e.ms + DAY_MS / 2) > now;
  const chosen = all.find((e) => e.id === params.chosen) ?? shown.find(coming) ?? shown[0];
  const next = ahead.find((e) => e.weight === 3 && coming(e));
  const fed = ahead.find((e) => isFedDecision(e) && coming(e));
  const day = (e: Event) => dayOf(e, settings);
  const controls = (
    <>
      <Pick
        label={tr("Type|Kind")}
        value={params.kind}
        options={[
          ["all", tr("Tous les rendez-vous|All events")] as const,
          ...(Object.keys(KINDS) as Kind[]).map((k) => [k, tr(KINDS[k])] as const),
        ]}
        onChange={(kind) => save({ kind })}
      />
      <Pick
        label={tr("Zone|Area")}
        value={params.area}
        options={[
          ["all", tr("Toutes les zones|All areas")] as const,
          ...areas.map((a) => [a, areaName(a, language)] as const),
        ]}
        onChange={(area) => save({ area })}
      />
      <Pick
        label={tr("Importance")}
        value={params.weight}
        options={[1, 2, 3].map(
          (w) => [w, `${DOTS[w]!}${w < 3 ? tr(" et plus| and up") : ""}`] as const,
        )}
        onChange={(weight) => save({ weight })}
      />
      <button
        className="toggle"
        aria-pressed={params.daily}
        onClick={() => save({ daily: !params.daily })}
      >
        {tr("Quotidiennes|Daily")}
      </button>
    </>
  );
  const frame = { desk, tabs: TABS, controls, sources, note: NOTE };
  if (params.tab === 1)
    return (
      <Frame {...frame}>
        <Line weight={4}>
          <Month desk={desk} all={all.filter(keep)} now={now} chosen={chosen} />
        </Line>
        <Line>
          <Details desk={desk} event={chosen} before={before} now={now} />
        </Line>
      </Frame>
    );
  return (
    <Frame {...frame}>
      <Line fixed>
        <Put
          block={facts(
            "Prochains rendez-vous|Next events",
            "Prochain rendez-vous important|Next major event;Dans|In;Zone|Area;Prochaine décision de la Fed|Next Fed decision;Dans |In ;Issue la plus probable|Most likely outcome;Probabilité|Probability:part",
          )}
          data={{
            type: "facts",
            values: [
              next ? tr(next.title) : null,
              next ? (next.timed ? until(next.ms - now, tr) : day(next)) : null,
              next ? areaName(next.area, language) : null,
              fed ? day(fed) : null,
              fed ? until(fed.ms - now, tr) : null,
              fed?.expected ? tr(fed.expected.text) : null,
              fed?.expected?.chance ?? null,
            ],
          }}
        />
      </Line>
      <Line weight={3}>
        <Put
          width={8}
          block={table(
            "Rendez-vous|Events",
            "Jour|Day;Heure|Time;Zone|Area;Rendez-vous|Event:cut@0;Importance;Précédent|Previous;Attendu|Expected;Probabilité|Probability:part",
          )}
          data={{
            type: "table",
            rows: shown.map((e): Cell[] => [
              day(e),
              e.timed ? formatTime(e.ms, settings, "minute") : "–",
              areaName(e.area, language),
              tr(e.title),
              DOTS[e.weight]!,
              before(e),
              e.expected ? written(tr(e.expected.text), language) : null,
              e.expected?.chance ?? null,
            ]),
          }}
          pick={{
            is: (r) =>
              chosen !== undefined &&
              r[0] === day(chosen) &&
              r[2] === areaName(chosen.area, language) &&
              r[3] === tr(chosen.title),
            on: (r) => {
              const found = shown.find(
                (e) =>
                  day(e) === r[0] && areaName(e.area, language) === r[2] && tr(e.title) === r[3],
              );
              if (found) save({ chosen: found.id });
            },
          }}
        />
        <div className="column" style={{ flexGrow: 3 }}>
          <Details desk={desk} event={chosen} before={before} now={now} />
        </div>
      </Line>
    </Frame>
  );
}

/** Rendez-vous choisi : texte de la source, puis répartition des paris s'il y en a. */
function Details(props: {
  desk: CalendarDesk;
  event: Event | undefined;
  before: (e: Event) => string | null;
  now: number;
}) {
  const { desk, event, now } = props;
  const { tr, language, settings, number } = desk;
  if (!event) return <Section title="Rendez-vous choisi|Chosen event">{null}</Section>;
  const known = props.before(event);
  return (
    <>
      <Section title={event.title} fixed={event.chances !== undefined}>
        <div className="prose">
          <p>
            {areaName(event.area, language)} · {tr(KINDS[event.kind])} · {dayOf(event, settings)}
            {event.timed && ` · ${formatTime(event.ms, settings, "minute")}`}
            {event.ms > now && ` · ${tr("dans|in")} ${until(event.ms - now, tr)}`}
          </p>
          {event.detail && <p lang="en">{event.detail}</p>}
          {known && (
            <p>
              {tr("Dernier chiffre connu :|Latest known figure:")} {known}
            </p>
          )}
          {event.volume !== undefined && (
            <p>
              {tr("Échangé sur cette question :|Traded on this question:")}{" "}
              {number(event.volume, 0)} $
            </p>
          )}
        </div>
      </Section>
      {event.chances && (
        <Put
          block={table(
            "Ce que les parieurs attendent|What bettors expect",
            "Issue|Outcome;Probabilité|Probability:part",
          )}
          data={{
            type: "table",
            rows: event.chances.map((c): Cell[] => [written(tr(c.label), language), c.chance]),
          }}
        />
      )}
    </>
  );
}

const WEEKDAYS = [
  "lun.|Mon",
  "mar.|Tue",
  "mer.|Wed",
  "jeu.|Thu",
  "ven.|Fri",
  "sam.|Sat",
  "dim.|Sun",
];
/** Un mois en grille, du lundi au dimanche ; les plus importants d'abord. */
function Month(props: {
  desk: CalendarDesk;
  all: Event[];
  now: number;
  chosen: Event | undefined;
}) {
  const { desk, all, now, chosen } = props;
  const { params, change: save, tr, settings } = desk;
  const base = new Date(now);
  const first = Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + params.month, 1) / DAY_MS;
  const following =
    Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + params.month + 1, 1) / DAY_MS;
  // Le 1er janvier 1970 était un jeudi.
  const start = first - ((((first + 3) % 7) + 7) % 7);
  const weeks = Math.ceil((following - start) / 7);
  const byDay = new Map<string, Event[]>();
  for (const e of all) {
    const day = dayOf(e, settings);
    byDay.set(day, [...(byDay.get(day) ?? []), e]);
  }
  const title = new Intl.DateTimeFormat(settings.language, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(first * DAY_MS);
  return (
    <section>
      <h3 className="months">
        <button
          aria-label={tr("Mois précédent|Previous month")}
          onClick={() => save({ month: params.month - 1 })}
        >
          ‹
        </button>
        {title}
        <button
          aria-label={tr("Mois suivant|Next month")}
          onClick={() => save({ month: params.month + 1 })}
        >
          ›
        </button>
        {params.month !== 0 && (
          <button onClick={() => save({ month: 0 })}>{tr("Aujourd'hui|Today")}</button>
        )}
      </h3>
      <div className="month" style={{ gridTemplateRows: `auto repeat(${weeks}, minmax(0, 1fr))` }}>
        {WEEKDAYS.map((d) => (
          <b key={d}>{tr(d)}</b>
        ))}
        {Array.from({ length: weeks * 7 }, (_, i) => {
          const day = start + i;
          const text = formatTime(
            day * DAY_MS + DAY_MS / 2,
            { ...settings, timeZone: "UTC" },
            "date",
          );
          const inside = day >= first && day < following;
          const list = [...(byDay.get(text) ?? [])].sort(
            (a, b) => b.weight - a.weight || a.ms - b.ms,
          );
          return (
            <div key={day} data-out={!inside} data-today={day === today()}>
              <span>{new Date(day * DAY_MS).getUTCDate()}</span>
              {list.map((e) => (
                <button
                  key={e.id}
                  data-weight={e.weight}
                  aria-pressed={e.id === chosen?.id}
                  title={tr(e.title)}
                  onClick={() => save({ chosen: e.id })}
                >
                  {e.timed && <time>{formatTime(e.ms, settings, "minute")}</time>}
                  {e.area !== "US" && `${e.area} `}
                  {tr(e.title)}
                </button>
              ))}
            </div>
          );
        })}
      </div>
    </section>
  );
}

/* ---------- Banquiers centraux ---------- */

const TALKS = { kind: "all", person: "all", chosen: "" };
const NEWS: Record<News["kind"], Text> = {
  speech: "Discours|Speech",
  testimony: "Audition|Testimony",
  release: "Communiqué|Press release",
};
function Talks(props: PanelProps) {
  const desk = useDesk(props, TALKS, { kind: ["all", ...Object.keys(NEWS)] });
  const { params, change: save, tr, settings } = desk;
  const news = useSource({ kind: "news" });
  const agenda = useSource({ kind: "agenda" });
  const [copied, setCopied] = useState("");
  const now = useNow(60_000);
  const list = useMemo(
    () =>
      (news.contents.news ?? [])
        .map(talk)
        .filter((n) => n !== null)
        .sort((a, b) => b.ms - a.ms),
    [news],
  );
  const people = [...new Set(list.map((n) => n.person).filter(Boolean))].sort();
  const shown = list.filter(
    (n) =>
      (params.kind === "all" || n.kind === params.kind) &&
      (params.person === "all" || n.person === params.person),
  );
  const chosen = shown.find((n) => n.link === params.chosen) ?? shown[0];
  const coming = useMemo(
    () =>
      events({ agenda: agenda.contents.agenda, questions: [] }).filter((e) => e.kind === "speech"),
    [agenda],
  ).filter((e) => e.ms >= now);
  const counts = people
    .map((p) => {
      const own = list.filter((n) => n.person === p);
      return { p, count: own.length, ms: own[0]!.ms };
    })
    .sort((a, b) => b.count - a.count);
  return (
    <Frame
      desk={{ ...desk, params: {}, change: () => undefined }}
      controls={
        <>
          <Pick
            label={tr("Type|Kind")}
            value={params.kind}
            options={[
              ["all", tr("Tous les textes|All texts")] as const,
              ...(Object.keys(NEWS) as News["kind"][]).map((k) => [k, tr(NEWS[k])] as const),
            ]}
            onChange={(kind) => save({ kind })}
          />
          <Pick
            label={tr("Intervenant|Speaker")}
            value={params.person}
            options={[
              ["all", tr("Tous les intervenants|All speakers")] as const,
              ...people.map((p) => [p, p] as const),
            ]}
            onChange={(person) => save({ person })}
          />
        </>
      }
      sources={[news, agenda]}
      note="Fed seulement : la BCE et les autres banques centrales ne sont pas encore connectées. Les titres restent dans la langue de la source.|Fed only: the ECB and other central banks are not connected yet. Titles stay in the source's language."
    >
      <Line weight={3}>
        <Put
          width={6}
          block={table(
            "Derniers textes|Latest texts",
            "Date:date;Type|Kind;Intervenant|Speaker;Titre|Title:cut@0",
          )}
          data={{
            type: "table",
            rows: shown.map((n): Cell[] => [n.ms, tr(NEWS[n.kind]), n.person, n.title]),
          }}
          pick={{
            is: (r) => chosen !== undefined && r[0] === chosen.ms && r[3] === chosen.title,
            on: (r) =>
              save({ chosen: shown.find((n) => n.ms === r[0] && n.title === r[3])?.link ?? "" }),
          }}
        />
        <div className="column" style={{ flexGrow: 4 }}>
          <Section title="Texte choisi|Chosen text">
            {chosen && (
              <div className="prose">
                <p>
                  <strong lang="en">{chosen.title}</strong>
                </p>
                <p>
                  {[tr(NEWS[chosen.kind]), chosen.person, formatTime(chosen.ms, settings, "full")]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                {chosen.detail && <p lang="en">{chosen.detail}</p>}
                <p className="address">{chosen.link}</p>
                <button
                  onClick={() => {
                    const { link } = chosen;
                    void navigator.clipboard.writeText(link).then(
                      () => setCopied(link),
                      () => setCopied(""),
                    );
                  }}
                >
                  {copied === chosen.link
                    ? tr("Lien copié|Link copied")
                    : tr("Copier le lien|Copy link")}
                </button>
              </div>
            )}
          </Section>
          <Put
            block={table(
              "Interventions par personne|Appearances by speaker",
              "Intervenant|Speaker;Textes|Texts:n0;Dernier|Latest:date",
            )}
            data={{
              type: "table",
              rows: counts.map((c): Cell[] => [c.p, c.count, c.ms]),
            }}
            pick={{
              is: (r) => r[0] === params.person,
              on: (r) => save({ person: r[0] === params.person ? "all" : String(r[0]) }),
            }}
          />
        </div>
      </Line>
      <Line>
        {coming.length ? (
          <Put
            block={table(
              "Interventions annoncées|Announced appearances",
              "Date:date;Heure|Time;Rendez-vous|Event;Sujet et lieu|Topic and place",
            )}
            data={{
              type: "table",
              rows: coming.map((e): Cell[] => [
                e.ms,
                e.timed ? formatTime(e.ms, settings, "minute") : null,
                tr(e.title),
                e.detail,
              ]),
            }}
          />
        ) : (
          <Section title="Interventions annoncées|Announced appearances">
            <p className="dim hollow">
              {tr(
                "L'agenda de la Fed n'annonce aucune intervention pour le moment.|The Fed calendar announces no appearance for now.",
              )}
            </p>
          </Section>
        )}
      </Line>
    </Frame>
  );
}

export const modules: PanelModule[] = [
  {
    code: "CAL",
    aliases: ["ECO", "CALENDRIER"],
    Panel: Calendar,
    flush: true,
    country: (area) => ({ tab: 0, area }),
  },
  { code: "DISCOURS", aliases: ["SPEECHES"], Panel: Talks, flush: true },
];
