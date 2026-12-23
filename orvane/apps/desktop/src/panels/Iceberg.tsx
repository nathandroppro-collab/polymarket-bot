import { updatePanel } from "../dock";
import { formatNumber, formatTime } from "../format";
import { Frame } from "../macro/Frame";
import { aim } from "../market/cursor";
import { DUSTS, parseParams, SCORES, SIDES } from "../market/instruments";
import { Pick } from "../market/MarketPanel";
import type { Refill, RefillState } from "../market/refills";
import { sourceOf, useStatus } from "../market/status";
import { useRefills, type RefillsSeen } from "../market/useRefills";
import type { PanelModule, PanelProps } from "../modules";
import { compact } from "../pairs/format";
import { LinkPick } from "../pairs/Frame";
import { slashed, unitOf } from "../pairs/registry";
import { SymbolPick } from "../pairs/SymbolPick";
import { nowOf } from "../replay/clock";
import { facts, plot, table, tr as translate, type Cell, type Text } from "../screens/model";
import { Line, Put } from "../screens/Screen";
import { useApp, useT } from "../state";

const NOTE: Text =
  "Estimation. Un niveau signalé a été entamé au moins deux fois sans jamais tomber à zéro, et on y a échangé au moins 1,5 fois ce qui y a jamais été affiché. Un ordre iceberg laisse cette trace, mais des ordres ordinaires arrivés coup sur coup aussi : le carnet public ne dit pas à qui ils sont. Un clic montre le niveau dans les graphiques du même marché.|Estimate. A reported level was hit at least twice without ever falling to zero, and at least 1.5 times more traded there than was ever displayed. An iceberg order leaves this trace, but ordinary orders arriving one after another do too: the public book does not say whose they are. Click to show the level in the charts of the same market.";
const STATES: Record<RefillState, Text> = {
  standing: "Tient|Standing",
  eaten: "Épuisé|Eaten",
  pulled: "Retiré|Pulled",
  quiet: "Plus touché|Quiet",
  lost: "Perdu de vue|Lost",
};
const SIDE_NAMES: Record<(typeof SIDES)[number], Text> = {
  both: "Tous|All",
  buy: "Acheteurs|Buyers",
  sell: "Vendeurs|Sellers",
};
const HOUR = 3_600_000;
const HOURS = 24;
/** Propriétaire du point montré dans les autres panneaux. */
const POINTER = { dirty: false };

function Panel({ id, params: raw }: PanelProps) {
  const t = useT();
  const settings = useApp((s) => s.settings);
  const tr = (text: Text) => translate(text, settings.language);
  const params = parseParams(raw);
  const { symbol, side, dust, score } = params;
  const info = useStatus((s) => s.status?.markets.find((m) => m.symbol === symbol));
  const seen = useRefills(symbol);
  const set = (change: Parameters<typeof updatePanel>[1]) => updatePanel(id, change);
  return (
    <Frame
      desk={{ id, params: {}, change: () => undefined, tr }}
      note={NOTE}
      sources={[]}
      needed={[]}
      waiting={!seen && <span>{t.market.connecting(tr(sourceOf(symbol)))}</span>}
      live={
        seen && (
          <span className="quality" data-quality={seen.quality}>
            {t.quality[seen.quality]} · {tr(sourceOf(symbol))} ·{" "}
            {formatTime(seen.updatedMs, settings)}
            {seen.quality === "replay" && ` · ${t.quality.estimated}`}
            {seen.isReading &&
              ` · ${tr("relecture des 24 dernières heures…|reading the last 24 hours…")}`}
          </span>
        )
      }
      controls={
        <>
          <SymbolPick
            label={t.market.symbol}
            value={symbol}
            onChange={(s) => set({ symbol: s })}
            replay
          />
          <LinkPick value={params.link} onChange={(link) => set({ link })} />
          <span className="segments">
            {SIDES.map((s) => (
              <button key={s} aria-pressed={s === side} onClick={() => set({ side: s })}>
                {tr(SIDE_NAMES[s])}
              </button>
            ))}
          </span>
          <Pick
            label={tr("Montant échangé minimal|Minimum traded amount")}
            value={dust}
            options={DUSTS.filter((d) => d === 0 || d >= 50_000).map(
              (d) => [d, `≥ ${compact(d || 10_000, settings)} $`] as const,
            )}
            onChange={(v) => set({ dust: v })}
          />
          <Pick
            label={tr("Score minimal|Minimum score")}
            value={score}
            options={SCORES.map(
              (s) => [s, s ? `score ≥ ${s} %` : tr("Tous les scores|All scores")] as const,
            )}
            onChange={(v) => set({ score: v })}
          />
        </>
      }
    >
      {seen && info && (
        <Levels
          symbol={symbol}
          list={seen.list.filter(
            (r) =>
              (side === "both" || r.buys === (side === "buy")) &&
              r.score * 100 >= score &&
              r.executed * r.price * info.priceStep * info.qtyStep >= dust,
          )}
          spans={seen.spans}
          steps={info}
        />
      )}
    </Frame>
  );
}

