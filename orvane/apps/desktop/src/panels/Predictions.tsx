import { useMemo } from "react";
import { Frame, useDesk } from "../macro/Frame";
import { History } from "../macro/History";
import { DAY_MS, today } from "../macro/math";
import { TOPICS, useSource, type Choice, type Question } from "../macro/source";
import { Pick } from "../market/MarketPanel";
import type { PanelModule, PanelProps } from "../modules";
import { table, type Cell, type Text } from "../screens/model";
import { Line, Put, Section } from "../screens/Screen";

const NORMAL = { tab: 0, order: "today", chosen: "" };
const TABS = [
  "Taux|Rates",
  "Économie|Economy",
  "Finance",
  "Crypto",
  "Géopolitique|Geopolitics",
  "Politique|Politics",
];
const ORDERS = {
  today: "Échangé en 24 h|Traded in 24 h",
  total: "Échangé au total|Traded in total",
  moved: "Variation sur une semaine|One-week change",
  close: "Clôture la plus proche|Closing soonest",
} as const satisfies Record<string, Text>;
type Order = keyof typeof ORDERS;
/** En dessous, un pari isolé suffit à faire bouger le prix. */
const THIN = 10_000;

const less = (v: number | null) => (v === null ? null : v && -v);
const rest = (v: number | null) => (v === null ? null : 1 - v);
/** Une question fermée n'a qu'une réponse, « oui » : « non » en est l'exact complément. */
function sides(q: Question): Choice[] {
  const [yes, other] = q.answers;
  if (yes?.label !== "Yes" || other) return q.answers;
  const { day, week, month } = yes;
  const no = { price: 1 - yes.price, bid: rest(yes.ask), ask: rest(yes.bid) };
  return [
    yes,
    { label: "No", ...no, day: less(day), week: less(week), month: less(month), volume: 0 },
  ];
}
const leading = (q: Question): Choice | undefined =>
  sides(q).reduce<Choice | undefined>(
    (best, a) => (best && best.price >= a.price ? best : a),
    undefined,
  );
/** Issue connue, en attente du règlement : il n'y a plus rien à prévoir. */
const settled = (q: Question) => closes(q) < today() * DAY_MS && (leading(q)?.price ?? 0) >= 0.99;
const biggest = (q: Question) =>
  Math.max(0, ...q.answers.filter((a) => a.volume >= THIN).map((a) => Math.abs(a.week ?? 0)));
const closes = (q: Question) => (q.ends ? Date.parse(q.ends) : Infinity);
const SORTS: Record<Order, (a: Question, b: Question) => number> = {
  today: (a, b) => b.volumeDay - a.volumeDay,
  total: (a, b) => b.volume - a.volume,
  moved: (a, b) => biggest(b) - biggest(a),
  close: (a, b) => closes(a) - closes(b),
};
/** Prix d'une réponse il y a un mois, une semaine, un jour et maintenant : la source n'en dit pas plus. */
function trace(a: Choice) {
  const now = today();
  const points = [
    [now - 30, a.month],
    [now - 7, a.week],
    [now - 1, a.day],
    [now, 0],
  ] as const;
  const known = points.filter((p): p is readonly [number, number] => p[1] !== null);
  return {
    key: a.label,
    days: known.map(([day]) => day),
    values: known.map(([, by]) => Math.min(100, Math.max(0, (a.price - by) * 100))),
  };
}

