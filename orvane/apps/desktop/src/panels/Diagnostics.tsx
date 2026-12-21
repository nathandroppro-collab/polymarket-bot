import { useEffect, useState, type ReactNode } from "react";
import { backend, type ChannelResult, type Diagnostics } from "../backend";
import { formatNumber } from "../format";
import { detectGraphics, measureFrames, type Graphics } from "../measure";
import type { PanelModule } from "../modules";
import { useApp, useT } from "../state";

const FRAME_MS = 4000;
/** WebKit renvoie ce nom sur tous les systèmes, quelle que soit la vraie carte. */
const WEBKIT_MASK = "Apple GPU";
const BLOCKS = 400;
const BLOCK_BYTES = 64 * 1024;

type Run =
  | { kind: "none" }
  | { kind: "running" }
  | { kind: "failed"; reason: string }
  | { kind: "done"; fps: number; p99: number; channel: ChannelResult | null };

function Line({ label, children }: { label: string; children: ReactNode }) {
  return (
    <tr>
      <td className="dim">{label}</td>
      <td className="value">{children}</td>
    </tr>
  );
}

function Panel() {
  const t = useT();
  const d = t.diag;
  const settings = useApp((s) => s.settings);
  const startupMs = useApp((s) => s.startupMs);
  const save = useApp((s) => s.save);
  const [info, setInfo] = useState<Diagnostics | null>(null);
  const [graphics, setGraphics] = useState<Graphics | null>(null);
  const [run, setRun] = useState<Run>({ kind: "none" });
  const [infoError, setInfoError] = useState<string | null>(null);

  useEffect(() => {
    backend.diagnostics().then(setInfo, (e: unknown) => setInfoError(String(e)));
  }, [save]);
  useEffect(() => {
    detectGraphics().then(setGraphics, (e: unknown) => setInfoError(String(e)));
  }, []);

  const measure = async () => {
    setRun({ kind: "running" });
    try {
      const frames = await measureFrames(FRAME_MS);
      const channel = await backend.channelBenchmark(BLOCKS, BLOCK_BYTES);
      setRun({ kind: "done", ...frames, channel });
    } catch (e) {
      setRun({ kind: "failed", reason: e instanceof Error ? e.message : String(e) });
    }
  };

  const gpu = graphics?.webgpu ?? graphics?.webgl;
  const n = (value: number, digits = 0) => formatNumber(value, settings, digits);
  const capability = (name: string | null) => (name === null ? d.missing : d.available);

  return (
    <>
      {infoError && <p className="bad">{infoError}</p>}
      <div className="columns">
        <table>
          <caption>{d.app}</caption>
          <tbody>
            <Line label={d.version}>{info?.version}</Line>
            {info?.processId && <Line label={d.process}>{info.processId}</Line>}
            <Line label={d.system}>{info?.system}</Line>
            <Line label={d.engine}>{info?.webview}</Line>
            <Line label={d.startup}>{startupMs !== null && `${n(startupMs)} ms`}</Line>
            <Line label={d.database}>{info?.databasePath}</Line>
            <Line label={d.size}>{info && `${n(info.databaseBytes / 1024, 1)} Kio`}</Line>
          </tbody>
        </table>
        <div>
          <table>
            <caption>{d.graphics}</caption>
            <tbody>
              <Line label={d.webgpu}>{graphics && capability(graphics.webgpu)}</Line>
              <Line label={d.webglOffscreen}>
                {graphics && capability(graphics.webglOffscreen)}
              </Line>
              <Line label={d.webgl}>{graphics && capability(graphics.webgl)}</Line>
              <Line label={d.gpu}>{gpu === WEBKIT_MASK ? d.masked : gpu}</Line>
            </tbody>
          </table>
          <table data-run={run.kind}>
            <caption>{d.measures}</caption>
            <tbody>
              {run.kind === "done" && (
                <>
                  <Line label={d.fps}>{n(run.fps, 1)}</Line>
                  <Line label={d.p99}>{n(run.p99, 1)} ms</Line>
                  <Line label={d.channel}>
                    {run.channel
                      ? `${n(run.channel.bytes / 1048576 / run.channel.seconds)} Mio/s`
                      : d.desktopOnly}
                  </Line>
                </>
              )}
            </tbody>
          </table>
          {run.kind === "failed" && <p className="bad">{d.failed(run.reason)}</p>}
          <button disabled={run.kind === "running"} onClick={() => void measure()}>
            {run.kind === "running" ? d.running : d.run}
          </button>
          <p className="dim">{d.note}</p>
        </div>
      </div>
    </>
  );
}

export const module: PanelModule = { code: "DIAG", aliases: ["DIAGNOSTIC"], Panel };
