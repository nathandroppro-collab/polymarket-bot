import { useEffect, useReducer, useRef, useState } from "react";
import { commands, execute } from "./commands/run";
import { fold, score } from "./commands/search";
import { focusActivePanel } from "./dock";
import type { Dictionary } from "./i18n";
import { searchCompanies, useCompanies, type Listed } from "./companies/list";
import { COUNTRIES } from "./globe/countries";
import { areaName } from "./macro/areas";
import { parseMarketArgs } from "./market/instruments";
import { findSymbol, onLearned } from "./pairs/registry";
import { app, useApp, useT } from "./state";

interface Suggestion {
  line: string;
  label: string;
  /** Faux si la ligne attend encore un argument : Entrée complète au lieu de lancer. */
  ready: boolean;
}

function suggest(
  text: string,
  t: Dictionary,
  language: "fr" | "en",
  workspaces: string[],
  history: string[],
  companies: readonly Listed[],
) {
  const query = text.trim();
  if (!query) {
    const recent = history.slice(0, 5).map((line) => ({ line, label: t.recent, ready: true }));
    const rest = commands().filter((c) => !recent.some((r) => r.line === c.code));
    return [
      ...recent,
      ...rest.map((c) => ({ line: c.code, label: t.title[c.code], ready: !c.takesArgs })),
    ];
  }
  const words = query.split(/\s+/);
  const isNamed = (code: string, word: string) => fold(code) === fold(word);
  const isCommand = commands().some((c) => isNamed(c.code, words[0]!));
  const isMarket = (word: string) =>
    commands().some((c) => c.market && score(word, [c.code, ...c.aliases], "") >= 80);
  // « MSFT FU » propose les écrans d'entreprise de Microsoft.
  if (words.length === 2 && !isCommand) {
    const [subject] = searchCompanies(companies, words[0]!, 1);
    const wanted = commands().filter(
      (c) => c.company && score(words[1]!, [c.code, ...c.aliases], t.title[c.code]) >= 60,
    );
    if (subject && fold(subject.ticker) === fold(words[0]!) && wanted.length)
      return wanted.map((c) => ({
        line: `${subject.ticker} ${c.code}`,
        label: `${t.title[c.code]}, ${subject.name}`,
        ready: true,
      }));
  }
  // « BTC GRAPH 5m » se cherche comme « GRAPH BTC 5m », et garde sa forme. « FLOW 5m » reste le
  // footprint, bien qu'une cryptomonnaie porte ce nom.
  const isSymbol =
    words.length > 1 && findSymbol(words[0]!) !== null && (!isCommand || isMarket(words[1]!));
  const symbol = isSymbol ? words.shift()!.toUpperCase() : "";
  const [head = "", ...tail] = words;
  const args = tail.join(" ");
  const ranked: (Suggestion & { rank: number })[] = [];
  for (const c of commands()) {
    const rank = score(head, [c.code, ...c.aliases], t.title[c.code]);
    if (rank === 0 || (symbol && !c.market)) continue;
    // Le code exact d'une fonction passe avant une cryptomonnaie du même nom.
    const order = isNamed(c.code, head) ? 103 : rank;
    if (c.market && (symbol || args)) {
      if (parseMarketArgs(`${symbol} ${args}`) && (rank === 100 || !args))
        ranked.push({
          line: [symbol, c.code, args].filter(Boolean).join(" "),
          label: t.title[c.code],
          ready: true,
          rank: order,
        });
      continue;
    }
    if (args && c.country && rank === 100) {
      for (const { code } of COUNTRIES) {
        const name = areaName(code, language);
        const match = score(args, [code], name);
        if (match)
          ranked.push({
            line: `${c.code} ${name}`,
            label: t.title[c.code],
            ready: true,
            rank: match,
          });
      }
      continue;
    }
    if (args && c.company && rank === 100) {
      for (const found of searchCompanies(companies, args, 8))
        ranked.push({
          line: `${c.code} ${found.ticker}`,
          label: found.name,
          ready: true,
          rank: fold(found.ticker) === fold(args) ? 100 : 60,
        });
      continue;
    }
    if (args && !(c.takesArgs && rank === 100)) continue;
    ranked.push({
      line: args ? `${c.code} ${args}` : c.code,
      label: t.title[c.code],
      ready: !c.takesArgs || args !== "",
      rank: order,
    });
    if (c.code === "ESPACE" && rank >= 80) {
      for (const name of workspaces) {
        const match = score(args, [name], name);
        const line = `ESPACE ${name}`;
        if (match && !ranked.some((r) => r.line === line))
          ranked.push({ line, label: t.ws.open, ready: true, rank: rank - 1 });
      }
    }
  }
  if (!symbol && !args && findSymbol(head))
    for (const c of commands().filter((x) => x.market))
      ranked.push({
        line: `${head.toUpperCase()} ${c.code}`,
        label: t.title[c.code],
        ready: true,
        rank: c.code === "GRAPH" ? 102 : 101,
      });
  // Une société sans marché dans Orvane a quand même des comptes : « KO », « coca ».
  if (!symbol && !args && head.length > 1)
    for (const found of searchCompanies(companies, head, 4))
      ranked.push({
        line: `FUND ${found.ticker}`,
        label: found.name,
        ready: true,
        rank: fold(found.ticker) === fold(head) ? 99 : 30,
      });
  return ranked.sort((a, b) => b.rank - a.rank);
}