function Predictions(props: PanelProps) {
  const desk = useDesk(props, NORMAL, {
    tab: TOPICS.map((_, i) => i),
    order: Object.keys(ORDERS),
  });
  const { params, change: save, tr, number, language } = desk;
  const source = useSource({ kind: "questions", topic: TOPICS[params.tab]! });
  const order = params.order as Order;
  const list = useMemo(
    () => (source.contents.questions ?? []).filter((q) => !settled(q)).sort(SORTS[order]),
    [order, source],
  );
  const chosen = list.find((q) => q.id === params.chosen) ?? list[0];
  const label = (text: string) =>
    language === "fr" ? ({ Yes: "Oui", No: "Non", Other: "Autre" }[text] ?? text) : text;
  const answers = useMemo(
    () => (chosen ? sides(chosen) : []).sort((a, b) => b.price - a.price),
    [chosen],
  );
  const movers = useMemo(
    () =>
      list
        .flatMap((q) => q.answers.map((a) => ({ q, a })))
        .filter(({ a }) => a.week !== null && a.volume >= THIN)
        .sort((x, y) => Math.abs(y.a.week!) - Math.abs(x.a.week!))
        .slice(0, 40),
    [list],
  );
  const points = (v: number | null) => (v === null ? null : v * 100);
  const now = today();
  return (
    <Frame
      desk={{ ...desk, change: (c) => save({ ...c, chosen: "" }) }}
      tabs={TABS}
      controls={
        <Pick
          label={tr("Ordre|Order")}
          value={order}
          options={(Object.keys(ORDERS) as Order[]).map((o) => [o, tr(ORDERS[o])] as const)}
          onChange={(o) => save({ order: o })}
        />
      }
      sources={[source]}
      note="Un prix de 0,60 $ se lit « 60 chances sur 100 selon les parieurs ». Lecture seule : Orvane n'envoie aucun pari. Les questions restent dans la langue de la source.|A price of $0.60 reads “60 chances in 100 according to bettors”. Read only: Orvane places no bet. Questions stay in the source's language."
    >
      <Line weight={5}>
        <Put
          width={6}
          block={table(
            "Questions les plus suivies|Most followed questions",
            "Question:cut@0;Réponse en tête|Leading answer:cut@10;Probabilité|Probability:part;1 jour, pts|1 day, pts:c1;1 sem., pts|1 week, pts:c1;24 h, $|24 h, $:n0;Clôture|Close:date",
          )}
          data={{
            type: "table",
            rows: list.map((q): Cell[] => {
              const top = leading(q);
              return [
                q.title,
                top ? label(top.label) : null,
                top?.price ?? null,
                points(top?.day ?? null),
                points(top?.week ?? null),
                q.volumeDay,
                q.ends ? Date.parse(q.ends) : null,
              ];
            }),
          }}
          pick={{
            is: (r) => r[0] === chosen?.title,
            on: (r) => save({ chosen: list.find((q) => q.title === r[0])?.id ?? "" }),
          }}
        />
        <div className="column" style={{ flexGrow: 5 }}>
          {chosen && (
            <Section title={chosen.title} fixed>
              <div className="prose">
                <p>
                  {[
                    `${tr("échangé|traded")} ${number(chosen.volume, 0)} $`,
                    `${tr("dont 24 h|of which 24 h")} ${number(chosen.volumeDay, 0)} $`,
                    `${tr("offres en attente|resting offers")} ${number(chosen.liquidity, 0)} $`,
                    chosen.ends &&
                      `${tr("clôture|closes")} ${desk.date(Math.floor(Date.parse(chosen.ends) / DAY_MS))}`,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
            </Section>
          )}
          <Put
            width={3}
            block={table(
              "Réponses|Answers",
              "Réponse|Answer:cut@11;Probabilité|Probability:part;Achat, ¢|Bid, ¢:n1;Vente, ¢|Ask, ¢:n1;1 jour, pts|1 day, pts:c1;1 sem., pts|1 week, pts:c1;1 mois, pts|1 month, pts:c1;Échangé, $|Traded, $:n0",
            )}
            data={{
              type: "table",
              rows: answers.map((a): Cell[] => [
                label(a.label),
                a.price,
                points(a.bid),
                points(a.ask),
                points(a.day),
                points(a.week),
                points(a.month),
                a.volume || null,
              ]),
            }}
          />
          <Section
            width={2}
            title="Un mois de prix en quatre relevés, %|One month of prices in four readings, %"
          >
            <History
              title="Prix des réponses en tête|Price of the leading answers"
              curves={answers.slice(0, 4).map((a) => ({ name: label(a.label), series: trace(a) }))}
              from={now - 30}
              to={now}
              digits={1}
              unit="%"
            />
          </Section>
        </div>
      </Line>
      <Line weight={2}>
        <Put
          block={table(
            "Réponses qui ont le plus bougé en une semaine|Answers that moved most in a week",
            "Question:cut@0;Réponse|Answer:cut@20;1 sem., pts|1 week, pts:c1;1 jour, pts|1 day, pts:c1;Probabilité|Probability:part;Échangé, $|Traded, $:n0",
          )}
          data={{
            type: "table",
            rows: movers.map(({ q, a }): Cell[] => [
              q.title,
              label(a.label),
              points(a.week),
              points(a.day),
              a.price,
              a.volume,
            ]),
          }}
          pick={{
            is: (r) => r[0] === chosen?.title,
            on: (r) => save({ chosen: list.find((q) => q.title === r[0])?.id ?? "" }),
          }}
        />
      </Line>
    </Frame>
  );
}
export const modules: PanelModule[] = [
  { code: "PREVISIONS", aliases: ["PREDICT", "POLYMARKET"], Panel: Predictions, flush: true },
];
