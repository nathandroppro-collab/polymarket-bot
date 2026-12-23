/** Deux notes brèves, fabriquées ici : aucun fichier à charger. */
const NOTES = [880, 1318.5] as const;
const SECONDS = 0.16;

let audio: AudioContext | null = null;

/** Un navigateur ne joue rien avant un premier geste dans la page : le son s'ouvre à ce geste. */
export function openSound(): () => void {
  const open = () => {
    audio ??= new AudioContext();
    void audio.resume();
    close();
  };
  const close = () => {
    window.removeEventListener("pointerdown", open, true);
    window.removeEventListener("keydown", open, true);
  };
  window.addEventListener("pointerdown", open, true);
  window.addEventListener("keydown", open, true);
  return close;
}

export function ring(): void {
  audio ??= new AudioContext();
  void audio.resume();
  NOTES.forEach((hertz, i) => {
    const at = audio!.currentTime + i * SECONDS;
    const tone = audio!.createOscillator();
    const level = audio!.createGain();
    tone.frequency.value = hertz;
    level.gain.setValueAtTime(0, at);
    level.gain.linearRampToValueAtTime(0.18, at + 0.01);
    level.gain.exponentialRampToValueAtTime(0.001, at + SECONDS * 2);
    tone.connect(level).connect(audio!.destination);
    tone.start(at);
    tone.stop(at + SECONDS * 2);
  });
}