function Levels(props: {
  symbol: string;
  list: Refill[];
  spans: RefillsSeen["spans"];
  steps: { priceStep: number; qtyStep: number; priceDecimals: number };
}) {
  const settings = useApp((s) => s.settings);
  const { symbol, list, spans } = props;
  const { priceStep, qtyStep, priceDecimals } = props.steps;
  const money = (r: Refill, qty: number) => qty * qtyStep * r.price * priceStep;
  const sum = (buys: boolean) =>
    list.filter((r) => r.buys === buys).reduce((n, r) => n + money(r, r.executed), 0);
  const shown = [...list].reverse();
  const rows = shown.map((r): Cell[] => {
    const seconds = (r.lastMs - r.firstMs) / 1000;
    return [
      `${formatTime(r.lastMs, settings, "day")} ${formatTime(r.lastMs, settings)}`,
      r.buys ? "Acheteur|Buyer" : "Vendeur|Seller",
      formatNumber(r.price * priceStep, settings, priceDecimals),
      money(r, r.executed),
      money(r, r.most),
      r.executed / r.most,
      r.refills,
      `${formatNumber(r.usual * qtyStep, settings, 3)} ${unitOf(symbol)}`,
      seconds < 60
        ? `${formatNumber(seconds, settings, seconds < 10 ? 1 : 0)} s`
        : `${Math.floor(seconds / 60)} min ${Math.round(seconds % 60)} s`,
      r.score,
      STATES[r.state],
    ];
  });
  const last = Math.floor(nowOf(symbol) / HOUR);
  const hours = Array.from({ length: HOURS }, (_, i) => last - HOURS + 1 + i);
  const during = (hour: number, buys: boolean) =>
    // Orvane n'a rien vu de cette heure : zéro serait faux.
    !spans.some(([from, to]) => from < (hour + 1) * HOUR && to >= hour * HOUR)
      ? null
      : list
          .filter((r) => r.buys === buys && Math.floor(r.lastMs / HOUR) === hour)
          .reduce((n, r) => n + money(r, r.executed), 0) / 1000;
  return (
    <>
      <Line fixed>
        <Put
          block={facts(
            `Niveaux rechargés, ${slashed(symbol)}|Refilled levels, ${slashed(symbol)}`,
            "Niveaux|Levels:n0;Acheteurs au repos, $|Resting buyers, $:amount;Vendeurs au repos, $|Resting sellers, $:amount;Tiennent encore|Still standing:n0;Heures suivies sur 24|Hours watched of 24:n1",
          )}
          data={{
            type: "facts",
            values: [
              list.length,
              sum(true),
              sum(false),
              list.filter((r) => r.state === "standing").length,
              spans.reduce((n, [from, to]) => n + (to - from) / HOUR, 0),
            ],
          }}
        />
      </Line>
      <Line weight={4}>
        <Put
          block={table(
            "Derniers d'abord|Latest first",
            "Dernière touche|Last hit:t;Au repos|Resting;Prix|Price:t;Échangé, $|Traded, $:amount;Affiché au plus, $|Most displayed, $:amount;Fois|Times:n1;Recharges|Refills:n0;Taille habituelle|Usual size:t;Durée|Length:t;Score:part;État|State",
          )}
          data={{ type: "table", rows }}
          pick={{
            on: (row) => {
              const r = shown[rows.indexOf(row)];
              if (r) aim(POINTER, { symbol, price: r.price, ms: r.lastMs });
            },
            is: () => false,
          }}
        />
      </Line>
      <Line weight={2}>
        <Put
          block={plot(
            "Échangé contre ces niveaux, milliers de $ par heure|Traded against these levels, $ thousand per hour",
            "Acheteurs au repos|Resting buyers;Vendeurs au repos|Resting sellers",
            { style: "bars", opposite: true, digits: 0 },
          )}
          data={{
            type: "plot",
            x: hours.map((h) => formatTime(h * HOUR, settings, "minute")),
            values: [
              hours.map((h) => during(h, true)),
              hours.map((h) => {
                const v = during(h, false);
                return v === null ? null : -v;
              }),
            ],
          }}
        />
      </Line>
    </>
  );
}

export const module: PanelModule = {
  code: "ICEBERG",
  aliases: ["CACHES", "ABSORB"],
  Panel,
  market: true,
};