export function CommandBar({ initial }: { initial: string }) {
  const t = useT();
  const workspaces = useApp((s) => s.workspaces);
  const { history, language } = useApp((s) => s.settings);
  const [text, setText] = useState(initial);
  const [index, setIndex] = useState(0);
  const [message, setMessage] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const running = useRef(false);

  // Les noms des paires peuvent arriver pendant la frappe : les propositions se refont alors.
  const [, relearn] = useReducer((n: number) => n + 1, 0);
  useEffect(() => onLearned(relearn), []);

  const companies = useCompanies();

  const items: Suggestion[] = suggest(
    text,
    t,
    language,
    workspaces.map((w) => w.name),
    history,
    companies,
  );
  const current = items[index];

  useEffect(() => input.current?.focus(), []);
  useEffect(() => {
    document.getElementById(`cmd-${index}`)?.scrollIntoView({ block: "nearest" });
  }, [index]);

  const close = () => {
    app.set({ commandText: null });
    // Le panneau reprend le focus une fois la barre retirée.
    requestAnimationFrame(focusActivePanel);
  };
  const edit = (value: string) => {
    setText(value);
    setIndex(0);
    setMessage(null);
  };
  const run = async (item: Suggestion | undefined) => {
    if (item && !item.ready) {
      edit(`${item.line} `);
      return;
    }
    if (running.current) return;
    running.current = true;
    const problem = await execute(item?.line ?? text);
    running.current = false;
    if (problem) setMessage(problem);
    else close();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") close();
    else if (e.key === "ArrowDown") setIndex((i) => Math.min(i + 1, items.length - 1));
    else if (e.key === "ArrowUp") setIndex((i) => Math.max(i - 1, 0));
    else if (e.key === "Tab") {
      if (current) edit(current.ready ? current.line : `${current.line} `);
    } else if (e.key === "Enter") void run(current);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div className="veil" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="command" role="dialog" aria-label={t.command}>
        <input
          ref={input}
          value={text}
          onChange={(e) => edit(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={t.commandPlaceholder}
          aria-label={t.command}
          role="combobox"
          aria-expanded={items.length > 0}
          aria-controls="cmd-list"
          aria-activedescendant={current ? `cmd-${index}` : undefined}
          autoComplete="off"
          spellCheck={false}
        />
        {message && (
          <p className="command-message" role="alert">
            {message}
          </p>
        )}
        <ul id="cmd-list" role="listbox" aria-label={t.command}>
          {items.map((item, i) => (
            <li
              key={item.line}
              id={`cmd-${i}`}
              role="option"
              aria-selected={i === index}
              onMouseMove={() => setIndex(i)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => void run(item)}
            >
              <b>
                {item.line}
                {!item.ready && <i> &lt;{t.argName}&gt;</i>}
              </b>
              <span>{item.label}</span>
            </li>
          ))}
        </ul>
        <p className="command-hint">{t.commandHint}</p>
      </div>
    </div>
  );
}
