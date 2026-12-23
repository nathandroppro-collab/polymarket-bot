import { openPanel } from "../dock";
import { formatNumber, formatTime } from "../format";
import { useApp } from "../state";
import { usePlaying } from "./player";

/** Dans l'en-tête, tant qu'un replay est ouvert : impossible de le prendre pour le direct. */
export function ReplayChip() {
  const playing = usePlaying();
  const settings = useApp((s) => s.settings);
  if (!playing?.symbols.length) return null;
  const { nowMs, speed, isPlaying } = playing;
  return (
    <button className="replay-chip" aria-pressed={isPlaying} onClick={() => openPanel("REPLAY")}>
      <span>REPLAY</span> <time>{formatTime(nowMs, settings)}</time>{" "}
      {isPlaying ? `×${formatNumber(speed, settings, speed < 1 ? 2 : 0)}` : "❚❚"}
    </button>
  );
}
