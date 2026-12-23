import { useMemo, type ReactNode } from "react";
import { NumberField, Result, Signed, useNumber } from "../calc/Fields";
import { option } from "../calc/finance";
import {
  altman,
  breakEven,
  capitalCost,
  expiries,
  forward,
  impliedVolatility,
  isOpen,
  kelly,
  local,
  nextChange,
  pivots,
  projection,
  savings,
  taylor,
  UNITS,
  valueAtRisk,
  VENUES,
} from "../calc/tools";
import { useDocument } from "../calc/useDocument";
import { AccountsFill, type Filled } from "../companies/AccountsFill";
import { recent, recentTax, share } from "../companies/book";
import { formatTime } from "../format";
import type { Company } from "../macro/source";
import { Pick } from "../market/MarketPanel";
import type { ModuleCode, PanelModule } from "../modules";
import { Matrix, Plot } from "../screens/charts";
import { matrix, plot, type MatrixBlock, type PlotBlock } from "../screens/model";
import { useTr } from "../screens/useTr";
import { useApp } from "../state";
import { useNow } from "../useNow";
import { numbers } from "./Risk";

type Text = string;
interface Field<K> {
  key: K;
  label: Text;
  percent?: true;
  min?: number;
  max?: number;
  /** Liste au lieu d'un nombre libre : l'indice est la valeur enregistrée. */
  choices?: readonly Text[];
}
type Write = (value: number | null | undefined, digits?: number) => string;
interface View {
  facts: [Text, ReactNode][];
  parts?: ReactNode[];
}
interface Tool<T extends Record<string, number>> {
  code: ModuleCode;
  aliases: string[];
  start: T;
  fields: Field<keyof T & string>[];
  note: Text;
  /** Champs repris des comptes d'une société, en millions ; `null` : absent des comptes. */
  accounts?(c: Company, price: number | null): Partial<Record<keyof T & string, number | null>>;
  view(v: T, n: Write, x: (t: Text) => string): View;
}

/** Suite de `n` valeurs également espacées, bornes comprises. */
const range = (from: number, to: number, n: number) =>
  Array.from({ length: n }, (_, i) => from + ((to - from) * i) / (n - 1));

