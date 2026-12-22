/** Curseur commun : tous les panneaux d'un même instrument montrent le point visé dans l'un d'eux. */
export interface Aim {
  symbol: string;
  /** En ticks. `null` : ce panneau n'a pas d'axe de prix, ou de temps. */
  price: number | null;
  ms: number | null;
}
interface Follower {
  dirty: boolean;
}

const followers = new Set<Follower>();
let current: (Aim & { owner: Follower }) | null = null;

export function follow(f: Follower): () => void {
  followers.add(f);
  return () => {
    followers.delete(f);
    if (current?.owner === f) aim(f, null);
  };
}
/** Annonce le point visé ; `null` : le curseur a quitté le panneau. */
export function aim(owner: Follower, at: Aim | null): void {
  if (!at) {
    if (current?.owner !== owner) return;
    current = null;
  } else {
    const same =
      current?.owner === owner &&
      current.symbol === at.symbol &&
      current.price === at.price &&
      current.ms === at.ms;
    if (same) return;
    current = { ...at, owner };
  }
  for (const f of followers) if (f !== owner) f.dirty = true;
}
/** Point visé dans un autre panneau du même instrument. */
export function aimed(by: Follower, symbol: string): Aim | null {
  return current && current.owner !== by && current.symbol === symbol ? current : null;
}
