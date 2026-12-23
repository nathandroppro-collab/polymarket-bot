import { useEffect, useMemo, useRef, useState } from "react";
import { useFired } from "../alerts/watch";
import { backend } from "../backend";
import { showOnPage, updatePanel } from "../dock";
import { formatNumber, formatTime } from "../format";
import { errorText } from "../i18n";
import { Frame } from "../macro/Frame";
import { parseParams } from "../market/instruments";
import { hurryStatus, useStatus } from "../market/status";
import type { PanelModule, PanelProps } from "../modules";
import { compact } from "../pairs/format";
import { LinkPick } from "../pairs/Frame";
import { liveOf, shortOf, slashed } from "../pairs/registry";
import { isReplay, replayOf, trueOf } from "../pairs/venue";
import {
  daysOf,
  openings,
  parseMoment,
  SPEEDS,
  strongest,
  type Control,
  type Minute,
  type Moment,
  type Playing,
  type Session,
} from "../replay/model";
import { player, usePlaying } from "../replay/player";
import { Timeline } from "../replay/Timeline";
import { table, tr as translate, type Cell, type Text } from "../screens/model";
import { Line, Put, Section } from "../screens/Screen";
import { useApp, useT } from "../state";
import { replayDesk, useAccount } from "../trading/desk";

const NOTE: Text =
  "Rejoue les transactions et le carnet enregistrés, avec les mêmes calculs que le direct. Rien de ce qui suit l'instant rejoué n'est montré. Le compte du replay est séparé ; revenir en arrière ferme ce qu'il a en cours.|Replays recorded trades and book, with the same calculations as live. Nothing after the replayed moment is shown. The replay account is separate; going back closes whatever it has open.";
const MINUTE = 60_000;
const SESSIONS_MS = 60_000;

/** Périodes enregistrées, relues chaque minute. `null` : pas encore lues. */
function useSessions(): Session[] | null {
  const [list, setList] = useState<Session[] | null>(null);
  useEffect(() => {
    let stopped = false;
    const read = () =>
      void backend.replaySessions().then(
        (s) => !stopped && setList(s),
        () => undefined,
      );
    read();
    const id = setInterval(read, SESSIONS_MS);
    return () => {
      stopped = true;
      clearInterval(id);
    };
  }, []);
  return list;
}

/** Minutes de la période, `null` tant qu'elles ne sont pas lues. */
function useMinutes(symbol: string, playing: Playing | null): Minute[] {
  const [known, setKnown] = useState<{ key: string; list: Minute[] }>({ key: "", list: [] });
  const isHidden = !!playing?.isBlind && !playing.truth;
  // À l'aveugle, le moteur ne donne que le passé : il est relu à chaque minute rejouée.
  const minute = isHidden ? Math.floor(playing.nowMs / MINUTE) : 0;
  const isOpen = !!playing?.symbols.includes(symbol);
  const key = isOpen ? `${symbol}|${playing?.fromMs}|${isHidden}` : "";
  useEffect(() => {
    if (!key) return;
    let stopped = false;
    backend.replayMinutes(symbol, true).then(
      (list) => !stopped && setKnown({ key, list }),
      () => undefined,
    );
    return () => {
      stopped = true;
    };
  }, [key, minute, symbol]);
  return known.key === key ? known.list : [];
}

