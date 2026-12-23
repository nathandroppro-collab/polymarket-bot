import { showPair } from "../dock";
import { useDesk } from "../macro/Frame";
import { RangePick, start } from "../macro/controls";
import { History } from "../macro/History";
import { months } from "../macro/season";
import { LINKS } from "../market/instruments";
import { Pick } from "../market/MarketPanel";
import type { PanelModule, PanelProps } from "../modules";
import { CLASSES, classesOf, inClass, type ClassId } from "../pairs/assets";
import {
  activity,
  capOf,
  moveOf,
  PERIOD_NAMES,
  PERIODS,
  priceCell,
  seriesOf,
  sparkCell,
} from "../pairs/cells";
import { Open, Star } from "../pairs/Details";
import { ClassPick, LinkPick, PairFrame, VenuePick } from "../pairs/Frame";
import { slashed } from "../pairs/registry";
import {
  FIELD_IDS,
  FIELDS,
  match,
  MOST_RULES,
  parseRules,
  PRESETS,
  writeRules,
  type FieldId,
  type Rule,
} from "../pairs/scan";
import { SECTORS } from "../pairs/sectors";
import { average, correlation, drawdown, paired, place, regress, rsi } from "../pairs/stats";
import { SymbolPick } from "../pairs/SymbolPick";
import { useBook } from "../pairs/useBook";
import { useUniverse } from "../pairs/universe";
import { VENUE_KINDS, venueOf, VENUES, type Venue } from "../pairs/venue";
import { facts, matrix, table, type Cell, type Text } from "../screens/model";
import { Line, Put, Section } from "../screens/Screen";

const SHOWN = 120;
/** Le bitcoin de chaque plateforme, pour les corrélations. */
const BITCOIN = ["BTCUSDT", "BTC-USDT-SWAP", "hl:BTC"];
const SCAN = {
  tab: 0,
  venue: "binance",
  kind: "all",
  rules: PRESETS[0]![1],
  link: 1,
  chosen: "",
};

function Rules(props: {
  rules: Rule[];
  onChange: (rules: Rule[]) => void;
  tr: (t: Text) => string;
}) {
  const { rules, onChange, tr } = props;
  const edit = (i: number, change: Partial<Rule>) =>
    onChange(rules.map((r, k) => (k === i ? { ...r, ...change } : r)));
  return (
    <div className="rules">
      {rules.map((r, i) => {
        const field = FIELDS[r.field];
        return (
          <span key={i} className="rule">
            <Pick
              label={`${tr("Mesure|Measure")} ${i + 1}`}
              value={r.field}
              options={FIELD_IDS.map((f) => [f, tr(FIELDS[f].name)] as const)}
              onChange={(f: FieldId) => edit(i, { field: f, value: FIELDS[f].usual })}
            />
            <button
              aria-label={`${tr("Sens de la règle|Rule direction")} ${i + 1}`}
              onClick={() => edit(i, { above: !r.above })}
            >
              {r.above ? ">" : "<"}
            </button>
            <input
              type="number"
              step="any"
              value={r.value}
              aria-label={`${tr("Seuil|Threshold")} ${i + 1}`}
              onChange={(e) => {
                const value = Number(e.target.value);
                if (Number.isFinite(value)) edit(i, { value });
              }}
            />
            <span className="dim">{field.unit}</span>
            <button
              aria-label={`${tr("Retirer la règle|Remove rule")} ${i + 1}`}
              onClick={() => onChange(rules.filter((_, k) => k !== i))}
            >
              ×
            </button>
          </span>
        );
      })}
      {rules.length < MOST_RULES && (
        <button
          className="toggle"
          onClick={() => {
            const free = FIELD_IDS.find((f) => !rules.some((r) => r.field === f))!;
            onChange([...rules, { field: free, above: true, value: FIELDS[free].usual }]);
          }}
        >
          {tr("+ Ajouter une règle|+ Add a rule")}
        </button>
      )}
    </div>
  );
}

