import { useEffect, useState } from "react";
import { updatePanel } from "../dock";
import { formatTime } from "../format";
import { errorText } from "../i18n";
import { Frame } from "../macro/Frame";
import { parseParams } from "../market/instruments";
import type { PanelModule, PanelProps } from "../modules";
import { LinkPick } from "../pairs/Frame";
import { shortOf } from "../pairs/registry";
import { SymbolPick } from "../pairs/SymbolPick";
import { facts, plot, table, tr as translate, type Cell, type Text } from "../screens/model";
import { Line, Put, Section } from "../screens/Screen";
import { useApp, useT } from "../state";
import { deskOf, useAccount, type Account } from "../trading/desk";
import { useGate } from "../trading/Gate";
import { Orders, Positions } from "../trading/Lists";
import {
  ENDS,
  KINDS,
  LOCKS,
  multipleOf,
  originText,
  SIDES,
  type Action,
  type Entry,
} from "../trading/model";
import { OrderForm } from "../trading/OrderForm";
import { loadPrefs } from "../trading/prefs";
import { Rules } from "../trading/Rules";

const TABS: Text[] = [
  "Ordres|Orders",
  "Trades finis|Closed trades",
  "Exécutions|Fills",
  "Journal d'audit|Audit log",
  "Réglages|Settings",
];
const NOTE: Text =
  "Compte simulé : aucun ordre ne part vers une bourse. Les ordres s'exécutent contre le vrai carnet, avec délai, file d'attente et frais. Le compte vit dans le moteur, même si cet écran est fermé.|Simulated account: no order goes to an exchange. Orders fill against the real book, with delay, queue and fees. The account lives in the engine, even with this screen closed.";

/** Ligne du journal d'audit, en clair. */
const CODES: Record<string, Text> = {
  sent: "Ordre envoyé|Order sent",
  refused: "Demande refusée|Request refused",
  triggered: "Stop touché|Stop hit",
  filled: "Exécution|Fill",
  exit: "Sortie posée|Exit placed",
  ended: "Ordre terminé|Order ended",
  changed: "Ordre modifié|Order changed",
  locked: "Compte bloqué|Account locked",
  unlocked: "Compte débloqué|Account unlocked",
  settings: "Réglages changés|Settings changed",
  reset: "Compte remis à zéro|Account reset",
  reconciled: "Coupure reconstituée d'après les barres|Cut rebuilt from bars",
  funding: "Financement|Funding",
  interest: "Intérêts|Interest",
  algo: "Algorithme lancé|Algorithm started",
};

function Panel({ id, params: raw }: PanelProps) {
  const t = useT();
  const settings = useApp((s) => s.settings);
  const { language } = settings;
  const tr = (text: Text) => translate(text, language);
  const params = parseParams(raw);
  const account = useAccount(deskOf(params.symbol));
  const gate = useGate(account);
  const [tab, setTab] = useState(0);
  useEffect(loadPrefs, []);
  return (
    <Frame
      desk={{ id, params: { tab }, change: (c) => setTab(c.tab), tr }}
      tabs={TABS}
      note={NOTE}
      sources={[]}
      needed={[]}
      controls={
        <>
          <SymbolPick
            label={t.market.symbol}
            value={params.symbol}
            onChange={(symbol) => updatePanel(id, { symbol })}
            replay
          />
          <LinkPick value={params.link} onChange={(link) => updatePanel(id, { link })} />
          {account && <Panic account={account} />}
        </>
      }
      {...gate}
    >
      {account && (
        <>
          <Summary account={account} />
          {tab === 0 ? (
            <Line stack>
              <Section title={`${tr("Ordre|Order")}, ${shortOf(params.symbol)}`} width={0}>
                <OrderForm key={params.symbol} symbol={params.symbol} account={account} />
              </Section>
              <div className="column wide">
                <Section title={`Positions, ${account.positions.length}`}>
                  <Positions account={account} onPick={(symbol) => updatePanel(id, { symbol })} />
                </Section>
                <Section
                  title={`${tr("Ordres en cours|Working orders")}, ${account.orders.length}`}
                >
                  <Orders account={account} />
                </Section>
              </div>
            </Line>
          ) : tab === 1 ? (
            <Rounds account={account} />
          ) : tab === 2 ? (
            <Fills account={account} />
          ) : tab === 3 ? (
            <Audit entries={account.entries} />
          ) : (
            <Rules account={account} />
          )}
        </>
      )}
    </Frame>
  );
}

