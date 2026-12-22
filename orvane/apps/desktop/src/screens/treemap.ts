interface Area {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Rectangles aussi carrés que possible, d'aire proportionnelle à `size`. */
export function squarify<T extends { size: number }>(
  items: readonly T[],
  area: Area,
): ({ item: T } & Area)[] {
  const sorted = [...items].filter((i) => i.size > 0).sort((a, b) => b.size - a.size);
  const out: ({ item: T } & Area)[] = [];
  let { x, y, w, h } = area;
  if (w <= 0 || h <= 0) return out;
  const unit = (w * h) / sorted.reduce((n, i) => n + i.size, 0);
  let from = 0;
  while (from < sorted.length) {
    const side = Math.min(w, h);
    let sum = 0;
    let best = Infinity;
    let to = from;
    while (to < sorted.length) {
      const next = sum + sorted[to]!.size * unit;
      // Rapport le plus étiré de la rangée si cet élément la rejoint.
      const thickness = next / side;
      const worst = Math.max(
        ...[sorted[from]!, sorted[to]!].map((i) => {
          const length = (i.size * unit) / thickness;
          return Math.max(length / thickness, thickness / length);
        }),
      );
      if (worst > best) break;
      best = worst;
      sum = next;
      to += 1;
    }
    const thickness = sum / side;
    let along = 0;
    for (const item of sorted.slice(from, to)) {
      const length = (item.size * unit) / thickness;
      out.push(
        w >= h
          ? { item, x, y: y + along, w: thickness, h: length }
          : { item, x: x + along, y, w: length, h: thickness },
      );
      along += length;
    }
    if (w >= h) {
      x += thickness;
      w -= thickness;
    } else {
      y += thickness;
      h -= thickness;
    }
    from = to;
  }
  return out;
}
