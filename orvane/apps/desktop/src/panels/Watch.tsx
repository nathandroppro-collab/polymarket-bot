import { useState } from "react";
import { showPair } from "../dock";
import { useDesk } from "../macro/Frame";
import { LINKS } from "../market/instruments";
import type { PanelModule, PanelProps } from "../modules";
import { activity, dayPlace, moveOf, priceCell, sparkCell } from "../pairs/cells";
import { Details } from "../pairs/Details";
import { LinkPick, PairFrame } from "../pairs/Frame";
import { rsi } from "../pairs/stats";
import { SymbolPick } from "../pairs/SymbolPick";
import type { Row } from "../pairs/assets";
import { MOST_LISTS, MOST_SYMBOLS, type Watch } from "../pairs/lists";
import { useUniverse } from "../pairs/universe";
import { venuesOf } from "../pairs/venue";
import { useWatch } from "../pairs/watched";
import { table, type Cell } from "../screens/model";
import { Line, Put } from "../screens/Screen";

const NORMAL = { tab: 0, chosen: "BTCUSDT", link: 1 };
const NOTE =
  "Un clic montre la ligne dans les panneaux du groupe choisi. Les jetons d'actions de Binance (bStocks) et les contrats perpétuels d'OKX et d'Hyperliquid suivent jour et nuit ce qu'ils cotent ; ce ne sont pas les marchés officiels.|A click shows the line in the panels of the chosen group. Binance share tokens (bStocks) and the perpetual contracts of OKX and Hyperliquid follow what they quote day and night; they are not the official markets.";

/** Choix, création, renommage et suppression des listes. */
function Lists({
  watch,
  save,
  tr,
}: {
  watch: Watch;
  save: (w: Watch) => void;
  tr: (t: string) => string;
}) {
  const [editing, setEditing] = useState<{ text: string; index: number | null } | null>(null);
  const [asked, setAsked] = useState(false);
  const { lists, current } = watch;
  const confirm = () => {
    const name = editing?.text.trim();
    setEditing(null);
    if (!name || !editing) return;
    if (editing.index === null)
      save({ lists: [...lists, { name, symbols: [] }], current: lists.length });
    else save({ ...watch, lists: lists.map((l, i) => (i === editing.index ? { ...l, name } : l)) });
  };
  if (editing)
    return (
      <input
        autoFocus
        className="short"
        value={editing.text}
        maxLength={40}
        aria-label={tr("Nom de la liste|List name")}
        placeholder={tr("Nom de la liste|List name")}
        onChange={(e) => setEditing({ ...editing, text: e.target.value })}
        onBlur={confirm}
        onKeyDown={(e) => {
          if (e.key === "Enter") confirm();
          else if (e.key === "Escape") setEditing(null);
        }}
      />
    );
  return (
    <>
      <span className="segments" role="group" aria-label={tr("Listes|Lists")}>
        {lists.map((l, i) => (
          <button
            key={i}
            aria-pressed={i === current}
            title={tr("Double-clic pour renommer|Double-click to rename")}
            onClick={() => {
              setAsked(false);
              save({ ...watch, current: i });
            }}
            onDoubleClick={() => setEditing({ text: l.name, index: i })}
          >
            {l.name}
          </button>
        ))}
        {lists.length < MOST_LISTS && (
          <button
            aria-label={tr("Nouvelle liste|New list")}
            title={tr("Nouvelle liste|New list")}
            onClick={() => setEditing({ text: "", index: null })}
          >
            +
          </button>
        )}
      </span>
      {lists.length > 1 && (
        <button
          className="toggle"
          onClick={() => {
            if (!asked) {
              setAsked(true);
              return;
            }
            setAsked(false);
            save({
              lists: lists.filter((_, i) => i !== current),
              current: Math.max(0, current - 1),
            });
          }}
          onBlur={() => setAsked(false)}
        >
          {tr(
            asked ? "Confirmer la suppression|Confirm deletion" : "Supprimer la liste|Delete list",
          )}
        </button>
      )}
    </>
  );
}

function WatchPanel(props: PanelProps) {
  const desk = useDesk(props, NORMAL, { link: LINKS });
  const { params, change: set, tr } = desk;
  const [watch, save] = useWatch();
  const list = watch?.lists[watch.current];
  const universe = useUniverse(venuesOf(list?.symbols ?? []));
  const bySymbol = new Map(universe.rows.map((r) => [r.asset.symbol, r]));
  const rows = (list?.symbols ?? []).flatMap((s) => bySymbol.get(s) ?? []);
  // Une paire suivie puis retirée de la cote reste nommée, sans cours.
  const lost = (list?.symbols ?? []).filter((s) => !bySymbol.has(s));
  const chosen: Row | undefined = bySymbol.get(params.chosen) ?? rows[0];
  return (
    <PairFrame
      desk={desk}
      universe={universe}
      history={false}
      shows={["tracks", "coins"]}
      note={NOTE}
      controls={
        watch &&
        list && (
          <>
            <Lists watch={watch} save={save} tr={tr} />
            <SymbolPick
              stay
              label={tr("Ajouter une paire|Add a pair")}
              text={tr("+ Ajouter une paire|+ Add a pair")}
              value=""
              onChange={(symbol) => {
                if (list.symbols.includes(symbol) || list.symbols.length >= MOST_SYMBOLS) return;
                save({
                  ...watch,
                  lists: watch.lists.map((l, i) =>
                    i === watch.current ? { ...l, symbols: [...l.symbols, symbol] } : l,
                  ),
                });
              }}
            />
            <LinkPick value={params.link} onChange={(link) => set({ link })} />
          </>
        )
      }
    >
      <Line>
        <Put
          width={8}
          block={table(
            list?.name ?? "Liste de surveillance|Watchlist",
            "Paire|Pair;Nom|Name:cut@11;Cours|Price:price;24 h:p2;7 j|7d:p1;30 j|30d:p1;Un an|1y:p1;Échangé|Traded:amount;Activité|Activity:n1;Jour|Day:part;RSI:n0;30 jours|30 days:spark",
          )}
          data={{
            type: "table",
            rows: [
              ...rows.map((r): Cell[] => [
                r.asset.code,
                r.asset.name,
                priceCell(r),
                moveOf(r, 1),
                moveOf(r, 7),
                moveOf(r, 30),
                moveOf(r, 365),
                r.quote.volume,
                activity(r),
                dayPlace(r),
                r.base && rsi(r.base, r.quote.last),
                sparkCell(r),
                r.asset.symbol,
              ]),
              ...lost.map((s): Cell[] => [
                s,
                "Plus en cotation|No longer listed",
                ...Array.from({ length: 10 }, () => null),
                s,
              ]),
            ],
          }}
          pick={{
            is: (r) => r.at(-1) === chosen?.asset.symbol,
            on: (r) => {
              const symbol = r.at(-1) as string;
              set({ chosen: symbol });
              if (bySymbol.has(symbol)) showPair(symbol, params.link);
            },
          }}
        />
        <div className="column aside" style={{ flexGrow: 5 }}>
          {chosen && <Details row={chosen} />}
        </div>
      </Line>
    </PairFrame>
  );
}

export const modules: PanelModule[] = [
  { code: "LISTE", aliases: ["WATCH", "WATCHLIST"], Panel: WatchPanel, flush: true },
];
