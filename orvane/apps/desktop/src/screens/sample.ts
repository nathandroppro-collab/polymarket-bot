/**
 * Contenu fabriqué pour juger la mise en page, avec « ?donnees-de-test » dans
 * l'adresse. L'écran porte en permanence le bandeau « DONNÉES DE TEST ».
 * L'application de bureau ne charge jamais ce fichier.
 */
import { tr, type Block, type BlockData, type Cell, type Kind } from "./model";

const DAY = 86_400_000;
const POINTS = 120;

function generator(seed: string): () => number {
  let state = 2166136261;
  for (const c of seed) state = Math.imul(state ^ c.charCodeAt(0), 16777619);
  return () => {
    state = Math.imul(state ^ (state >>> 15), 2246822507);
    state = Math.imul(state ^ (state >>> 13), 3266489909);
    state ^= state >>> 16;
    return (state >>> 0) / 4294967296;
  };
}
type Random = () => number;
const signed = (r: Random) => (r() + r() + r()) * (2 / 3) - 1;

function walk(r: Random, length: number, around: number): number[] {
  let value = around;
  return Array.from({ length }, () => (value += signed(r) * Math.abs(around) * 0.035));
}
function cell(kind: Kind, r: Random, i: number): Cell {
  const now = Date.now();
  switch (kind.type) {
    case "text":
      return kind.choices[Math.floor(r() * kind.choices.length)] ?? "Test";
    case "number":
    case "rate":
    case "bounds":
      return Math.abs(kind.around * (0.55 + 0.9 * r()));
    case "change":
    case "percent":
      return kind.around * signed(r) * 1.6;
    case "price":
      return [100 * (1 + signed(r) * 0.1), 2, 0, 0];
    case "amount":
      return 10 ** (6 + 4 * r());
    case "part":
      return r();
    case "spark":
      return walk(r, 30, 100);
    case "date":
      return now + (i - 4) * DAY;
    case "time":
      return now - i * 47_000 - Math.floor(r() * 20_000);
  }
}

export function sample(code: string, block: Block): BlockData {
  const r = generator(code + block.title);
  switch (block.type) {
    case "table": {
      const { columns, rows } = block;
      const length = rows?.length ?? block.length ?? 10;
      return {
        type: "table",
        rows: Array.from({ length }, (_, i) =>
          columns.map((c, k) => (k === 0 && rows ? rows[i]! : cell(c.kind, r, i))),
        ),
      };
    }
    case "plot": {
      const length = block.x?.length ?? POINTS;
      const moving = block.style === "line" || block.style === "area";
      return {
        type: "plot",
        x:
          block.x ??
          Array.from({ length }, (_, i) =>
            new Date(Date.now() - (length - i) * DAY).toISOString().slice(0, 10),
          ),
        values: block.series.map((_, s) =>
          moving
            ? walk(r, length, block.around * (1 + 0.06 * s))
            : Array.from({ length }, () =>
                block.style === "stack"
                  ? block.around * (0.5 + r())
                  : block.around *
                    (block.opposite && s === 1 ? -1 : 1) *
                    (block.opposite ? 1 : 1 / (1 + 2 * s)) *
                    (0.25 + r()) *
                    (block.series.length === 1 &&
                    !block.title.startsWith("Répartition") &&
                    r() < 0.35
                      ? -0.7
                      : 1),
              ),
        ),
      };
    }
    case "matrix":
      return {
        type: "matrix",
        values: block.rows.map((row, i) =>
          block.columns.map((column, k) =>
            row === column
              ? null
              : block.scale === "signed"
                ? block.around * signed(r)
                : block.around *
                  (1 + (0.05 * (k - block.columns.length / 2) ** 2) / (i + 2) + 0.04 * r()),
          ),
        ),
      };
    case "surface":
      return {
        type: "surface",
        values: block.rows.map((_, i) =>
          block.columns.map((__, k) => {
            const x = k - (block.columns.length - 1) / 2;
            return 46 + (18 * (x - 0.6) ** 2) / 16 / Math.sqrt(1 + i * 0.7) + i * 0.8 + r() * 0.5;
          }),
        ),
      };
    case "scatter":
      return {
        type: "scatter",
        points: Array.from({ length: block.length }, (_, i) => {
          const x = block.around * (block.around > 2 ? 0.3 + r() : signed(r));
          return {
            label: block.names?.[i] ?? `TEST ${i + 1}`,
            x,
            y: x * 0.6 + block.around * 0.4 * signed(r),
          };
        }),
      };
    case "tree":
      return {
        type: "tree",
        items: block.groups.flatMap((_, group) =>
          Array.from({ length: 5 + Math.floor(r() * 7) }, (__, i) => ({
            label: `TEST ${String.fromCharCode(65 + group)}${i + 1}`,
            group,
            size: (1 + 9 * r() ** 3) * (group < 3 ? 2.4 : 1),
            value: signed(r) * 4,
          })),
        ),
      };
    case "facts":
      return { type: "facts", values: block.items.map((c, i) => cell(c.kind, r, i)) };
    case "news":
      return {
        type: "news",
        items: Array.from({ length: 24 }, (_, i) => ({
          ms: Date.now() - i * 900_000 - r() * 600_000,
          source: ["Source A", "Source B", "Source C"][Math.floor(r() * 3)]!,
          title: `${tr("Titre fabriqué pour tester la mise en page, numéro", "fr")} ${i + 1}`,
          topic: ["Taux", "Actions", "Crypto", "Énergie"][Math.floor(r() * 4)]!,
          weight: 1 + Math.floor(r() * 3),
        })),
      };
  }
}
