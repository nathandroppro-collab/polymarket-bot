import { useState } from "react";
import { tr } from "../screens/model";
import { useApp, useT } from "../state";
import { VENUE_NAMES } from "../pairs/venue";
import { usePrice } from "./chosen";
import type { Listed } from "./list";

/** Cours à saisir quand aucune plateforme d'Orvane ne cote l'action. */
export function PriceEntry({ listed }: { listed: Listed | null }) {
  const language = useApp((s) => s.settings.language);
  const { price, type } = usePrice(listed);
  const [text, setText] = useState<string | null>(null);
  if (!listed || price?.venue) return null;
  const shown = text ?? (price ? String(price.value).replace(".", ",") : "");
  const label = tr("Cours, $|Price, $", language);
  return (
    <label
      className="entry"
      title={tr(
        "Aucune plateforme d'Orvane ne cote cette action|No Orvane platform quotes this stock",
        language,
      )}
    >
      <span>{label}</span>
      <input
        inputMode="decimal"
        value={shown}
        onChange={(e) => {
          setText(e.target.value);
          const value = Number(e.target.value.replace(",", "."));
          type(value > 0 && Number.isFinite(value) ? value : null);
        }}
        onBlur={() => setText(null)}
      />
    </label>
  );
}

/** Étiquette du cours : son origine, comme pour toute donnée. */
export function usePriceLabel(listed: Listed | null) {
  const t = useT();
  const language = useApp((s) => s.settings.language);
  const { price } = usePrice(listed);
  if (!price) return null;
  return price.venue ? (
    <span className="quality" data-quality="live">
      {t.quality.live} · {VENUE_NAMES[price.venue]}
      {tr(", cours de l'action|, stock price", language)}
    </span>
  ) : (
    <span className="quality" data-quality="estimated">
      {t.quality.estimated} · {tr("cours saisi à la main|price typed by hand", language)}
    </span>
  );
}
