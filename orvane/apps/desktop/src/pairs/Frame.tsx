import type { ReactNode } from "react";
import { backend } from "../backend";
import { formatTime } from "../format";
import { Frame } from "../macro/Frame";
import type { Source } from "../macro/source";
import { LINKS } from "../market/instruments";
import { Pick } from "../market/MarketPanel";
import { FEED_NAMES } from "../market/status";
import { tr, type Text } from "../screens/model";
import { useApp, useT } from "../state";
import type { Board } from "./quotes";
import { CLASSES, type ClassId } from "./assets";
import type { Universe } from "./universe";
import { VENUE_KINDS, VENUES, type Venue } from "./venue";

function Live({ venue, board }: { venue: Venue; board: Board }) {
  const t = useT();
  const settings = useApp((s) => s.settings);
  const quality = !board.live ? "interrupted" : backend.testData ? "estimated" : "live";
  return (
    <span className="quality" data-quality={quality} title={board.error ?? undefined}>
      {t.quality[quality]} · {tr(FEED_NAMES[venue], settings.language)}
      {board.receivedMs > 0 && ` · ${formatTime(board.receivedMs, settings)}`}
      {board.error && ` · ${board.error}`}
    </span>
  );
}

const FIRST: Text =
  "Première lecture de l'historique : une à six minutes selon la plateforme. Il est ensuite gardé.|First reading of the history: one to six minutes depending on the platform. It is then kept.";

/** Écran alimenté par les cours en direct de toutes les paires et de tous les contrats. */
export function PairFrame(props: {
  desk: Parameters<typeof Frame>[0]["desk"];
  universe: Universe;
  tabs?: readonly Text[];
  controls?: ReactNode;
  note?: Text;
  estimated?: Text;
  /** L'écran a besoin de l'historique quotidien, et pas seulement des cours. */
  history?: boolean;
  /** Sources affichées en plus des cours : historique, capitalisations. */
  shows?: readonly ("tracks" | "coins")[];
  /** Autres sources de l'écran, affichées à la suite. */
  also?: readonly Source[];
  children: ReactNode;
}) {
  const t = useT();
  const language = useApp((s) => s.settings.language);
  const { universe, history = true, shows = ["tracks"] } = props;
  const { boards, sources, bases } = universe;
  const past = sources.find((s) => s.query.kind === "tracks");
  const failed = [...boards.map(([, b]) => b.error), sources[0]?.error].find(Boolean);
  const names = boards.map(([v]) => tr(FEED_NAMES[v], language)).join(", ");
  const waiting = !backend.engine ? (
    <>
      <strong>{t.market.notConnected}</strong>
      <span>{t.market.required(names)}</span>
      <span>{t.market.desktopOnly}</span>
    </>
  ) : !universe.rows.length ? (
    <>
      <span>{t.market.connecting(names)}</span>
      {failed && <span>{failed}</span>}
    </>
  ) : history && !bases.size ? (
    <>
      <span>{tr(FIRST, language)}</span>
      {past?.error && <span>{past.error}</span>}
    </>
  ) : null;
  // Les cours s'affichent sans attendre l'histoire de chaque paire.
  const reading = !bases.size && !past?.error && shows.includes("tracks") ? FIRST : null;
  return (
    <Frame
      desk={props.desk}
      {...(props.tabs && { tabs: props.tabs })}
      controls={props.controls}
      {...((reading ?? props.note) && { note: reading ?? props.note! })}
      {...(props.estimated && { estimated: props.estimated })}
      sources={[
        ...sources.filter((s) => shows.some((k) => k === s.query.kind)),
        ...(props.also ?? []),
      ]}
      needed={[]}
      live={boards.map(([v, b]) => (
        <Live key={v} venue={v} board={b} />
      ))}
      waiting={waiting}
    >
      {props.children}
    </Frame>
  );
}

/** Cryptos, actions, fonds, matières premières… */
export function ClassPick(props: {
  value: ClassId;
  onChange: (kind: ClassId) => void;
  options: readonly ClassId[];
}) {
  const language = useApp((s) => s.settings.language);
  return (
    <span className="segments">
      {props.options.map((k) => (
        <button key={k} aria-pressed={k === props.value} onClick={() => props.onChange(k)}>
          {tr(CLASSES[k], language)}
        </button>
      ))}
    </span>
  );
}

/** Plateforme dont l'écran classe les paires ou les contrats. */
export function VenuePick(props: { value: string; onChange: (venue: Venue) => void }) {
  const language = useApp((s) => s.settings.language);
  return (
    <Pick
      label={tr("Plateforme|Platform", language)}
      value={VENUES.find((v) => v === props.value) ?? "binance"}
      options={VENUES.map((v) => [v, tr(VENUE_KINDS[v], language)] as const)}
      onChange={props.onChange}
    />
  );
}

/** Groupe de panneaux que l'écran pilote : un clic y change la paire. */
export function LinkPick(props: { value: number; onChange: (link: number) => void }) {
  const t = useT();
  const language = useApp((s) => s.settings.language);
  return (
    <span className="link-group" data-link={props.value}>
      <Pick
        label={tr("Panneaux pilotés|Driven panels", language)}
        value={props.value}
        options={LINKS.map(
          (l) =>
            [l, l ? t.market.group(l) : tr("Ne pilote rien|Drives nothing", language)] as const,
        )}
        onChange={props.onChange}
      />
    </span>
  );
}

/** Montants échangés en 24 heures à partir desquels une paire est gardée, en dollars. */
export const FLOORS = [0, 1e5, 1e6, 1e7, 1e8] as const;
export function FloorPick(props: { value: number; onChange: (floor: number) => void }) {
  const language = useApp((s) => s.settings.language);
  const names: Record<number, Text> = {
    0: "Tous volumes|Any volume",
    1e5: "≥ 100 k$",
    1e6: "≥ 1 M$",
    1e7: "≥ 10 M$",
    1e8: "≥ 100 M$",
  };
  return (
    <Pick
      label={tr("Montant échangé en 24 h|Traded over 24h", language)}
      value={props.value}
      options={FLOORS.map((f) => [f, tr(names[f]!, language)] as const)}
      onChange={props.onChange}
    />
  );
}