function Panic({ account }: { account: Account }) {
  const t = useT();
  const language = useApp((s) => s.settings.language);
  const [refused, setRefused] = useState<string | null>(null);
  const act = (action: Action) => {
    setRefused(null);
    account.desk.act(action).catch((e: unknown) => setRefused(errorText(t, e)));
  };
  return (
    <>
      {account.lock && (
        <button onClick={() => act({ kind: "unlock" })}>
          {translate("Débloquer le compte|Unlock the account", language)}
        </button>
      )}
      <button
        className="panic"
        title={translate(
          "Annule tous les ordres, ferme toutes les positions, et bloque le compte|Cancels every order, closes every position, and locks the account",
          language,
        )}
        onClick={() => act({ kind: "panic" })}
      >
        {translate("ARRÊT D'URGENCE|EMERGENCY STOP", language)}
      </button>
      {refused && <span className="bad">{refused}</span>}
    </>
  );
}

function Summary({ account }: { account: Account }) {
  const settings = useApp((s) => s.settings);
  const { language } = settings;
  const { equity, open, day, exposure, lock, settings: rules } = account;
  const left = Math.max(0, rules.limits.dailyLoss + Math.min(0, day));
  return (
    <>
      {lock && (
        <Line fixed>
          <p className="locked" role="status">
            <strong>{translate(LOCKS[lock.code] ?? lock.code, language)}</strong>{" "}
            {translate(
              "Nouveaux ordres refusés ; fermer une position reste possible.|New orders are refused; closing a position is still possible.",
              language,
            )}
            {lock.untilMs !== null &&
              ` ${translate("Jusqu'à|Until", language)} ${formatTime(lock.untilMs, settings, "minute")}.`}
          </p>
        </Line>
      )}
      <Line fixed>
        <Put
          block={facts(
            account.desk.isReplayed
              ? "Compte du replay|Replay account"
              : "Compte simulé|Simulated account",
            "Valeur, $|Value, $:n2;Résultat du jour, $|Day result, $:c2;Gain latent, $|Open gain, $:c2;Depuis le départ, %|Since the start, %:p2;Exposition, $|Exposure, $:n0;Exposition permise|Allowed exposure:part;Perte du jour restante, $|Daily loss left, $:n0",
          )}
          data={{
            type: "facts",
            values: [
              equity,
              day,
              open,
              (equity / rules.capital - 1) * 100,
              exposure,
              Math.min(1, exposure / Math.max(1, rules.limits.exposure * equity)),
              left,
            ],
          }}
        />
      </Line>
    </>
  );
}

function Rounds({ account }: { account: Account }) {
  const settings = useApp((s) => s.settings);
  const { rounds, settings: rules } = account;
  const total = rounds.map((_, i) => rounds.slice(0, i + 1).reduce((n, r) => n + r.result, 0));
  const won = rounds.filter((r) => r.result > 0);
  const lost = rounds.filter((r) => r.result <= 0);
  const sum = (list: typeof rounds) => list.reduce((n, r) => n + r.result, 0);
  const when = (ms: number) =>
    `${formatTime(ms, settings, "day")} ${formatTime(ms, settings, "minute")}`;
  return (
    <>
      <Line fixed>
        <Put
          block={facts(
            "Trades finis|Closed trades",
            "Trades:n0;Résultat, $|Result, $:c2;Gagnants|Winners:part;Gain moyen, $|Average win, $:n2;Perte moyenne, $|Average loss, $:n2;Facteur de profit|Profit factor:n2;Frais payés, $|Fees paid, $:n2",
          )}
          data={{
            type: "facts",
            values: [
              rounds.length,
              sum(rounds),
              rounds.length ? won.length / rounds.length : null,
              won.length ? sum(won) / won.length : null,
              lost.length ? -sum(lost) / lost.length : null,
              lost.length && sum(lost) ? -sum(won) / sum(lost) : null,
              rounds.reduce((n, r) => n + r.fees, 0),
            ],
          }}
        />
      </Line>
      <Line weight={2}>
        <Put
          block={plot("Résultat cumulé, $|Cumulative result, $", "Résultat|Result", {
            style: "area",
            digits: 2,
          })}
          data={{
            type: "plot",
            x: ["0", ...rounds.map((r) => when(r.closedMs))],
            values: [[0, ...total]],
          }}
        />
      </Line>
      <Line weight={3}>
        <Put
          block={table(
            "Chaque trade|Each trade",
            "Fermé|Closed:t;Marché|Market;Sens|Side;Quantité|Quantity:t;Entrée|Entry:t;Sortie|Exit:t;Résultat, $|Result, $:c2;R:c2;Pire moment, %|Worst point, %:p2;Meilleur, %|Best, %:p2;Frais, $|Fees, $:n2;Portage, $|Carry, $:n2;Durée|Length:t;Note",
          )}
          data={{
            type: "table",
            rows: [...rounds].reverse().map((r): Cell[] => {
              const way = r.long ? 1 : -1;
              const from = (v: number) => way * (v / r.entry - 1) * 100;
              const digits = r.entry < 1 ? 6 : r.entry < 100 ? 4 : 2;
              const plain = (v: number, d: number) =>
                v.toLocaleString(settings.format, { maximumFractionDigits: d });
              const minutes = Math.round((r.closedMs - r.openedMs) / 60_000);
              return [
                when(r.closedMs),
                shortOf(r.symbol),
                r.long ? SIDES.buy : SIDES.sell,
                plain(r.qty, 6),
                plain(r.entry, digits),
                plain(r.exit, digits),
                r.result,
                multipleOf(r),
                from(r.worst),
                from(r.best),
                r.fees,
                r.carry,
                minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60}`,
                r.estimated ? "ESTIMÉ|ESTIMATED" : "",
              ];
            }),
          }}
        />
      </Line>
      {!rounds.length && (
        <Line fixed>
          <p className="prose dim">
            {translate(
              `Capital de départ : ${rules.capital} $. Les trades fermés s'ajoutent ici.|Starting capital: $${rules.capital}. Closed trades are added here.`,
              settings.language,
            )}
          </p>
        </Line>
      )}
    </>
  );
}

