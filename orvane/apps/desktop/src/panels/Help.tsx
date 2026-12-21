import { commands } from "../commands/run";
import type { PanelModule } from "../modules";
import { ACTIONS, comboFor, displayCombo } from "../shortcuts";
import { useApp, useT } from "../state";

function Panel() {
  const t = useT();
  const shortcuts = useApp((s) => s.settings.shortcuts);
  return (
    <>
      <p>{t.help.intro}</p>
      <table>
        <caption>{t.help.commands}</caption>
        <thead>
          <tr>
            <th>{t.command}</th>
            <th>{t.help.description}</th>
            <th>{t.help.aliases}</th>
          </tr>
        </thead>
        <tbody>
          {commands().map((c) => (
            <tr key={c.code}>
              <th scope="row">
                {c.code}
                {c.takesArgs && ` <${t.argName}>`}
                {c.market && ` [${t.help.marketArgs}]`}
              </th>
              <td>{t.title[c.code]}</td>
              <td className="dim">{c.aliases.join(", ")}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <table>
        <caption>{t.help.shortcuts}</caption>
        <tbody>
          {ACTIONS.map(({ id }) => (
            <tr key={id}>
              <td>{t.actions[id]}</td>
              <td>
                <kbd>{displayCombo(comboFor(id, shortcuts))}</kbd>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="dim">{t.help.change}</p>
      <p className="dim">{t.help.market}</p>
    </>
  );
}

export const module: PanelModule = { code: "AIDE", aliases: ["HELP"], Panel };
