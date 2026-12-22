import { useEffect, useMemo, useRef, useState } from "react";
import { isOpen, local, nextChange, VENUES } from "../calc/tools";
import { saveParams } from "../dock";
import { BY_CODE, bankOf, COUNTRIES, countryName, currencyName } from "../globe/countries";
import { GlobeView, type Hover, type Scene } from "../globe/GlobeView";
import { FunctionButton } from "../Menu";
import { GROUPS, type GroupId } from "../groups";
import { MODULES, type ModuleCode, type PanelProps } from "../modules";
import { useSize } from "../screens/size";
import { useTr } from "../screens/useTr";
import { useApp, useT } from "../state";

const IDS = Object.keys(GROUPS) as GroupId[];
/** Fonctions utiles pour étudier un pays, dans l'ordre de lecture. */
const ABOUT_COUNTRY: ModuleCode[] = [
  "PAYS",
  "MACRO",
  "INFLATION",
  "EMPLOI",
  "COMMERCE",
  "BANQUES",
  "TAUX",
  "SOUVERAINS",
  "CAL",
  "INDICES",
  "FX",
  "HORLOGE",
];
interface Params {
  venues: boolean;
  night: boolean;
  names: boolean;
  spin: boolean;
}
const LAYERS = ["venues", "night", "names", "spin"] as const;
function parse(raw: unknown): Params {
  const given = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const read = (key: string, normal: boolean) =>
    typeof given[key] === "boolean" ? given[key] : normal;
  return {
    venues: read("venues", true),
    night: read("night", true),
    names: read("names", true),
    spin: read("spin", false),
  };
}
type Choice = { kind: "country"; code: string } | { kind: "group"; id: GroupId } | null;