function Fills({ account }: { account: Account }) {
  const settings = useApp((s) => s.settings);
  const when = (ms: number) =>
    `${formatTime(ms, settings, "day")} ${formatTime(ms, settings, "milli")}`;
  const plain = (v: number | null) =>
    v === null ? null : v.toLocaleString(settings.format, { maximumFractionDigits: 6 });
  return (
    <Line stack>
      <Put
        width={2}
        block={table(
          "Exécutions|Fills",
          "Heure|Time:t;Marché|Market;Sens|Side;Quantité|Quantity:t;Prix|Price:t;Frais, $|Fees, $:n4;Au repos|Resting",
        )}
        data={{
          type: "table",
          rows: [...account.executions]
            .reverse()
            .map((e): Cell[] => [
              when(e.ms),
              shortOf(e.symbol),
              SIDES[e.side],
              plain(e.qty),
              plain(e.price),
              e.fee,
              `${translate(e.maker ? "oui|yes" : "non|no", settings.language)}${e.estimated ? ` · ${translate("ESTIMÉ|ESTIMATED", settings.language)}` : ""}`,
            ]),
        }}
      />
      <Put
        width={3}
        block={table(
          "Ordres terminés|Ended orders",
          "Fin|End:t;Marché|Market;Sens|Side;Type;Origine|Origin;Demandé|Asked:t;Exécuté|Filled:t;Prix moyen|Average price:t;Issue|Outcome",
        )}
        data={{
          type: "table",
          rows: [...account.finished]
            .reverse()
            .map((o): Cell[] => [
              when(o.doneMs),
              shortOf(o.symbol),
              SIDES[o.side],
              KINDS[o.kind],
              originText(o.origin),
              plain(o.qty),
              plain(o.filled),
              plain(o.average),
              ENDS[o.end],
            ]),
        }}
      />
    </Line>
  );
}

function Audit({ entries }: { entries: Entry[] }) {
  const t = useT();
  const settings = useApp((s) => s.settings);
  const { language } = settings;
  const plain = (v: number, d = 6) =>
    v.toLocaleString(settings.format, { maximumFractionDigits: d });
  const more = (e: Entry): string => {
    const { detail, amount } = e;
    if (e.code === "refused") return detail ? (t.errors[detail] ?? detail) : "";
    if (e.code === "locked") return translate(LOCKS[detail ?? ""] ?? detail ?? "", language);
    if (e.code === "ended") return translate(ENDS[detail as keyof typeof ENDS], language);
    if (e.code === "filled" && amount !== undefined)
      return `${translate("frais|fees", language)} ${plain(amount, 4)} $`;
    if (e.code === "reconciled" && amount !== undefined)
      return `${plain(amount / 60, 1)} min, ${e.qty ?? 0} ${translate("exécution(s)|fill(s)", language)}`;
    if (amount !== undefined) return `${plain(amount, 4)} $`;
    return e.code === "algo" && detail ? `Algo ${detail}` : "";
  };
  return (
    <Line>
      <Put
        block={table(
          "Tout ce que le compte a fait|Everything the account did",
          "Heure|Time:t;Événement|Event;Ordre|Order:t;Marché|Market;Quantité|Quantity:t;Prix|Price:t;Détail|Detail:cut@0",
        )}
        data={{
          type: "table",
          rows: [...entries]
            .reverse()
            .map((e): Cell[] => [
              `${formatTime(e.ms, settings, "day")} ${formatTime(e.ms, settings, "milli")}`,
              CODES[e.code] ?? e.code,
              e.order ? `#${e.order}` : "",
              e.symbol ? shortOf(e.symbol) : "",
              e.qty === undefined || e.code === "reconciled" ? "" : plain(e.qty),
              e.price === undefined ? "" : plain(e.price),
              more(e),
            ]),
        }}
      />
    </Line>
  );
}

export const module: PanelModule = {
  code: "TICKET",
  aliases: ["ORDRE", "TRADE", "COMPTE"],
  Panel,
  market: true,
};