function Panel({ id, params: raw }: PanelProps) {
  const t = useT();
  const settings = useApp((s) => s.settings);
  const tr = (text: Text) => translate(text, settings.language);
  const params = parseParams(raw);
  const playing = usePlaying();
  const sessions = useSessions();
  const [all, setAll] = useState(false);
  const [text, setText] = useState("");
  const symbols = playing?.symbols ?? [];
  const isOpen = symbols.length > 0;
  const isHidden = !!playing?.isBlind && !playing.truth;
  const names = symbols.join();
  useEffect(() => {
    // Un replay vient de s'ouvrir : le panneau, et ceux de son groupe, montrent son marché.
    const list = names ? names.split(",") : [];
    if (!list.length || list.includes(params.symbol)) return;
    hurryStatus();
    const same = list.find((s) => trueOf(s) === trueOf(params.symbol));
    updatePanel(id, { symbol: same ?? list[0]! });
  }, [id, names, params.symbol]);

  const wasOpen = useRef(false);
  const isClosed = !!playing && !names && !playing.isLoading;
  useEffect(() => {
    if (names) wasOpen.current = true;
    else if (isClosed && wasOpen.current) {
      // Le replay vient de se fermer : toute la page revient au direct.
      wasOpen.current = false;
      showOnPage(liveOf, false);
    }
  }, [names, isClosed]);

  const minutes = useMinutes(params.symbol, playing);
  const act = (control: Control) => void player.act(control);
  const showAll = () =>
    showOnPage((s) => {
      const own = isReplay(s) ? s : replayOf(s);
      return symbols.includes(own) ? own : symbols[0]!;
    }, !playing?.isBlind);
  const root = useKeys(playing, act);
  const go = () => {
    const at = parseMoment(text, settings);
    if (!Number.isNaN(at)) act({ kind: isOpen && inside(playing, at) ? "seek" : "open", at });
  };
  const error = playing?.error;
  return (
    <Frame
      desk={{ id, params: {}, change: () => undefined, tr }}
      note={NOTE}
      sources={[]}
      needed={[]}
      waiting={
        !backend.engine && (
          <>
            <strong>{t.market.notConnected}</strong>
            <span>{t.market.desktopOnly}</span>
          </>
        )
      }
      live={
        isOpen && (
          <span className="quality" data-quality="replay">
            {t.quality.replay} · {tr("carnet et transactions exacts|exact book and trades")} ·{" "}
            {playing!.hasHistory
              ? tr("barres d'avant : historique de Binance|earlier bars: Binance history")
              : tr("barres : enregistrement seul|bars: recording only")}
          </span>
        )
      }
      controls={
        <>
          {isOpen && (
            <span className="segments">
              {symbols.map((s) => (
                <button
                  key={s}
                  aria-pressed={s === params.symbol}
                  onClick={() => updatePanel(id, { symbol: s })}
                >
                  {slashed(s)}
                </button>
              ))}
            </span>
          )}
          <LinkPick value={params.link} onChange={(link) => updatePanel(id, { link })} />
          {isOpen && (
            <button className="toggle" onClick={showAll}>
              {tr("Afficher sur toute la page|Show on the whole page")}
            </button>
          )}
          {!isHidden && (
            <>
              <input
                type="datetime-local"
                step="1"
                aria-label={tr("Date et heure|Date and time")}
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && go()}
              />
              <button disabled={!text} onClick={go}>
                {tr("Aller|Go")}
              </button>
            </>
          )}
          <button onClick={() => act({ kind: "blind" })}>
            {tr("Exercice à l'aveugle|Blind exercise")}
          </button>
          {isOpen && (
            <button onClick={() => act({ kind: "close" })}>
              {tr("Fermer le replay|Close the replay")}
            </button>
          )}
        </>
      }
    >
      <span ref={root} hidden />
      {error && (
        <Line fixed>
          <p className="prose bad" role="alert">
            {errorText(t, new Error(error))}
          </p>
        </Line>
      )}
      {isOpen && <Transport playing={playing!} symbol={params.symbol} act={act} />}
      {isOpen && (
        <Line weight={3}>
          <Section title={`${shortOf(params.symbol)}, ${tr("période rejouée|replayed period")}`}>
            <Course
              playing={playing!}
              symbol={params.symbol}
              minutes={minutes}
              all={all}
              onAll={setAll}
              act={act}
            />
          </Section>
        </Line>
      )}
      <Line weight={2}>
        {!isHidden && (
          <Recordings sessions={sessions} playing={isOpen ? playing : null} act={act} />
        )}
        {isOpen && !isHidden && (
          <Moments playing={playing!} minutes={minutes} all={all} act={act} />
        )}
        {isHidden && (
          <Section title="Exercice à l'aveugle|Blind exercise">
            <div className="prose">
              <p>
                {tr(
                  "Le marché et la date sont cachés. Les prix sont ramenés entre 100 et 1 000, les montants en dollars restent vrais. Les dates affichées sont fictives (janvier 2001) ; l'heure et le jour de la semaine sont vrais.|The market and the date are hidden. Prices are scaled between 100 and 1,000, dollar amounts stay true. Displayed dates are fictitious (January 2001); the time and day of the week are true.",
                )}
              </p>
              <button onClick={() => act({ kind: "reveal" })}>
                {tr("Montrer la réponse|Show the answer")}
              </button>
            </div>
          </Section>
        )}
      </Line>
      {playing?.truth && (
        <Line fixed>
          <p className="prose" role="status">
            {tr("C'était|It was")} <strong>{slashed(playing.truth.symbol)}</strong>,{" "}
            {formatTime(playing.nowMs + playing.truth.shiftMs, settings, "full")}.
          </p>
        </Line>
      )}
    </Frame>
  );
}
const inside = (p: Playing | null, ms: number) => !!p && ms >= p.fromMs && ms < p.toMs;

