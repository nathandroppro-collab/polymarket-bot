/** Ce qu'est devenu un niveau, dans l'ordre du moteur. */
const STATES = ["standing", "eaten", "pulled", "quiet", "lost"] as const;
export type RefillState = (typeof STATES)[number];

/** Niveau où l'on échange plus que ce qui est affiché : voir `crates/orderflow/src/hidden.rs`. */
export interface Refill {
  /** Rang de sa fin ; 0 tant qu'il tient. */
  rank: number;
  firstMs: number;
  lastMs: number;
  price: number;
  /** Vrai si des acheteurs au repos ont absorbé des ventes. */
  buys: boolean;
  /** Plus grande quantité affichée, et quantité échangée. */
  most: number;
  executed: number;
  hits: number;
  refills: number;
  /** Quantité affichée habituelle après une recharge, et recharges qui en sont proches. */
  usual: number;
  alike: number;
  state: RefillState;
  score: number;
}
const FIELDS = 13;

/** Niveaux connus, complétés demande après demande. */
export class Refills {
  /** Périodes suivies : hors d'elles, rien n'a pu être trouvé. */
  spans: (readonly [number, number])[] = [];
  /** Les heures d'avant l'ouverture d'Orvane sont en cours de relecture. */
  isReading = false;
  rank = 0;
  /** Du plus ancien au plus récent. */
  list: Refill[] = [];
  private ended: Refill[] = [];

  forget(): void {
    this.rank = 0;
    this.spans = [];
    this.list = this.ended = [];
  }
  receive(body: Float64Array): void {
    if (body.length < 3) return;
    const [reading, rank, count] = [body[0]!, body[1]!, body[2]!];
    this.isReading = reading === 1;
    const first = 3 + count * 2;
    this.spans = Array.from({ length: count }, (_, i) => [body[3 + i * 2]!, body[4 + i * 2]!]);
    const news: Refill[] = [];
    for (let i = first; i + FIELDS <= body.length; i += FIELDS) {
      const f = body.subarray(i, i + FIELDS) as unknown as [
        ...[number, number, number, number, number, number, number],
        ...[number, number, number, number, number, number],
      ];
      news.push({
        ...{ rank: f[0], firstMs: f[1], lastMs: f[2], price: f[3], buys: f[4] === 1 },
        ...{ most: f[5], executed: f[6], hits: f[7], refills: f[8], usual: f[9], alike: f[10] },
        ...{ state: STATES[f[11]] ?? "lost", score: f[12] },
      });
    }
    const added = news.filter((r) => r.rank > this.rank);
    if (added.length) this.ended = [...this.ended, ...added];
    this.rank = rank;
    this.list = [...this.ended, ...news.filter((r) => !r.rank)].sort(
      (a, b) => a.lastMs - b.lastMs || a.price - b.price,
    );
  }
}