const clock = (minute: number) =>
  `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;

function useMinute(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(id);
  }, []);
  return Math.floor(now / 60_000) * 60_000;
}

function Venues(props: { now: number; country?: string; onPick?: (code: string) => void }) {
  const tr = useTr();
  const { now, country, onPick } = props;
  const rows = useMemo(
    () =>
      VENUES.filter((v) => !country || v.country === country)
        .map((v) => ({
          v,
          open: isOpen(v, now),
          minute: local(now, v.zone).minute,
          left: Math.round((nextChange(v, now) - now) / 60_000),
        }))
        .sort((a, b) => Number(b.open) - Number(a.open) || a.left - b.left),
    [now, country],
  );
  const wait = (m: number) =>
    m >= 1440 ? `${Math.floor(m / 1440)} ${tr("j|d")} ${Math.floor((m % 1440) / 60)} h` : clock(m);
  if (!rows.length) return null;
  return (
    <ul className="venues">
      {rows.map(({ v, open, minute, left }) => (
        <li key={v.name} data-open={open}>
          <button onClick={() => onPick?.(v.country)} disabled={!onPick}>
            <i className="lamp" aria-hidden="true" />
            <span>{tr(v.name)}</span>
            <b>{clock(minute)}</b>
            <small>
              {open ? tr("ferme dans|closes in") : tr("ouvre dans|opens in")} {wait(left)}
            </small>
          </button>
        </li>
      ))}
    </ul>
  );
}

function Card(props: {
  choice: Choice;
  now: number;
  onPick: (code: string) => void;
  onClose: () => void;
}) {
  const t = useT();
  const tr = useTr();
  const language = useApp((s) => s.settings.language);
  const { choice, now, onPick, onClose } = props;
  if (!choice)
    return (
      <aside className="globe-card">
        <h3>{tr("Places boursières|Stock exchanges")}</h3>
        <Venues now={now} onPick={onPick} />
        <p className="dim">
          {tr("Horaires habituels, jours fériés non comptés.|Usual hours, holidays not counted.")}
        </p>
      </aside>
    );
  const close = (
    <button aria-label={tr("Fermer la fiche|Close card")} onClick={onClose}>
      ×
    </button>
  );
  if (choice.kind === "group")
    return (
      <aside className="globe-card">
        <h3>
          {t.menu.groups[choice.id]}
          {close}
        </h3>
        <div className="menu-list functions">
          {GROUPS[choice.id].map((code) => (
            <FunctionButton key={code} code={code} />
          ))}
        </div>
      </aside>
    );
  const country = BY_CODE.get(choice.code);
  const bank = bankOf(choice.code);
  return (
    <aside className="globe-card">
      <h3>
        {countryName(choice.code, language)}
        {close}
      </h3>
      {country && (
        <dl>
          <div>
            <dt>{tr("Heure locale|Local time")}</dt>
            <dd>{clock(local(now, country.zone).minute)}</dd>
          </div>
          <div>
            <dt>{tr("Monnaie|Currency")}</dt>
            <dd>
              {currencyName(country.currency, language)} ({country.currency})
            </dd>
          </div>
          {bank && (
            <div>
              <dt>{tr("Banque centrale|Central bank")}</dt>
              <dd>{tr(bank)}</dd>
            </div>
          )}
        </dl>
      )}
      <Venues now={now} country={choice.code} />
      <div className="menu-list functions">
        {ABOUT_COUNTRY.map((code) => (
          <FunctionButton key={code} code={code} />
        ))}
      </div>
    </aside>
  );
}

const CARD = 250;
/** Place du disque et des rubriques. Trop petit, le panneau range les rubriques sur une ligne. */
function layout(width: number, height: number) {
  const ring = width >= 760 && height >= 420;
  const room = width - (width >= 560 ? CARD : 0);
  const radius = ring
    ? Math.min(height / 2 - 54, room / 2 - 150)
    : Math.min(height / 2 - 14, room / 2 - 14);
  return { ring, card: width >= 560, x: room / 2, y: height / 2, radius: Math.max(0, radius) };
}

function Globe({ id, params: raw }: PanelProps) {
  const t = useT();
  const tr = useTr();
  const params = useMemo(() => parse(raw), [raw]);
  const language = useApp((s) => s.settings.language);
  const { ref, width, height } = useSize<HTMLDivElement>();
  const [view, setView] = useState<GlobeView | null>(null);
  const [choice, setChoice] = useState<Choice>(null);
  const [hover, setHover] = useState<Hover | null>(null);
  const [wanted, setWanted] = useState("");
  const now = useMinute();
  const selected = choice?.kind === "country" ? choice.code : null;
  const { venues, night, names, spin } = params;
  const scene = useMemo(
    (): Scene => ({ selected, venues, night, names, spin, levels: null }),
    [selected, venues, night, names, spin],
  );
  const first = useRef(scene);
  useEffect(() => {
    const v = new GlobeView(ref.current!, first.current, {
      hover: setHover,
      pick: (code) => setChoice(code ? { kind: "country", code } : null),
    });
    setView(v);
    return () => v.dispose();
  }, [ref]);
  useEffect(() => view?.show(scene), [view, scene]);
  const place = useMemo(() => layout(width, height), [width, height]);
  useEffect(() => {
    if (width > 0) view?.place(width, height, place);
  }, [view, width, height, place]);

  const go = (code: string) => {
    setChoice({ kind: "country", code });
    view?.fly(code);
  };
  const countries = useMemo(
    () =>
      COUNTRIES.map((c) => ({ code: c.code, name: countryName(c.code, language) })).sort((a, b) =>
        a.name.localeCompare(b.name, language),
      ),
    [language],
  );
  const search = (text: string) => {
    setWanted(text);
    const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
    const found = countries.find((c) => plain(c.name) === plain(text.trim()));
    if (found) {
      go(found.code);
      setWanted("");
    }
  };
  const groups = IDS.map((group, i) => {
    const codes = GROUPS[group];
    const ready = codes.filter((c) => !MODULES.find((m) => m.code === c)?.waiting).length;
    const angle = ((i / IDS.length) * 360 - 90) * (Math.PI / 180);
    const [dx, dy] = [Math.cos(angle), Math.sin(angle)];
    const [x, y] = [place.x + (place.radius + 30) * dx, place.y + (place.radius + 26) * dy];
    const across = Math.abs(dx) < 0.25 ? -50 : dx > 0 ? 0 : -100;
    return (
      <button
        key={group}
        aria-pressed={choice?.kind === "group" && choice.id === group}
        onClick={() => setChoice({ kind: "group", id: group })}
        style={
          place.ring ? { left: x, top: y, transform: `translate(${across}%, -50%)` } : undefined
        }
      >
        {t.menu.groups[group]}{" "}
        <small>
          {ready}/{codes.length}
        </small>
      </button>
    );
  });
  return (
    <div className="screen">
      <div className="tools">
        <input
          list={`${id}-pays`}
          value={wanted}
          placeholder={tr("Aller à un pays|Go to a country")}
          aria-label={tr("Aller à un pays|Go to a country")}
          onChange={(e) => search(e.target.value)}
        />
        <datalist id={`${id}-pays`}>
          {countries.map((c) => (
            <option key={c.code} value={c.name} />
          ))}
        </datalist>
        {LAYERS.map((key) => (
          <button
            key={key}
            className="toggle"
            aria-pressed={params[key]}
            onClick={() => saveParams(id, { ...params, [key]: !params[key] })}
          >
            {tr(LAYER_NAMES[key])}
          </button>
        ))}
        <span className="zoom">
          <button aria-label={tr("Agrandir|Zoom in")} onClick={() => view?.scaleBy(1.4)}>
            +
          </button>
          <button aria-label={tr("Réduire|Zoom out")} onClick={() => view?.scaleBy(1 / 1.4)}>
            −
          </button>
        </span>
      </div>
      {!place.ring && <div className="rubrics row">{groups}</div>}
      <div
        className="globe"
        ref={ref}
        tabIndex={0}
        role="application"
        aria-label={tr(
          "Globe : flèches pour tourner, + et − pour agrandir, Entrée pour choisir le pays du centre|Globe: arrows to turn, + and − to zoom, Enter to pick the centre country",
        )}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget || !view || e.ctrlKey || e.altKey || e.metaKey) return;
          const turn = {
            ArrowLeft: [8, 0],
            ArrowRight: [-8, 0],
            ArrowUp: [0, -8],
            ArrowDown: [0, 8],
          }[e.key] as [number, number] | undefined;
          if (turn) view.turn(...turn);
          else if (e.key === "+" || e.key === "=") view.scaleBy(1.25);
          else if (e.key === "-") view.scaleBy(0.8);
          else if (e.key === "Escape") setChoice(null);
          else if (e.key === "Enter") {
            const code = view.middle();
            if (code) setChoice({ kind: "country", code });
          } else return;
          e.preventDefault();
        }}
      >
        {place.ring && <div className="rubrics">{groups}</div>}
        {hover?.code && (
          <div className="tip" style={{ left: hover.x + 14, top: hover.y + 10 }}>
            <b>{hover.venue ? tr(hover.venue.name) : countryName(hover.code, language)}</b>
            <span>
              {clock(
                local(now, hover.venue?.zone ?? BY_CODE.get(hover.code)?.zone ?? "UTC").minute,
              )}
              {hover.venue &&
                ` · ${isOpen(hover.venue, now) ? tr("ouverte|open") : tr("fermée|closed")}`}
            </span>
          </div>
        )}
        {place.card && (
          <Card choice={choice} now={now} onPick={go} onClose={() => setChoice(null)} />
        )}
      </div>
    </div>
  );
}
const LAYER_NAMES = {
  venues: "Bourses|Exchanges",
  night: "Jour et nuit|Day and night",
  names: "Noms|Names",
  spin: "Rotation",
};

export const module = {
  code: "GLOBE" as const,
  aliases: ["EARTH", "TERRE"],
  Panel: Globe,
  flush: true as const,
};