/** Espace : lecture ou pause ; flèche : une seconde, une minute avec Maj ; + et − : vitesse. */
function useKeys(playing: Playing | null, act: (control: Control) => void) {
  const root = useRef<HTMLSpanElement>(null);
  const latest = useRef({ playing, act });
  useEffect(() => {
    latest.current = { playing, act };
  });
  useEffect(() => {
    const panel = root.current?.closest<HTMLElement>("[data-panel]");
    const onKey = (e: KeyboardEvent) => {
      const { playing, act } = latest.current;
      const field = e.target instanceof HTMLElement && e.target.matches("select, input, button");
      if (field || e.ctrlKey || e.altKey || e.metaKey || !playing?.symbols.length) return;
      const next = (way: 1 | -1) => {
        const at = SPEEDS.findIndex((s) => s >= playing.speed);
        const speed = SPEEDS[Math.max(0, Math.min(SPEEDS.length - 1, at + way))]!;
        act({ kind: "speed", speed });
      };
      if (e.key === " ") act({ kind: playing.isPlaying ? "pause" : "play" });
      else if (e.key === "ArrowRight") act({ kind: "step", seconds: e.shiftKey ? 60 : 1 });
      else if (e.key === "+") next(1);
      else if (e.key === "-") next(-1);
      else return;
      e.preventDefault();
    };
    panel?.addEventListener("keydown", onKey);
    return () => panel?.removeEventListener("keydown", onKey);
  }, []);
  return root;
}

function Transport(props: { playing: Playing; symbol: string; act: (control: Control) => void }) {
  const settings = useApp((s) => s.settings);
  const tr = (text: Text) => translate(text, settings.language);
  const { playing, symbol, act } = props;
  const { nowMs, speed, isPlaying, isLoading } = playing;
  const isHidden = playing.isBlind && !playing.truth;
  const back = tr(
    "Ferme les positions du compte du replay|Closes the positions of the replay account",
  );
  return (
    <Line fixed>
      <div className="transport">
        <button
          className="transport-play"
          aria-pressed={isPlaying}
          disabled={nowMs >= playing.toMs}
          onClick={() => act({ kind: isPlaying ? "pause" : "play" })}
        >
          {isPlaying ? `❚❚ ${tr("Pause")}` : `▶ ${tr("Lire|Play")}`}
        </button>
        <time data-loading={isLoading}>
          {isHidden ? tr("date cachée|hidden date") : formatTime(nowMs, settings, "date")}{" "}
          <b>{formatTime(nowMs, settings, "milli")}</b>
        </time>
        <span className="segments" role="group" aria-label={tr("Vitesse|Speed")}>
          {SPEEDS.map((s) => (
            <button
              key={s}
              aria-pressed={s === speed}
              onClick={() => act({ kind: "speed", speed: s })}
            >
              ×{s.toLocaleString(settings.format)}
            </button>
          ))}
        </span>
        <span className="segments" role="group" aria-label={tr("Pas à pas|Step by step")}>
          <button title={back} onClick={() => act({ kind: "seek", at: nowMs - 10 * MINUTE })}>
            −10 min
          </button>
          <button title={back} onClick={() => act({ kind: "seek", at: nowMs - MINUTE })}>
            −1 min
          </button>
          <button onClick={() => act({ kind: "step", trades: 1, symbol })}>
            {tr("+1 transaction|+1 trade")}
          </button>
          <button onClick={() => act({ kind: "step", seconds: 1 })}>+1 s</button>
          <button onClick={() => act({ kind: "step", seconds: 10 })}>+10 s</button>
          <button onClick={() => act({ kind: "step", seconds: 60 })}>+1 min</button>
        </span>
      </div>
    </Line>
  );
}

