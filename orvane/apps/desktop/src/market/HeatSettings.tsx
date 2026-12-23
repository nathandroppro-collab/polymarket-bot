import { updatePanel } from "../dock";
import { formatNumber } from "../format";
import { useTr } from "../screens/useTr";
import { useApp, useT } from "../state";
import { Line, Part, Slider } from "./Drawer";
import { heatGradient, LOOKS, lookOf, type LookName } from "./heatStyle";
import {
  ABSORPTIONS,
  BUBBLES,
  BUBBLE_STYLES,
  DETAILS,
  DUSTS,
  HEAT_COLORS,
  RANGES,
  RESTING,
  SCALES,
  SMOOTHS,
  SPACINGS,
  STRIPS,
  type MarketParams,
} from "./instruments";
import { Pick } from "./MarketPanel";
import { Flagged } from "./Options";

const LOOK_NAMES: Record<LookName, string> = {
  standard: "Standard",
  walls: "Murs|Walls",
  trades: "Échanges|Trades",
  full: "Complet|Full",
  sober: "Sobre|Sober",
};
const COLOR_NAMES = {
  thermal: "Thermique|Thermal",
  violet: "Violet",
  copper: "Cuivre|Copper",
  gray: "Gris|Grey",
};

export function Looks({ id, params }: { id: string; params: MarketParams }) {
  const tr = useTr();
  const look = lookOf(params);
  return (
    <span className="segments" role="group" aria-label={tr("Modèle de réglage|Preset")}>
      {(Object.keys(LOOKS) as LookName[]).map((name) => (
        <button
          key={name}
          aria-pressed={look === name}
          onClick={() => updatePanel(id, LOOKS[name])}
        >
          {tr(LOOK_NAMES[name])}
        </button>
      ))}
    </span>
  );
}