function Scan(props: PanelProps) {
  const desk = useDesk(props, SCAN, {
    tab: [0],
    venue: VENUES,
    kind: Object.keys(CLASSES),
    link: LINKS,
  });
  const { params, change: set, tr } = desk;
  const universe = useUniverse([params.venue as Venue]);
  const rules = parseRules(params.rules);
  const bitcoin = BITCOIN.map((s) => universe.bases.get(s)).find(Boolean);
  const pool = universe.rows.filter((r) => inClass(r.asset, params.kind as ClassId));
  const found = pool
    .flatMap((row) => {
      const values = match(row, rules, bitcoin);
      return values ? [{ row, values }] : [];
    })
    .sort((a, b) => b.row.quote.volume - a.row.quote.volume);
  const preset = PRESETS.findIndex(([, text]) => text === params.rules);
  return (
    <PairFrame
      desk={desk}
      universe={universe}
      shows={["tracks", "coins"]}
      note="Une paire doit respecter toutes les règles. Mesures quotidiennes, le cours en direct tenant lieu de clôture du jour. Un filtre n'est pas un conseil : aucun de ces modèles n'a été testé.|A pair must meet every rule. Daily measures, with the live price as today's close. A filter is not advice: none of these presets was tested."
      controls={
        <>
          <VenuePick value={params.venue} onChange={(venue) => set({ venue, kind: "all" })} />
          <ClassPick
            options={classesOf(universe.assets)}
            value={params.kind as ClassId}
            onChange={(kind) => set({ kind })}
          />
          <Pick
            label={tr("Modèle de règles|Rule preset")}
            value={preset}
            options={[
              ...(preset < 0 ? [[-1, tr("Mes règles|My rules")] as const] : []),
              ...PRESETS.map(([name], i) => [i, tr(name)] as const),
            ]}
            onChange={(i) => set({ rules: PRESETS[i]![1] })}
          />
          <LinkPick value={params.link} onChange={(link) => set({ link })} />
        </>
      }
    >
      <Line fixed>
        <Section fixed title="Règles|Rules">
          <Rules rules={rules} onChange={(r) => set({ rules: writeRules(r) })} tr={tr} />
        </Section>
      </Line>
      <Line>
        <Put
          block={table(
            `${found.length} ${tr("paires sur|pairs out of")} ${pool.length}${found.length > SHOWN ? `, ${tr(`les ${SHOWN} plus échangées|the ${SHOWN} most traded`)}` : ""}`,
            [
              "Paire|Pair;Nom|Name:cut@12;Secteur|Sector:cut@12;Cours|Price:price",
              ...rules.map((r) => {
                const [fr, en] = FIELDS[r.field].name.split("|");
                const unit = FIELDS[r.field].unit;
                const more = unit ? `, ${unit}` : "";
                return `${fr}${more}|${en ?? fr}${more}:n${["%", "×", "M$"].includes(unit) ? 1 : r.field === "bitcoin" ? 2 : 0}`;
              }),
              ...(rules.some((r) => r.field === "day") ? [] : ["24 h:p2"]),
              ...(rules.some((r) => r.field === "month") ? [] : ["30 j|30d:p1"]),
              ...(rules.some((r) => r.field === "volume") ? [] : ["Échangé|Traded:amount"]),
              "30 jours|30 days:spark",
            ].join(";"),
          )}
          data={{
            type: "table",
            rows: found
              .slice(0, SHOWN)
              .map(({ row, values }): Cell[] => [
                row.asset.code,
                row.asset.name,
                SECTORS[row.asset.sector],
                priceCell(row),
                ...values,
                ...(rules.some((r) => r.field === "day") ? [] : [moveOf(row, 1)]),
                ...(rules.some((r) => r.field === "month") ? [] : [moveOf(row, 30)]),
                ...(rules.some((r) => r.field === "volume") ? [] : [row.quote.volume]),
                sparkCell(row),
                row.asset.symbol,
              ]),
          }}
          pick={{
            is: (r) => r.at(-1) === params.chosen,
            on: (r) => {
              const symbol = r.at(-1) as string;
              set({ chosen: symbol });
              showPair(symbol, params.link);
            },
          }}
        />
      </Line>
    </PairFrame>
  );
}