function Course(props: {
  playing: Playing;
  symbol: string;
  minutes: Minute[];
  all: boolean;
  onAll: (all: boolean) => void;
  act: (control: Control) => void;
}) {
  const settings = useApp((s) => s.settings);
  const tr = (text: Text) => translate(text, settings.language);
  const { playing, symbol, all } = props;
  const isHidden = playing.isBlind && !playing.truth;
  const digits = useStatus(
    (s) => s.status?.markets.find((m) => m.symbol === symbol)?.priceDecimals ?? 2,
  );
  const account = useAccount(replayDesk);
  const marks = (account?.executions ?? [])
    .filter((e) => e.symbol === symbol)
    .map((e) => ({ ms: e.ms, price: e.price, isBuy: e.side === "buy" }));
  return (
    <>
      <Timeline
        playing={playing}
        minutes={props.minutes}
        marks={marks}
        digits={digits}
        all={all && !isHidden}
        label={tr("Cours de la période ; un clic y mène|Price over the period; click to jump")}
        onSeek={(at) => props.act({ kind: "seek", at })}
      />
      {!isHidden && (
        <label className="check">
          <input type="checkbox" checked={all} onChange={(e) => props.onAll(e.target.checked)} />
          {tr("Montrer la suite de la période|Show the rest of the period")}
        </label>
      )}
    </>
  );
}

function Recordings(props: {
  sessions: Session[] | null;
  playing: Playing | null;
  act: (control: Control) => void;
}) {
  const settings = useApp((s) => s.settings);
  const { sessions, playing } = props;
  const days = useMemo(() => daysOf(sessions ?? []), [sessions]);
  const rows = days.map((d): Cell[] => {
    const minutes = Math.ceil((d.toMs - d.fromMs) / MINUTE);
    return [
      d.fromMs,
      formatTime(d.fromMs, settings, "minute"),
      formatTime(d.toMs, settings, "minute"),
      minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60}`,
      d.symbols.map(shortOf).join(", "),
    ];
  });
  return (
    <Put
      block={table(
        "Enregistrements : un clic ouvre le replay|Recordings: click to open a replay",
        "Jour|Day:date;Début|Start:t;Fin|End:t;Durée|Length:t;Marchés|Markets",
      )}
      data={sessions && { type: "table", rows }}
      pick={{
        on: (row) => {
          const day = days[rows.indexOf(row)];
          // Le début sert à préparer les barres et la liste des transactions.
          if (day) {
            const start = Math.min(2 * MINUTE, (day.toMs - day.fromMs) / 4);
            props.act({ kind: "open", at: day.fromMs + start });
          }
        },
        is: (row) => {
          const day = days[rows.indexOf(row)];
          return !!playing && !!day && playing.nowMs >= day.fromMs && playing.nowMs < day.toMs;
        },
      }}
    />
  );
}

function Moments(props: {
  playing: Playing;
  minutes: Minute[];
  all: boolean;
  act: (control: Control) => void;
}) {
  const settings = useApp((s) => s.settings);
  const { playing, minutes, all } = props;
  const { fromMs, toMs, nowMs } = playing;
  const fired = useFired();
  const list = useMemo((): Moment[] => {
    const during = translate("en 15 min|in 15 min", settings.language);
    const write = (v: number, kind: "move" | "volume") =>
      kind === "move"
        ? `${v > 0 ? "+" : ""}${formatNumber(v * 100, settings, 2)} % ${during}`
        : `${compact(v, settings)} $ ${during}`;
    const alerts = fired
      .filter((f) => f.ms >= fromMs && f.ms < toMs)
      .map((f) => ({ ms: f.ms, name: "Alerte|Alert", detail: f.name }));
    return [...openings(fromMs, toMs), ...strongest(minutes, write), ...alerts].sort(
      (a, b) => a.ms - b.ms,
    );
  }, [fired, fromMs, minutes, settings, toMs]);
  // Une ouverture se connaît d'avance ; le reste dirait ce qui va arriver.
  const known = list.filter((m) => all || m.ms <= nowMs || !m.detail);
  const rows = known.map((m): Cell[] => [
    `${formatTime(m.ms, settings, "day")} ${formatTime(m.ms, settings, "minute")}`,
    m.name,
    m.detail,
  ]);
  return (
    <Put
      block={table(
        "Moments : un clic mène une minute avant|Moments: click to jump one minute before",
        "Heure|Time:t;Moment;Détail|Detail:t",
      )}
      data={{ type: "table", rows }}
      pick={{
        on: (row) => {
          const moment = known[rows.indexOf(row)];
          if (moment)
            props.act({ kind: "seek", at: Math.max(fromMs + MINUTE, moment.ms - MINUTE) });
        },
        is: () => false,
      }}
    />
  );
}

export const module: PanelModule = {
  code: "REPLAY",
  aliases: ["REJOUER"],
  Panel,
  market: true,
};