export function HeatSettings({ id, params }: { id: string; params: MarketParams }) {
  const t = useT().flow;
  const tr = useTr();
  const settings = useApp((s) => s.settings);
  const set = (change: Partial<MarketParams>) => updatePanel(id, change);
  const amount = (n: number) =>
    n ? `≥ ${formatNumber(n, settings)}` : tr("Tous montants|Any amount");
  const flag = { id, params };
  return (
    <>
      <Part title={tr("Carnet au repos|Resting orders")}>
        <Line label={tr("Couleurs|Colours")}>
          <span className="swatches" role="group" aria-label={tr("Couleurs|Colours")}>
            {HEAT_COLORS.map((c) => (
              <button
                key={c}
                aria-pressed={params.heatColors === c}
                aria-label={tr(COLOR_NAMES[c])}
                title={tr(COLOR_NAMES[c])}
                onClick={() => set({ heatColors: c })}
              >
                <i style={{ background: heatGradient(c) }} />
              </button>
            ))}
          </span>
        </Line>
        <Slider
          label={t.contrast}
          hint={tr(
            "Plus il est fort, plus seuls les gros ordres ressortent|The stronger, the more only large orders stand out",
          )}
          value={params.contrast}
          range={RANGES.contrast}
          step={0.1}
          text={formatNumber(params.contrast, settings, 1)}
          onChange={(contrast) => set({ contrast })}
        />
        <Slider
          label={tr("Seuil bas|Lower cutoff")}
          hint={tr(
            "Part des cases les moins fournies laissée sombre|Share of the thinnest cells left dark",
          )}
          value={params.floor}
          range={RANGES.floor}
          step={5}
          text={`${formatNumber(params.floor, settings)} %`}
          onChange={(floor) => set({ floor })}
        />
        <Slider
          label={tr("Seuil haut|Upper cutoff")}
          hint={tr(
            "Au-delà de cette part des cases, la couleur est la plus vive|Above this share of cells, the colour is the brightest",
          )}
          value={params.ceiling}
          range={RANGES.ceiling}
          step={0.1}
          text={`${formatNumber(params.ceiling, settings, 1)} %`}
          onChange={(ceiling) => set({ ceiling })}
        />
        <Line label={t.scale}>
          <Pick
            label={t.scale}
            value={params.scale}
            options={SCALES.map((s) => [s, t.scales[s]] as const)}
            onChange={(scale) => set({ scale })}
          />
        </Line>
        <Line label={tr("Taille minimale, USDT|Minimum size, USDT")}>
          <Pick
            label={tr("Taille minimale des ordres au repos|Minimum resting size")}
            value={params.resting}
            options={RESTING.map((n) => [n, amount(n)] as const)}
            onChange={(resting) => set({ resting })}
          />
        </Line>
        <Line label={tr("Lissage|Smoothing")}>
          <Pick
            label={tr("Lissage|Smoothing")}
            value={params.smooth}
            options={SMOOTHS.map(
              (n, i) => [n, tr(["Aucun|None", "Léger|Light", "Fort|Strong"][i]!)] as const,
            )}
            onChange={(smooth) => set({ smooth })}
          />
        </Line>
        <Line label={tr("Finesse des cases|Cell size")}>
          <Pick
            label={tr("Finesse des cases|Cell size")}
            value={params.detail}
            options={DETAILS.map(
              (n, i) => [n, tr(["Fine", "Moyenne|Medium", "Grosse|Coarse"][i]!)] as const,
            )}
            onChange={(detail) => set({ detail })}
          />
        </Line>
      </Part>
      <Part title={tr("Bulles de volume|Volume bubbles")}>
        <Line label={tr("Taille|Size")} hint={t.bubbles}>
          <Pick
            label={tr("Taille des bulles|Bubble size")}
            value={params.bubbles}
            options={BUBBLES.map((b, i) => [b, t.bubbleSizes[i]!] as const)}
            onChange={(bubbles) => set({ bubbles })}
          />
        </Line>
        <Line label={tr("Dessin|Style")}>
          <Pick
            label={tr("Dessin des bulles|Bubble style")}
            value={params.bubbleStyle}
            options={BUBBLE_STYLES.map(
              (s, i) =>
                [
                  s,
                  tr(
                    [
                      "Côté dominant|Dominant side",
                      "Part achats / ventes|Buy / sell share",
                      "Anneau|Ring",
                    ][i]!,
                  ),
                ] as const,
            )}
            onChange={(bubbleStyle) => set({ bubbleStyle })}
          />
        </Line>
        <Line label={tr("Montant minimal, USDT|Minimum amount, USDT")}>
          <Pick
            label={tr("Montant minimal d'une bulle|Minimum bubble amount")}
            value={params.dust}
            options={DUSTS.map((n) => [n, amount(n)] as const)}
            onChange={(dust) => set({ dust })}
          />
        </Line>
        <Line label={tr("Regroupement|Clustering")}>
          <Pick
            label={tr("Regroupement des bulles|Bubble clustering")}
            value={params.spacing}
            options={SPACINGS.map(
              (n, i) => [n, tr(["Fin|Fine", "Normal", "Large", "Très large|Wide"][i]!)] as const,
            )}
            onChange={(spacing) => set({ spacing })}
          />
        </Line>
        <Flagged {...flag} name="amounts" label={tr("Montants écrits|Amounts written")} />
        <Line label="Absorption" hint={t.absorption}>
          <Pick
            label={t.absorption}
            value={params.absorption}
            options={ABSORPTIONS.map(
              (a) => [a, a ? t.absorptionFrom(`${a}`) : t.noAbsorption] as const,
            )}
            onChange={(absorption) => set({ absorption })}
          />
        </Line>
        <Flagged
          {...flag}
          name="refills"
          label={tr("Niveaux rechargés, estimés|Refilled levels, estimated")}
        />
      </Part>
      <Part title={tr("Lignes|Lines")}>
        <div className="flags">
          <Flagged {...flag} name="quotes" label="Bid / ask" />
          <Flagged {...flag} name="last" label={tr("Dernier prix|Last price")} />
          <Flagged {...flag} name="vwap" label={tr("VWAP du jour|Day VWAP")} />
          <Flagged {...flag} name="candles" label={tr("Chandeliers|Candles")} />
        </div>
      </Part>
      <Part title={tr("Colonnes et bandeau|Columns and strip")}>
        <div className="flags">
          <Flagged {...flag} name="traded" label={tr("Volume échangé|Traded volume")} />
          <Flagged {...flag} name="book" label={tr("Carnet|Book")} />
          <Flagged {...flag} name="depth" label={tr("Cumul du carnet|Cumulative book")} />
        </div>
        <Line label={tr("Bandeau du bas|Bottom strip")}>
          <Pick
            label={tr("Bandeau du bas|Bottom strip")}
            value={params.strip}
            options={STRIPS.map(
              (s, i) => [s, tr(["Aucun|None", "Volume", "Delta", "Delta cumulé|CVD"][i]!)] as const,
            )}
            onChange={(strip) => set({ strip })}
          />
        </Line>
      </Part>
    </>
  );
}