/** Jours d'historique lus au plus : voir `crates/connectors/src/official.rs`. */
const LONGEST: Record<Venue, number> = { binance: 999, okx: 599, hyperliquid: 399 };
const INFO = { tab: 0, symbol: "BTCUSDT", range: 12 };
const MONTHS: Text[] = (
  "janv.|Jan févr.|Feb mars|Mar avr.|Apr mai|May juin|Jun juil.|Jul août|Aug " +
  "sept.|Sep oct.|Oct nov.|Nov déc.|Dec"
).split(" ");

function Info(props: PanelProps) {
  const desk = useDesk(props, INFO, { tab: [0] });
  const { params, change: set, tr, number } = desk;
  const venue = venueOf(params.symbol);
  const universe = useUniverse([venue]);
  const row = universe.rows.find((r) => r.asset.symbol === params.symbol);
  const asset = universe.bySymbol.get(params.symbol);
  const book = useBook(params.symbol);
  const base = row?.base;
  const bitcoin = BITCOIN.map((s) => universe.bases.get(s)).find(Boolean);
  const series = base && seriesOf(base, row.quote.last);
  const last = series?.days.at(-1);
  const link = base && bitcoin && base !== bitcoin ? paired(base, bitcoin, 90) : null;
  const coin = asset?.coin;
  const digits = asset?.digits ?? 2;
  const plain = (v: number | null | undefined) =>
    v === null || v === undefined ? null : number(v, Math.max(0, Math.round(-Math.log10(v))));
  const averages = ([20, 50, 200] as const).map((n) => {
    const mean = base && average(base, row.quote.last, n);
    return mean ? (row.quote.last / mean - 1) * 100 : null;
  });
  const all = series ? months(series) : [];
  const years = [...new Set(all.map((m) => m.year))].sort((a, b) => b - a).slice(0, 5);
  const rank = coin && universe.coins ? universe.coins.list.indexOf(coin) + 1 : 0;
  const name = asset ? tr(asset.name) : "";
  return (
    <PairFrame
      desk={desk}
      universe={universe}
      history={false}
      shows={["tracks", "coins"]}
      controls={
        <>
          <SymbolPick
            label={tr("Paire|Pair")}
            value={params.symbol}
            onChange={(symbol) => set({ symbol })}
          />
          <Open symbol={params.symbol} without="INFO" />
          <Star symbol={params.symbol} />
        </>
      }
    >
      {!asset || !row ? (
        <Line>
          <Section title={slashed(params.symbol)}>
            <p className="prose">
              {tr(
                "Fiche disponible pour les paires contre USDT en cotation.|Profile available for listed USDT pairs.",
              )}
            </p>
          </Section>
        </Line>
      ) : (
        <>
          <Line fixed>
            <Put
              width={3}
              block={facts(
                `${name} · ${slashed(asset.symbol)} · ${tr(SECTORS[asset.sector])} · ${tr(VENUE_KINDS[venue])}`,
                "Cours|Price:t;Achat|Bid:t;Vente|Ask:t;Écart, pb|Spread, bp:n2;Achats à 0,5 %|Bids within 0.5%:amount;Ventes à 0,5 %|Asks within 0.5%:amount;Plus haut 24 h|24h high:t;Plus bas 24 h|24h low:t;Échangé en 24 h|Traded in 24h:amount;Contre l'habitude|Versus usual:n1",
              )}
              data={{
                type: "facts",
                values: [
                  number(row.quote.last, digits),
                  book ? number(book.bid, digits) : null,
                  book ? number(book.ask, digits) : null,
                  book ? (book.ask / book.bid - 1) * 10_000 : null,
                  book?.bids ?? null,
                  book?.asks ?? null,
                  // Hyperliquid ne les donne pas.
                  row.quote.high ? number(row.quote.high, digits) : null,
                  row.quote.low ? number(row.quote.low, digits) : null,
                  row.quote.volume,
                  activity(row),
                ],
              }}
            />
            <Put
              width={2}
              block={facts(
                "Règles de la bourse|Exchange rules",
                `Pas de cotation|Tick size:t;Pas de quantité|Quantity step:t;Ordre minimal|Smallest order:t;${asset.lever ? "Levier permis|Allowed leverage" : "Marge|Margin"}:t;Cotée depuis|Listed since:t`,
              )}
              data={{
                type: "facts",
                values: [
                  plain(asset.pair.tick),
                  plain(asset.pair.step),
                  asset.pair.least === null
                    ? null
                    : `${number(asset.pair.least, 0)} ${asset.quote}`,
                  asset.lever
                    ? `× ${number(asset.lever, 0)}`
                    : tr(asset.pair.margin ? "permise|allowed" : "non|no"),
                  base
                    ? base.closes.length >= LONGEST[venue]
                      ? `${tr("plus de|over")} ${LONGEST[venue]} ${tr("jours|days")}`
                      : desk.date(base.first)
                    : null,
                ],
              }}
            />
          </Line>
          <Line weight={3}>
            <Section width={3} title={tr("Clôtures quotidiennes et cours|Daily closes and price")}>
              <div className="tools">
                <RangePick
                  value={params.range}
                  options={[1, 3, 6, 12, 24, 0]}
                  onChange={(range) => set({ range })}
                />
              </div>
              {series && last !== undefined && (
                <History
                  title={name}
                  curves={[{ name: asset.code, series }]}
                  from={start(params.range, last, series.days[0]!)}
                  to={last}
                  digits={Math.min(digits, 6)}
                />
              )}
            </Section>
            <div className="column" style={{ flexGrow: 2 }}>
              <Put
                block={table("Mesures|Measures", "Mesure|Measure;Valeur|Value:t")}
                data={{
                  type: "table",
                  rows: [
                    ...PERIODS.map((p): Cell[] => {
                      const v = moveOf(row, p);
                      return [PERIOD_NAMES[p], v === null ? "–" : `${desk.signed(v, 1)} %`];
                    }),
                    ...[20, 50, 200].map((n, i): Cell[] => [
                      `Contre la moyenne ${n} j|Versus ${n}-day average`,
                      averages[i] === null ? "–" : `${desk.signed(averages[i], 1)} %`,
                    ]),
                    ["RSI 14", base ? number(rsi(base, row.quote.last), 0) : "–"],
                    [
                      "Volatilité annuelle, 30 j|Annual volatility, 30d",
                      base?.volatility ? `${number(base.volatility, 0)} %` : "–",
                    ],
                    [
                      "Amplitude d'un jour, 14 j|Daily range, 14d",
                      base?.range ? `${number(base.range, 1)} %` : "–",
                    ],
                    [
                      "Place sur un an|One-year range",
                      base ? `${number((place(base, row.quote.last) ?? 0) * 100, 0)} %` : "–",
                    ],
                    [
                      "Pire baisse sur un an|Worst drop over a year",
                      base ? `${number(drawdown(base.closes.slice(-365)), 0)} %` : "–",
                    ],
                    [
                      "Corrélation au bitcoin, 90 j|Correlation with bitcoin, 90d",
                      link ? number(correlation(...link), 2) : "–",
                    ],
                    [
                      "Bêta au bitcoin, 90 j|Beta to bitcoin, 90d",
                      link ? number(regress(link[1], link[0])?.beta, 2) : "–",
                    ],
                  ],
                }}
              />
            </div>
          </Line>
          <Line weight={2}>
            <Put
              width={5}
              block={matrix(
                "Rendement de chaque mois, %|Return of each month, %",
                years.join(";") || " ",
                MONTHS.join(";"),
                { digits: 0, limit: 40 },
              )}
              data={{
                type: "matrix",
                values: years.map((y) =>
                  MONTHS.map(
                    (_, k) => all.find((m) => m.year === y && m.month === k)?.value ?? null,
                  ),
                ),
              }}
            />
            {coin ? (
              <Put
                width={3}
                block={facts(
                  "Cryptomonnaie|Coin",
                  "Capitalisation|Market cap:amount;Rang|Rank:n0;En circulation|Circulating:amount;Quantité maximale|Maximum supply:amount;Déjà émis|Already issued:part;Sommet, $|Peak, $:t;Date du sommet|Peak date:t;Depuis le sommet|Since the peak:p1",
                )}
                data={{
                  type: "facts",
                  values: [
                    capOf(row),
                    rank || null,
                    coin.supply,
                    coin.limit,
                    coin.supply && coin.limit ? coin.supply / coin.limit : null,
                    coin.peak === null ? null : number(coin.peak, coin.peak < 1 ? 5 : 2),
                    coin.peakDay &&
                      desk.date(Math.floor(Date.parse(`${coin.peakDay}T00:00:00Z`) / 86_400_000)),
                    coin.peak && coin.price ? (coin.price / coin.peak - 1) * 100 : null,
                  ],
                }}
              />
            ) : venue !== "binance" ? (
              <Section width={3} title="Contrat perpétuel|Perpetual contract">
                <div className="prose">
                  <p>
                    {tr(
                      "Ce contrat sans échéance suit le cours de ce qu'il cote, jour et nuit. Un paiement régulier entre acheteurs et vendeurs, le financement, l'en rapproche. Ce n'est pas le marché officiel : volumes et carnet sont ceux de la plateforme.|This contract has no expiry and follows the price of what it quotes, day and night. A regular payment between buyers and sellers, the funding, pulls it back. It is not the official market: volumes and book are those of the platform.",
                    )}
                  </p>
                </div>
              </Section>
            ) : (
              asset.share && (
                <Section width={3} title="Jeton d'action|Share token">
                  <div className="prose">
                    <p>
                      {tr(
                        "Ce jeton de Binance suit le cours du titre et se négocie jour et nuit. Il ne donne ni droit de vote ni propriété directe. Bourse fermée, son cours peut s'écarter du titre.|This Binance token follows the share price and trades day and night. It carries no vote and no direct ownership. While the exchange is closed, its price can drift from the share.",
                      )}
                    </p>
                    <p>
                      {tr(
                        "Volumes et carnet sont ceux du jeton, pas ceux de l'action.|Volumes and book are those of the token, not of the share.",
                      )}
                    </p>
                    {base?.splits.map(([day, factor]) => (
                      <p key={day}>
                        {factor > 1
                          ? `${tr("Regroupement 1 pour|Reverse split 1 for")} ${number(factor, factor % 1 ? 1 : 0)}`
                          : `${tr("Division par|Split by")} ${number(1 / factor, (1 / factor) % 1 > 0.01 ? 1 : 0)}`}{" "}
                        {tr("repéré le|detected on")} {desk.date(day)}
                        {tr(
                          " : Orvane a ajusté les cours d'avant.|: Orvane adjusted the earlier prices.",
                        )}
                      </p>
                    ))}
                  </div>
                </Section>
              )
            )}
          </Line>
        </>
      )}
    </PairFrame>
  );
}

export const modules: PanelModule[] = [
  { code: "SCAN", aliases: ["SCREENER", "EQS"], Panel: Scan, flush: true },
  { code: "INFO", aliases: ["DES", "FICHE"], Panel: Info, flush: true },
];