function Block({ title, children }: { title: Text; children: ReactNode }) {
  const x = useTr();
  return (
    <section>
      <h3>{x(title)}</h3>
      {children}
    </section>
  );
}
const chart = (block: PlotBlock, x: string[], values: (number | null)[][]) => (
  <Block title={block.title}>
    <Plot block={block} data={{ x, values }} />
  </Block>
);
const grid = (block: MatrixBlock, data: number[][]) => (
  <Block title={block.title}>
    <Matrix block={block} data={data} />
  </Block>
);
function Rows({ head, rows }: { head: Text[]; rows: ReactNode[][] }) {
  const x = useTr();
  return (
    <div className="scroll">
      <table className="data">
        <thead>
          <tr>
            {head.map((h, i) => (
              <th key={h} className={i ? "num head" : "head"}>
                {x(h)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((c, k) => (
                <td key={k} className={k ? "num" : ""}>
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function tool<T extends Record<string, number>>(spec: Tool<T>): PanelModule {
  const parse = numbers(spec.start);
  function Panel() {
    const x = useTr();
    const n = useNumber();
    const [v, save] = useDocument(spec.code.toLowerCase(), parse);
    const view = useMemo(() => v && spec.view(v, n, x), [v, n, x]);
    if (!v || !view) return null;
    return (
      <div className="calc">
        {spec.accounts && (
          <AccountsFill
            fill={(c, price) => spec.accounts!(c, price) as Filled}
            names={Object.fromEntries(spec.fields.map((f) => [f.key, f.label]))}
            onFill={(values) => save({ ...v, ...values })}
          />
        )}
        <div className="form">
          {spec.fields.map(({ key, label, choices, min, max, percent }) => {
            const set = (value: number) => save({ ...v, [key]: Math.min(max ?? Infinity, value) });
            return choices ? (
              <label key={key} className="entry">
                <span>{x(label)}</span>
                <Pick
                  label={x(label)}
                  value={v[key]!}
                  options={choices.map((c, i) => [i, x(c)] as const)}
                  onChange={set}
                />
              </label>
            ) : (
              <NumberField
                key={key}
                label={x(label)}
                value={v[key]!}
                onChange={set}
                {...(percent && { percent })}
                {...(min !== undefined && { min })}
              />
            );
          })}
        </div>
        <Result items={view.facts.map(([name, value]) => [x(name), value] as const)} />
        {view.parts && (
          <div className="line">
            {view.parts.map((p, i) => (
              <Keyed key={i}>{p}</Keyed>
            ))}
          </div>
        )}
        <p className="dim">{x(spec.note)}</p>
      </div>
    );
  }
  return {
    ...{ code: spec.code, aliases: spec.aliases, Panel },
    ...(spec.accounts && { company: true as const }),
  };
}
/** Montant des comptes, en millions. */
const million = (v: number | null) => (v === null ? null : Number((v / 1e6).toPrecision(8)));
const marketValue = (c: Company, price: number | null) =>
  // Un cours en dollars ne se compare qu'à des comptes en dollars.
  price === null || !c.shares || c.currency !== "USD" ? null : million(price * c.shares[1]);
const Keyed = ({ children }: { children: ReactNode }) => children;

const YEAR = 365;
const SIDES = ["Achat|Long", "Vente|Short"];

const tools = [
  tool({
    code: "OPTION",
    aliases: ["OVME", "PRICER", "GREEKS"],
    start: {
      put: 0,
      spot: 100,
      strike: 105,
      days: 30,
      rate: 0.04,
      yield: 0,
      volatility: 0.35,
      market: 0,
    },
    fields: [
      { key: "put", label: "Type", choices: ["Call", "Put"] },
      { key: "spot", label: "Sous-jacent|Underlying", min: 0.0001 },
      { key: "strike", label: "Strike", min: 0.0001 },
      { key: "days", label: "Jours|Days", min: 0, max: 36500 },
      { key: "volatility", label: "Volatilité|Volatility", percent: true, min: 0 },
      { key: "rate", label: "Taux sans risque|Risk-free rate", percent: true },
      { key: "yield", label: "Dividende|Dividend", percent: true },
      { key: "market", label: "Prix de marché, 0 si inconnu|Market price, 0 if unknown", min: 0 },
    ],
    note: "Black-Scholes-Merton, exercice européen. Thêta par jour, véga et rhô pour un point.|Black-Scholes-Merton, European exercise. Theta per day, vega and rho per point.",
    view(v, n) {
      const o = { ...v, call: !v.put, time: v.days / YEAR };
      const g = option(o);
      const intrinsic = Math.max(0, (v.put ? -1 : 1) * (v.spot - v.strike));
      const implied = v.market > 0 ? impliedVolatility(o, v.market) : null;
      const spots = range(v.spot * 0.7, v.spot * 1.3, 61);
      const [moves, vols] = [range(-0.15, 0.15, 7), range(0.5, 1.5, 5)];
      const map = matrix(
        "Prix selon le sous-jacent et la volatilité|Price by underlying and volatility",
        vols.map((k) => `${n(v.volatility * k * 100, 1)} %`).join(";"),
        moves.map((m) => `${m > 0 ? "+" : ""}${n(m * 100, 0)} %`).join(";"),
        { scale: "plain" },
      );
      return {
        facts: [
          ["Prix|Price", <b key="p">{n(g.price, 4)}</b>],
          ["Delta", <Signed key="d" value={g.delta} digits={4} />],
          ["Gamma", n(g.gamma, 5)],
          ["Thêta|Theta", <Signed key="t" value={g.theta} digits={4} />],
          ["Véga|Vega", n(g.vega, 4)],
          ["Rhô|Rho", <Signed key="r" value={g.rho} digits={4} />],
          ["Valeur intrinsèque|Intrinsic value", n(intrinsic, 4)],
          ["Valeur temps|Time value", n(g.price - intrinsic, 4)],
          [
            "Volatilité implicite|Implied volatility",
            implied === null ? "–" : `${n(implied * 100)} %`,
          ],
        ],
        parts: [
          chart(
            plot(
              "Aujourd'hui et à l'échéance|Today and at expiry",
              "Aujourd'hui|Today;Échéance|Expiry",
              { digits: 2, x: "0" },
            ),
            spots.map((s) => n(s)),
            [
              spots.map((spot) => option({ ...o, spot }).price),
              spots.map((spot) => option({ ...o, spot, time: 0 }).price),
            ],
          ),
          grid(
            map,
            vols.map((k) =>
              moves.map(
                (m) => option({ ...o, spot: v.spot * (1 + m), volatility: v.volatility * k }).price,
              ),
            ),
          ),
        ],
      };
    },
  }),
  tool({
    code: "TERME",
    aliases: ["FORWARD"],
    start: { spot: 100, days: 90, rate: 0.04, yield: 0.01, storage: 0, market: 0 },
    fields: [
      { key: "spot", label: "Prix comptant|Spot price", min: 0.0001 },
      { key: "days", label: "Jours|Days", min: 1, max: 36500 },
      { key: "rate", label: "Taux d'intérêt|Interest rate", percent: true },
      { key: "yield", label: "Dividende ou taux étranger|Dividend or foreign rate", percent: true },
      { key: "storage", label: "Stockage|Storage", percent: true },
      {
        key: "market",
        label: "Prix du contrat, 0 si inconnu|Contract price, 0 if unknown",
        min: 0,
      },
    ],
    note: "Prix sans arbitrage : comptant × exp((taux − revenu + stockage) × durée). Taux continus, année de 365 jours.|No-arbitrage price: spot × exp((rate − income + storage) × term). Continuous rates, 365-day year.",
    view(v, n) {
      const carry = v.rate - v.yield + v.storage;
      const price = forward(v.spot, carry, v.days / YEAR);
      const implied = v.market > 0 ? Math.log(v.market / v.spot) / (v.days / YEAR) : null;
      const days = range(0, v.days * 2, 41);
      return {
        facts: [
          ["Prix à terme|Forward price", <b key="p">{n(price, 4)}</b>],
          ["Base|Basis", <Signed key="b" value={price - v.spot} digits={4} />],
          ["Portage annuel, %|Annual carry, %", <Signed key="c" value={carry * 100} />],
          [
            "Portage implicite, %|Implied carry, %",
            <Signed key="i" value={implied === null ? null : implied * 100} />,
          ],
          [
            "Contrat moins théorie|Contract minus theory",
            <Signed key="g" value={v.market > 0 ? v.market - price : null} digits={4} />,
          ],
        ],
        parts: [
          chart(
            plot("Prix à terme selon la durée, jours|Forward price by term, days", "Prix|Price", {
              digits: 2,
              x: "0",
            }),
            days.map((d) => n(d, 0)),
            [days.map((d) => forward(v.spot, carry, d / YEAR))],
          ),
        ],
      };
    },
  }),
  tool({
    code: "TAYLOR",
    aliases: ["TAYL"],
    start: {
      neutral: 0.02,
      inflation: 0.03,
      target: 0.02,
      gap: 0,
      weightInflation: 0.5,
      weightGap: 0.5,
      current: 0.04,
    },
    fields: [
      { key: "inflation", label: "Inflation", percent: true },
      { key: "target", label: "Objectif d'inflation|Inflation target", percent: true },
      { key: "gap", label: "Écart de production|Output gap", percent: true },
      { key: "neutral", label: "Taux réel neutre|Neutral real rate", percent: true },
      { key: "weightInflation", label: "Poids de l'inflation|Inflation weight" },
      { key: "weightGap", label: "Poids de la production|Output weight" },
      { key: "current", label: "Taux directeur actuel|Current policy rate", percent: true },
    ],
    note: "Règle de Taylor (1993), poids d'origine 0,5 et 0,5. Un repère, pas une prévision.|Taylor rule (1993), original weights 0.5 and 0.5. A benchmark, not a forecast.",
    view(v, n) {
      const rate = taylor(v);
      const [inflations, gaps] = [range(-0.02, 0.02, 5), range(-0.03, 0.03, 7)];
      const percent = (y: number) => `${n(y * 100, 1)} %`;
      return {
        facts: [
          ["Taux suggéré|Suggested rate", <b key="r">{percent(rate)}</b>],
          [
            "Écart avec le taux actuel, points|Gap to current rate, points",
            <Signed key="g" value={(v.current - rate) * 100} />,
          ],
          ["Taux réel actuel|Current real rate", percent(v.current - v.inflation)],
          ["Politique|Stance", v.current >= rate ? "≥" : "<"],
        ],
        parts: [
          grid(
            matrix(
              "Taux suggéré, % : inflation en lignes, écart de production en colonnes|Suggested rate, %: inflation in rows, output gap in columns",
              inflations.map((d) => percent(v.inflation + d)).join(";"),
              gaps.map((d) => percent(v.gap + d)).join(";"),
              { scale: "plain" },
            ),
            inflations.map((i) =>
              gaps.map((g) => 100 * taylor({ ...v, inflation: v.inflation + i, gap: v.gap + g })),
            ),
          ),
        ],
      };
    },
  }),
  tool({
    code: "CMPC",
    aliases: ["WACC"],
    start: {
      equity: 800,
      debt: 200,
      riskFree: 0.04,
      beta: 1.1,
      premium: 0.05,
      debtRate: 0.055,
      tax: 0.25,
    },
    fields: [
      { key: "equity", label: "Capitalisation|Market cap", min: 0 },
      { key: "debt", label: "Dette|Debt", min: 0 },
      { key: "riskFree", label: "Taux sans risque|Risk-free rate", percent: true },
      { key: "beta", label: "Bêta|Beta" },
      { key: "premium", label: "Prime de risque|Risk premium", percent: true },
      { key: "debtRate", label: "Taux de la dette|Cost of debt", percent: true },
      { key: "tax", label: "Impôt|Tax", percent: true, min: 0 },
    ],
    note: "Coût des fonds propres par le MEDAF. Le résultat sert de taux d'actualisation dans VALO. Le bêta, la prime et le taux sans risque restent tes hypothèses.|Cost of equity from CAPM. Use the result as the discount rate in VALO. Beta, premium and risk-free rate remain your assumptions.",
    accounts(c, price) {
      const [debt, interest] = [recent(c, "debt"), recent(c, "interest")];
      return {
        equity: marketValue(c, price),
        debt: million(debt),
        debtRate: share(interest, debt),
        tax: recentTax(c),
      };
    },
    view(v, n) {
      const c = capitalCost(v);
      const [betas, shares] = [range(-0.4, 0.4, 5).map((d) => v.beta + d), range(0, 0.6, 7)];
      const percent = (y: number) => `${n(y * 100)} %`;
      return {
        facts: [
          ["Coût moyen du capital|Weighted cost of capital", <b key="c">{percent(c.total)}</b>],
          ["Fonds propres|Equity", percent(c.equityCost)],
          ["Dette après impôt|After-tax debt", percent(c.debtCost)],
          ["Part des fonds propres|Equity share", percent(c.share)],
        ],
        parts: [
          grid(
            matrix(
              "Coût moyen, % : bêta en lignes, part de dette en colonnes|Weighted cost, %: beta in rows, debt share in columns",
              betas.map((b) => n(b)).join(";"),
              shares.map((s) => `${n(s * 100, 0)} %`).join(";"),
              { scale: "plain" },
            ),
            betas.map((beta) =>
              shares.map((s) => 100 * capitalCost({ ...v, beta, equity: 1 - s, debt: s }).total),
            ),
          ),
        ],
      };
    },
  }),
  tool({
    code: "SANTE",
    aliases: ["ALTMAN", "ZSCORE"],
    start: {
      assets: 1000,
      workingCapital: 150,
      retained: 300,
      ebit: 120,
      marketCap: 900,
      liabilities: 500,
      sales: 950,
    },
    fields: [
      { key: "assets", label: "Total de l'actif|Total assets", min: 0.0001 },
      { key: "workingCapital", label: "Fonds de roulement|Working capital" },
      { key: "retained", label: "Réserves|Retained earnings" },
      { key: "ebit", label: "Résultat opérationnel|EBIT" },
      { key: "marketCap", label: "Capitalisation|Market cap", min: 0 },
      { key: "liabilities", label: "Total des dettes|Total liabilities", min: 0.0001 },
      { key: "sales", label: "Ventes|Sales", min: 0 },
    ],
    note: "Z d'Altman (1968), prévu pour des sociétés industrielles cotées. Au-dessus de 2,99 : solide. Sous 1,81 : fragile.|Altman Z (1968), designed for listed manufacturers. Above 2.99: sound. Below 1.81: distressed.",
    accounts: (c, price) => ({
      assets: million(recent(c, "assets")),
      workingCapital: million(recent(c, "working")),
      retained: million(recent(c, "retained")),
      ebit: million(recent(c, "operating")),
      marketCap: marketValue(c, price),
      liabilities: million(recent(c, "liabilities")),
      sales: million(recent(c, "revenue")),
    }),
    view(v, n, x) {
      const { z, parts } = altman(v);
      const names =
        "Fonds de roulement|Working capital;Réserves|Retained earnings;Résultat|EBIT;Capitalisation|Market cap;Ventes|Sales";
      return {
        facts: [
          ["Z d'Altman|Altman Z", <b key="z">{n(z)}</b>],
          [
            "Zone",
            x(z > 2.99 ? "Solide|Sound" : z < 1.81 ? "Fragile|Distressed" : "Incertaine|Grey"),
          ],
          [
            "Marge avant la zone fragile|Margin above distress",
            <Signed key="m" value={z - 1.81} />,
          ],
        ],
        parts: [
          chart(
            plot("Contribution de chaque ratio|Contribution of each ratio", "Points", {
              style: "bars",
              x: names,
              digits: 2,
            }),
            names.split(";"),
            [parts],
          ),
        ],
      };
    },
  }),
  tool({
    code: "COUVERTURE",
    aliases: ["HEDGE"],
    start: {
      value: 100000,
      beta: 1.2,
      wanted: 0,
      future: 5000,
      multiplier: 50,
      dv01: 850,
      contract: 65,
    },
    fields: [
      { key: "value", label: "Portefeuille d'actions|Equity portfolio", min: 0 },
      { key: "beta", label: "Bêta|Beta" },
      { key: "wanted", label: "Bêta voulu|Target beta" },
      { key: "future", label: "Prix du futur|Futures price", min: 0.0001 },
      { key: "multiplier", label: "Multiplicateur|Multiplier", min: 0.0001 },
      { key: "dv01", label: "DV01 des obligations|Bond DV01" },
      { key: "contract", label: "DV01 du contrat|Contract DV01", min: 0.0001 },
    ],
    note: "Négatif : contrats à vendre. Le reste non couvert vient de l'arrondi à un contrat entier.|Negative: contracts to sell. The unhedged rest comes from rounding to whole contracts.",
    view(v, n) {
      const lot = v.future * v.multiplier;
      const exact = ((v.wanted - v.beta) * v.value) / lot;
      const bonds = -v.dv01 / v.contract;
      const moves = range(-0.2, 0.2, 41);
      const pnl = (contracts: number) => moves.map((m) => m * (v.beta * v.value + contracts * lot));
      return {
        facts: [
          [
            "Contrats d'indice|Index contracts",
            <b key="c">
              <Signed value={Math.round(exact)} digits={0} />
            </b>,
          ],
          ["Nombre exact|Exact number", n(exact, 3)],
          [
            "Bêta obtenu|Resulting beta",
            v.value > 0 ? n(v.beta + (Math.round(exact) * lot) / v.value, 3) : "–",
          ],
          [
            "Contrats de taux|Rate contracts",
            <b key="b">
              <Signed value={Math.round(bonds)} digits={0} />
            </b>,
          ],
          [
            "DV01 restant|Remaining DV01",
            <Signed key="d" value={v.dv01 + Math.round(bonds) * v.contract} />,
          ],
        ],
        parts: [
          chart(
            plot(
              "Résultat selon le marché, %|Result by market move, %",
              "Sans couverture|Unhedged;Couvert|Hedged",
              { digits: 0, x: "0" },
            ),
            moves.map((m) => n(m * 100, 0)),
            [pnl(0), pnl(Math.round(exact))],
          ),
        ],
      };
    },
  }),
  tool({
    code: "PIVOTS",
    aliases: ["FIBO", "FIBONACCI"],
    start: { high: 110, low: 95, close: 104 },
    fields: [
      { key: "high", label: "Plus haut|High", min: 0 },
      { key: "low", label: "Plus bas|Low", min: 0 },
      { key: "close", label: "Clôture|Close", min: 0 },
    ],
    note: "Niveaux calculés sur la période précédente. Retracements depuis le plus haut, extensions au-dessus du plus haut.|Levels from the previous period. Retracements from the high, extensions above the high.",
    view(v, n) {
      const p = pivots(v.high, v.low, v.close);
      const size = v.high - v.low;
      return {
        facts: [
          ["Pivot", <b key="p">{n(p.classic[3])}</b>],
          ["Amplitude|Range", n(size)],
          [
            "Clôture dans l'amplitude|Close within range",
            size > 0 ? `${n(((v.close - v.low) / size) * 100, 0)} %` : "–",
          ],
        ],
        parts: [
          <Block key="a" title="Pivots">
            <Rows
              head={["Niveau|Level", "Classique|Classic", "Fibonacci", "Camarilla", "Woodie"]}
              rows={["R3", "R2", "R1", "P", "S1", "S2", "S3"].map((name, i) => [
                name,
                ...[p.classic, p.fibonacci, p.camarilla, p.woodie].map((l) => n(l[i])),
              ])}
            />
          </Block>,
          <Block key="b" title="Fibonacci">
            <Rows
              head={["Part|Ratio", "Retracement", "Extension"]}
              rows={[0.236, 0.382, 0.5, 0.618, 0.786, 1].map((r) => [
                `${n(r * 100, 1)} %`,
                n(v.high - r * size),
                n(v.high + r * size),
              ])}
            />
          </Block>,
        ],
      };
    },
  }),
  tool({
    code: "KELLY",
    aliases: ["RUINE", "RUIN"],
    start: { win: 0.45, odds: 1.8, fraction: 0.02, drawdown: 0.3, trades: 200 },
    fields: [
      { key: "win", label: "Trades gagnants|Winning trades", percent: true, min: 0.1, max: 0.999 },
      { key: "odds", label: "Gain moyen, en R|Average win, in R", min: 0.01 },
      {
        key: "fraction",
        label: "Capital risqué par trade|Capital at risk per trade",
        percent: true,
        min: 0,
        max: 0.99,
      },
      {
        key: "drawdown",
        label: "Perte redoutée|Feared drawdown",
        percent: true,
        min: 1,
        max: 0.99,
      },
      { key: "trades", label: "Nombre de trades|Number of trades", min: 1, max: 1e6 },
    ],
    note: "R : montant risqué. Trades indépendants, un seul à la fois. Le risque de perte vient d'une approximation continue, sans limite de durée.|R: amount at risk. Independent trades, one at a time. Drawdown risk uses a continuous approximation with no time limit.",
    view(v, n) {
      const k = kelly(v.win, v.odds, v.fraction, v.drawdown);
      const top = Math.min(0.99, Math.max(0.05, k.best * 2.2, v.fraction * 1.5));
      const sizes = range(0, top, 61);
      const percent = (y: number, d = 1) => `${n(y * 100, d)} %`;
      return {
        facts: [
          ["Mise de Kelly|Kelly bet", <b key="k">{k.best > 0 ? percent(k.best) : "0 %"}</b>],
          ["Demi-Kelly|Half Kelly", k.best > 0 ? percent(k.best / 2) : "0 %"],
          ["Espérance, en R|Expectancy, in R", <Signed key="e" value={k.expectancy} digits={3} />],
          [
            "Croissance par trade, %|Growth per trade, %",
            <Signed key="g" value={(Math.exp(k.growth) - 1) * 100} digits={3} />,
          ],
          ["Risque de subir cette perte|Risk of that drawdown", percent(k.ruin)],
          [
            "Plus longue série perdante attendue|Expected longest losing streak",
            n(Math.max(0, Math.log(v.trades * v.win) / -Math.log(1 - v.win)), 0),
          ],
        ],
        parts: [
          chart(
            plot(
              "Croissance par trade selon la mise, %|Growth per trade by bet size, %",
              "Croissance|Growth",
              { digits: 3, x: "0" },
            ),
            sizes.map((s) => percent(s)),
            [sizes.map((s) => (Math.exp(kelly(v.win, v.odds, s, v.drawdown).growth) - 1) * 100)],
          ),
        ],
      };
    },
  }),
  tool({
    code: "SEUIL",
    aliases: ["FRAIS", "FEES"],
    start: {
      short: 0,
      entry: 100,
      quantity: 10,
      entryFee: 0.001,
      exitFee: 0.001,
      holding: 0.0003,
      days: 1,
    },
    fields: [
      { key: "short", label: "Sens|Side", choices: SIDES },
      { key: "entry", label: "Prix d'entrée|Entry price", min: 0.0001 },
      { key: "quantity", label: "Quantité|Quantity", min: 0 },
      { key: "entryFee", label: "Frais d'entrée|Entry fee", percent: true },
      { key: "exitFee", label: "Frais de sortie|Exit fee", percent: true },
      { key: "holding", label: "Coût par jour|Cost per day", percent: true },
      { key: "days", label: "Jours|Days", min: 0 },
    ],
    note: "Le coût par jour couvre le financement ou le portage, calculé sur le prix d'entrée.|Cost per day covers funding or carry, computed on the entry price.",
    view(v, n) {
      const before = v.entryFee + v.holding * v.days;
      const level = breakEven(!v.short, v.entry, before, v.exitFee);
      const sign = v.short ? -1 : 1;
      const width = Math.max(0.02, (Math.abs(level - v.entry) / v.entry) * 4);
      const prices = range(v.entry * (1 - width), v.entry * (1 + width), 61);
      const net = (p: number) =>
        v.quantity * (sign * (p - v.entry) - before * v.entry - v.exitFee * p);
      return {
        facts: [
          ["Seuil de rentabilité|Break-even price", <b key="b">{n(level, 4)}</b>],
          [
            "Mouvement nécessaire, %|Move needed, %",
            <Signed key="m" value={(level / v.entry - 1) * 100} digits={3} />,
          ],
          [
            "Frais totaux au seuil|Total fees at break-even",
            n(v.quantity * (before * v.entry + v.exitFee * level)),
          ],
        ],
        parts: [
          chart(
            plot("Résultat net selon la sortie|Net result by exit price", "Résultat|Result", {
              digits: 2,
              x: "0",
            }),
            prices.map((p) => n(p)),
            [prices.map(net)],
          ),
        ],
      };
    },
  }),
  tool({
    code: "MOYENNE",
    aliases: ["AVERAGE", "DCA"],
    start: {
      price1: 100,
      quantity1: 1,
      price2: 90,
      quantity2: 1,
      price3: 0,
      quantity3: 0,
      last: 85,
      target: 88,
    },
    fields: [
      { key: "price1", label: "Prix 1|Price 1", min: 0 },
      { key: "quantity1", label: "Quantité 1|Quantity 1", min: 0 },
      { key: "price2", label: "Prix 2|Price 2", min: 0 },
      { key: "quantity2", label: "Quantité 2|Quantity 2", min: 0 },
      { key: "price3", label: "Prix 3|Price 3", min: 0 },
      { key: "quantity3", label: "Quantité 3|Quantity 3", min: 0 },
      { key: "last", label: "Prix actuel|Current price", min: 0 },
      { key: "target", label: "Moyenne voulue|Target average", min: 0 },
    ],
    note: "La quantité à ajouter suppose un achat au prix actuel. Aucun frais compté.|The quantity to add assumes a purchase at the current price. No fees included.",
    view(v, n) {
      const quantity = v.quantity1 + v.quantity2 + v.quantity3;
      const cost = v.price1 * v.quantity1 + v.price2 * v.quantity2 + v.price3 * v.quantity3;
      const average = quantity > 0 ? cost / quantity : null;
      const add =
        average === null || v.target === v.last
          ? null
          : (quantity * (average - v.target)) / (v.target - v.last);
      const more = range(0, Math.max(quantity * 3, 1), 41);
      return {
        facts: [
          ["Prix moyen|Average price", <b key="a">{n(average, 4)}</b>],
          ["Quantité|Quantity", n(quantity, 4)],
          ["Montant investi|Amount invested", n(cost)],
          ["Gain ou perte|Gain or loss", <Signed key="g" value={quantity * v.last - cost} />],
          ["Quantité à ajouter|Quantity to add", n(add !== null && add >= 0 ? add : null, 4)],
        ],
        parts: [
          chart(
            plot(
              "Prix moyen selon la quantité ajoutée|Average price by added quantity",
              "Moyenne|Average",
              { digits: 2, x: "0" },
            ),
            more.map((q) => n(q)),
            [more.map((q) => (quantity + q > 0 ? (cost + q * v.last) / (quantity + q) : null))],
          ),
        ],
      };
    },
  }),
  tool({
    code: "VAR",
    aliases: ["CVAR"],
    start: { value: 10000, volatility: 0.5, drift: 0, days: 1, confidence: 1, year: 0 },
    fields: [
      { key: "value", label: "Valeur de la position|Position value", min: 0 },
      { key: "volatility", label: "Volatilité annuelle|Annual volatility", percent: true, min: 0 },
      { key: "drift", label: "Rendement annuel attendu|Expected annual return", percent: true },
      { key: "days", label: "Jours de marché|Trading days", min: 0.01, max: 2520 },
      {
        key: "confidence",
        label: "Confiance|Confidence",
        choices: ["90 %", "95 %", "99 %", "99,5 %|99.5 %"],
      },
      {
        key: "year",
        label: "Jours par an|Days per year",
        choices: ["365 (crypto)", "252 (bourse)|252 (exchange)"],
      },
    ],
    note: "Loi normale : les pertes extrêmes réelles sont plus fréquentes que ce modèle ne le dit.|Normal distribution: real extreme losses are more frequent than this model says.",
    view(v, n) {
      const level = [0.9, 0.95, 0.99, 0.995][v.confidence] ?? 0.95;
      const year = v.year ? 252 : 365;
      const at = (d: number, c = level) => valueAtRisk(v.value, v.volatility, v.drift, d / year, c);
      const r = at(v.days);
      const days = range(1, Math.max(20, v.days * 2), 40);
      return {
        facts: [
          ["Perte possible|Value at risk", <b key="v">{n(r.loss)}</b>],
          ["Perte moyenne au-delà|Expected shortfall", n(r.beyond)],
          [
            "Part de la position|Share of position",
            v.value > 0 ? `${n((r.loss / v.value) * 100)} %` : "–",
          ],
          ["Un jour sur|One day in", n(1 / (1 - level), 0)],
        ],
        parts: [
          chart(
            plot("Perte selon la durée, jours|Loss by horizon, days", "95 %;99 %", {
              digits: 0,
              x: "0",
            }),
            days.map((d) => n(d, 0)),
            [days.map((d) => at(d, 0.95).loss), days.map((d) => at(d, 0.99).loss)],
          ),
        ],
      };
    },
  }),
  tool({
    code: "PROJECTION",
    aliases: ["MONTECARLO"],
    start: { spot: 100, volatility: 0.5, drift: 0, days: 30, level: 115 },
    fields: [
      { key: "spot", label: "Prix actuel|Current price", min: 0.0001 },
      {
        key: "volatility",
        label: "Volatilité annuelle|Annual volatility",
        percent: true,
        min: 0.01,
      },
      { key: "drift", label: "Tendance annuelle|Annual drift", percent: true },
      { key: "days", label: "Jours|Days", min: 0.1, max: 3650 },
      { key: "level", label: "Niveau visé|Target level", min: 0.0001 },
    ],
    note: "Marche aléatoire log-normale, formules exactes. Ce n'est pas une prévision : la volatilité réelle change.|Log-normal random walk, exact formulas. This is not a forecast: real volatility changes.",
    view(v, n) {
      const at = (d: number) => projection(v.spot, v.drift, v.volatility, Math.max(d, 1e-6) / YEAR);
      const p = at(v.days);
      const days = range(0, v.days, 41);
      const percent = (y: number) => `${n(y * 100, 1)} %`;
      return {
        facts: [
          ["Finir au-dessus|End above", percent(p.above(v.level))],
          ["Toucher avant la fin|Touch before the end", <b key="t">{percent(p.touch(v.level))}</b>],
          ["Médiane|Median", n(p.percentile(0.5))],
          ["5 % des cas sous|5% of cases below", n(p.percentile(0.05))],
          ["5 % des cas au-dessus|5% of cases above", n(p.percentile(0.95))],
        ],
        parts: [
          chart(
            plot("Intervalle de prix, jours|Price range, days", "95 %;75 %;25 %;5 %", {
              digits: 2,
              x: "0",
            }),
            days.map((d) => n(d, 0)),
            [0.95, 0.75, 0.25, 0.05].map((c) => days.map((d) => at(d).percentile(c))),
          ),
        ],
      };
    },
  }),
  tool({
    code: "INTERETS",
    aliases: ["COMPOUND", "EPARGNE"],
    start: { start: 10000, monthly: 200, rate: 0.06, inflation: 0.02, years: 20 },
    fields: [
      { key: "start", label: "Capital de départ|Starting capital", min: 0 },
      { key: "monthly", label: "Versement par mois|Monthly contribution", min: 0 },
      { key: "rate", label: "Rendement annuel|Annual return", percent: true, min: -99 },
      { key: "inflation", label: "Inflation", percent: true, min: -99 },
      { key: "years", label: "Années|Years", min: 1, max: 80 },
    ],
    note: "Rendement constant, versements en fin de mois, sans impôt ni frais.|Constant return, contributions at month end, no tax or fees.",
    view(v, n) {
      const values = savings(v.start, v.monthly, v.rate, Math.floor(v.years));
      const end = values.at(-1)!;
      const paid = values.map((_, i) => v.start + v.monthly * 12 * i);
      return {
        facts: [
          ["Valeur finale|Final value", <b key="v">{n(end)}</b>],
          ["Versé|Contributed", n(paid.at(-1))],
          ["Intérêts|Interest", <Signed key="i" value={end - paid.at(-1)!} />],
          [
            "En pouvoir d'achat actuel|In today's money",
            n(end / (1 + v.inflation) ** Math.floor(v.years)),
          ],
        ],
        parts: [
          chart(
            plot("Valeur par année|Value by year", "Valeur|Value;Versé|Contributed", {
              digits: 0,
              x: "0",
            }),
            values.map((_, i) => `${i}`),
            [values, paid],
          ),
        ],
      };
    },
  }),
  tool({
    code: "UNITES",
    aliases: ["CONVERT", "UNITS"],
    start: { group: 0, unit: 0, amount: 1, price: 0, annual: 0.05, volatility: 0.5 },
    fields: [
      { key: "group", label: "Produit|Product", choices: Object.keys(UNITS) },
      { key: "unit", label: "Unité|Unit", choices: ["1", "2", "3", "4", "5"] },
      { key: "amount", label: "Quantité|Quantity", min: 0 },
      { key: "price", label: "Prix de l'unité|Price per unit", min: 0 },
      { key: "annual", label: "Taux annuel|Annual rate", percent: true, min: -99 },
      { key: "volatility", label: "Volatilité annuelle|Annual volatility", percent: true, min: 0 },
    ],
    note: "Le numéro d'unité suit l'ordre du tableau. Volatilité : racine du temps, 365 jours.|The unit number follows the table order. Volatility: square root of time, 365 days.",
    view(v, n, x) {
      const units = Object.values(UNITS)[v.group] ?? Object.values(UNITS)[0]!;
      const [name, size] = units[v.unit] ?? units[0]!;
      const percent = (y: number) => `${n(y * 100, 4)} %`;
      return {
        facts: [
          ["Unité choisie|Selected unit", x(name)],
          ["Taux mensuel|Monthly rate", percent((1 + v.annual) ** (1 / 12) - 1)],
          ["Taux quotidien|Daily rate", percent((1 + v.annual) ** (1 / 365) - 1)],
          ["Taux continu|Continuous rate", percent(Math.log(1 + v.annual))],
          ["Volatilité d'un jour|One-day volatility", percent(v.volatility / Math.sqrt(365))],
          [
            "Volatilité d'une heure|One-hour volatility",
            percent(v.volatility / Math.sqrt(365 * 24)),
          ],
        ],
        parts: [
          <Block key="u" title={Object.keys(UNITS)[v.group] ?? ""}>
            <Rows
              head={["Unité|Unit", "Quantité|Quantity", "Prix|Price"]}
              rows={units.map(([label, s], i) => [
                `${i + 1}. ${x(label)}`,
                n((v.amount * size) / s, 6),
                v.price > 0 ? n((v.price * s) / size, 4) : "–",
              ])}
            />
          </Block>,
        ],
      };
    },
  }),
];

const clock = (minute: number) =>
  `${`${Math.floor(minute / 60)}`.padStart(2, "0")}:${`${minute % 60}`.padStart(2, "0")}`;

/** Séances des bourses sur les douze heures passées et à venir. */
function Hours() {
  const x = useTr();
  const now = Math.floor(useNow(1000) / 60_000) * 60_000;
  const rows = useMemo(() => {
    const STEP = 10 * 60_000;
    return VENUES.map((v) => {
      const spans: [number, number][] = [];
      for (let i = -72; i < 72; i++) {
        if (!isOpen(v, now + i * STEP)) continue;
        const last = spans.at(-1);
        if (last && last[1] === i) last[1] = i + 1;
        else spans.push([i, i + 1]);
      }
      return { v, spans, open: isOpen(v, now), next: nextChange(v, now), at: local(now, v.zone) };
    });
  }, [now]);
  const left = (ms: number) => {
    const m = Math.round((ms - now) / 60_000);
    return m >= 1440
      ? `${Math.floor(m / 1440)} ${x("j|d")} ${Math.floor((m % 1440) / 60)} h`
      : clock(m);
  };
  return (
    <div className="calc">
      <table className="hours">
        <thead>
          <tr>
            {[
              "Place|Venue",
              "Heure locale|Local time",
              "Séance|Session",
              "Changement dans|Changes in",
              "Douze heures avant et après|Twelve hours either side",
            ].map((h) => (
              <th key={h}>{x(h)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ v, spans, open, next, at }) => (
            <tr key={v.name} data-open={open}>
              <th scope="row">{x(v.name)}</th>
              <td>{clock(at.minute)}</td>
              <td>
                <i className="lamp" aria-hidden="true" />
                {x(open ? "Ouverte|Open" : "Fermée|Closed")}
              </td>
              <td>{left(next)}</td>
              <td className="band">
                {spans.map(([a, b]) => (
                  <i
                    key={a}
                    style={{
                      left: `${((a + 72) / 144) * 100}%`,
                      width: `${((b - a) / 144) * 100}%`,
                    }}
                  />
                ))}
                <b />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="dim">
        {x(
          "Séances régulières du lundi au vendredi. Jours fériés et séances raccourcies non pris en compte. Crypto : ouvert en continu.|Regular Monday to Friday sessions. Holidays and half days are not included. Crypto: always open.",
        )}
      </p>
    </div>
  );
}

const KINDS = {
  options: "Options mensuelles sur actions et indices|Monthly equity and index options",
  index: "Futures sur indices actions, trimestriels|Quarterly equity index futures",
  imm: "Date IMM : devises et taux|IMM date: currencies and rates",
  vix: "Options et futures VIX|VIX options and futures",
  deribit: "Options crypto mensuelles Deribit, 08:00 UTC|Deribit monthly crypto options, 08:00 UTC",
};
function Expiries() {
  const x = useTr();
  const settings = useApp((s) => s.settings);
  const day = Math.floor(useNow(60_000) / 86_400_000) * 86_400_000;
  const rows = useMemo(() => expiries(day, 12), [day]);
  // Une date d'échéance ne dépend pas du fuseau de l'utilisateur.
  const date = new Intl.DateTimeFormat(settings.format, {
    timeZone: "UTC",
    weekday: "short",
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
  return (
    <div className="calc">
      <Rows
        head={["Contrat|Contract", "Date", "Jours|Days"]}
        rows={rows.map((e) => [
          x(KINDS[e.kind]),
          date.format(e.ms),
          `${Math.round((e.ms - day) / 86_400_000)}`,
        ])}
      />
      <p className="dim">
        {x(
          "Règles générales : troisième vendredi, troisième mercredi, dernier vendredi. Un jour férié peut avancer la date.|General rules: third Friday, third Wednesday, last Friday. A holiday can move the date earlier.",
        )}
      </p>
    </div>
  );
}

function Notes() {
  const x = useTr();
  const settings = useApp((s) => s.settings);
  const [doc, save] = useDocument("notes", (raw) => {
    const r = (raw ?? {}) as { text?: unknown; at?: unknown };
    return {
      text: typeof r.text === "string" ? r.text : "",
      at: typeof r.at === "number" ? r.at : 0,
    };
  });
  if (!doc) return null;
  return (
    <div className="calc notes">
      <textarea
        aria-label="Notes"
        value={doc.text}
        placeholder={x(
          "Tes idées, niveaux et plans de trading|Your ideas, levels and trading plans",
        )}
        onChange={(e) => save({ text: e.target.value, at: Date.now() })}
      />
      <p className="dim">
        {doc.at > 0 && `${x("Modifié|Edited")} ${formatTime(doc.at, settings, "full")}`}
      </p>
    </div>
  );
}

export const modules: PanelModule[] = [
  ...tools,
  { code: "HORLOGE", aliases: ["HOURS", "SESSIONS"], Panel: Hours },
  { code: "ECHEANCES", aliases: ["EXPIRIES"], Panel: Expiries },
  { code: "NOTES", aliases: ["MEMO"], Panel: Notes },
];
