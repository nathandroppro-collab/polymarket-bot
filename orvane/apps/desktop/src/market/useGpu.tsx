import { useCallback, useRef, useState, type ReactNode } from "react";
import { useT } from "../state";
import type { ViewData } from "./frame";
import type { GpuEvents } from "./GpuSurface";
import type { MarketParams } from "./instruments";

/** Création d'une vue GPU et ligne de valeurs, écrite sans passer par React. */
export function useGpu<V, E extends GpuEvents = GpuEvents>(
  View: new (host: HTMLElement, params: MarketParams, events: E) => V,
  more?: Omit<E, keyof GpuEvents> & Pick<GpuEvents, "onAnchor" | "onZone">,
): {
  create: (host: HTMLElement, params: MarketParams, onView: (v: ViewData) => void) => V;
  heading: ReactNode;
} {
  const t = useT();
  const readout = useRef<HTMLParagraphElement>(null);
  const [failed, setFailed] = useState(false);
  const extra = useRef(more);
  const create = useCallback(
    (host: HTMLElement, params: MarketParams, onView: (v: ViewData) => void) =>
      new View(host, params, {
        ...extra.current,
        onView,
        onReadout: (text: string) => {
          if (readout.current && readout.current.textContent !== text)
            readout.current.textContent = text;
        },
        onApi: (api) => {
          host.dataset.api = api ?? "";
          setFailed(api === null);
        },
      } as E),
    [View],
  );
  const heading = (
    <>
      {failed && <p className="bad">{t.market.noGpu}</p>}
      <p className="readout" ref={readout} />
    </>
  );
  return { create, heading };
}
