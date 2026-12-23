/**
 * Un écran d'information est décrit par ses blocs. Un texte « français|anglais »
 * porte les deux langues. Les noms de lignes sont des libellés, jamais des données.
 */
export type Text = string;

export type Kind =
  /** `cut` : largeur la plus grande, en em, ou 0 pour prendre la place qui reste. */
  | { type: "text"; choices: string[]; cut?: number }
  | { type: "number"; digits: number; around: number }
  /** Variation : signe, couleur d'achat ou de vente. */
  | { type: "change"; digits: number; around: number }
  | { type: "percent"; digits: number; around: number }
  /** Niveau en %, sans signe ni couleur. */
  | { type: "rate"; digits: number; around: number }
  /** Fourchette `[bas, haut]`, ou un seul nombre. */
  | { type: "bounds"; digits: number; around: number }
  /** Cours en direct : `[cours, décimales, sens du dernier changement, rang de ce changement]`. */
  | { type: "price" }
  /** Montant en trois ou quatre chiffres : 1,43 Md. */
  | { type: "amount" }
  | { type: "part" }
  | { type: "spark" }
  | { type: "date" }
  | { type: "time" };
export interface Column {
  label: Text;
  kind: Kind;
}
export type Cell = string | number | number[] | null;

export interface TableBlock {
  type: "table";
  title: Text;
  columns: Column[];
  /** Première colonne connue d'avance : pays, instruments, postes. */
  rows?: Text[];
  /** Nombre de lignes fabriquées en mode test, sans `rows`. */
  length?: number;
  /** Sans case de filtre : l'écran a sa propre recherche. */
  bare?: true;
}
export interface PlotBlock {
  type: "plot";
  title: Text;
  style: "line" | "area" | "bars" | "stack";
  series: Text[];
  /** Catégories connues d'avance ; sinon l'axe est une suite de dates. */
  x?: Text[];
  digits: number;
  around: number;
  unit: Text;
  /** Deux séries de sens contraires : la première au-dessus de zéro, l'autre dessous. */
  opposite?: true;
  /** Une valeur absente n'interrompt pas la courbe : une échéance qu'un pays ne publie pas. */
  bridge?: true;
}
export interface MatrixBlock {
  type: "matrix";
  title: Text;
  rows: Text[];
  columns: Text[];
  digits: number;
  around: number;
  /** Teinte selon le signe, ou selon l'intensité. */
  scale: "signed" | "plain";
  /** Écart à partir duquel la teinte est pleine ; sinon, le plus grand de la grille. */
  limit?: number;
}
/** Nuage de points : deux mesures, chacune sur son axe. */
export interface ScatterBlock {
  type: "scatter";
  title: Text;
  x: Text;
  y: Text;
  /** Points connus d'avance, écrits à côté de leur repère. */
  names?: Text[];
  length: number;
  around: number;
}
export interface TreeBlock {
  type: "tree";
  title: Text;
  groups: Text[];
  /** Variation à partir de laquelle la teinte est pleine, en %. */
  full?: number;
}
export interface FactsBlock {
  type: "facts";
  title: Text;
  items: Column[];
}
export interface NewsBlock {
  type: "news";
  title: Text;
}
export interface SurfaceBlock {
  type: "surface";
  title: Text;
  rows: Text[];
  columns: Text[];
}
export type Block =
  | TableBlock
  | PlotBlock
  | MatrixBlock
  | TreeBlock
  | FactsBlock
  | NewsBlock
  | SurfaceBlock
  | ScatterBlock;

export interface NewsItem {
  ms: number;
  source: string;
  title: string;
  topic: string;
  /** 1 à 3. */
  weight: number;
}
export type BlockData =
  | { type: "table"; rows: Cell[][] }
  | {
      type: "plot";
      x: string[];
      values: (number | null)[][];
      /** Repères verticaux : rang sur l'axe, éventuellement entre deux catégories. */
      marks?: [number, Text][];
      /** Rangs grisés, du premier au dernier compris : rien n'y a été mesuré. */
      gaps?: (readonly [number, number])[];
    }
  | { type: "matrix"; values: (number | null)[][] }
  | { type: "tree"; items: Leaf[] }
  | { type: "facts"; values: Cell[] }
  | { type: "news"; items: NewsItem[] }
  | { type: "surface"; values: (number | null)[][] }
  | {
      type: "scatter";
      points: ScatterPoint[];
      /** Droite : ordonnée à l'origine et pente. */
      line?: readonly [number, number];
      /** Deux axes qui séparent le nuage en quatre. */
      cross?: readonly [number, number];
      /** Ce que dit chaque couleur ; vide : couleur absente du nuage. */
      tones?: readonly Text[];
    };
export interface ScatterPoint {
  label: string;
  /** Écrit à côté du repère à la place de `label` ; vide : rien. */
  short?: string;
  x: number;
  y: number;
  /** Rang d'une couleur de série. */
  tone?: number;
  /** Positions précédentes, de la plus ancienne à la plus récente. */
  trail?: readonly (readonly [number, number])[];
}
export interface Leaf {
  label: string;
  group: number;
  size: number;
  /** Variation, en %. */
  value: number;
  /** Donnée à celui qui clique. */
  key?: string;
  hint?: string;
}

export interface Tab {
  name: Text;
  /** Rangées de blocs, avec le poids de chaque rangée. */
  rows: { weight: number; blocks: [Block, number][] }[];
}
export interface Screen {
  code: string;
  aliases: string[];
  /** Ce qui manque pour remplir l'écran, et la phase où il sera branché. */
  needs: Text;
  phase: number;
  /** Méthode ou limite à connaître pour lire l'écran. */
  note?: Text;
  tabs: Tab[];
}

/**
 * « Libellé:genre@ordre de grandeur » : n2@100, c2, p1, r1, price, amount, part, spark, date,
 * time, t@a,b, cut@12, ou b1 pour une fourchette.
 */
export function column(spec: string): Column {
  const cut = spec.lastIndexOf(":");
  const label = cut < 0 ? spec : spec.slice(0, cut);
  const [kind = "t", hint = ""] = cut < 0 ? [] : spec.slice(cut + 1).split("@");
  const digits = Number(kind.slice(1)) || 0;
  const letter = /^[ncprb]\d$/.test(kind) ? kind[0] : kind;
  switch (letter) {
    case "n":
      return { label, kind: { type: "number", digits, around: Number(hint) || 100 } };
    case "c":
      return { label, kind: { type: "change", digits, around: Number(hint) || 1 } };
    case "p":
      return { label, kind: { type: "percent", digits, around: Number(hint) || 2 } };
    case "r":
      return { label, kind: { type: "rate", digits, around: Number(hint) || 2 } };
    case "b":
      return { label, kind: { type: "bounds", digits, around: Number(hint) || 2 } };
    case "price":
    case "amount":
    case "part":
    case "spark":
    case "date":
    case "time":
      return { label, kind: { type: letter } };
    case "cut":
      return { label, kind: { type: "text", choices: [], cut: Number(hint) } };
    default:
      return { label, kind: { type: "text", choices: hint ? hint.split(",") : [] } };
  }
}
export function tr(text: Text, language: "fr" | "en"): string {
  const [fr = "", en] = text.split("|");
  return language === "en" ? (en ?? fr) : fr;
}

const columns = (specs: string) => specs.split(";").map((s) => column(s.trim()));
const list = (names: string) => names.split(";").map((s) => s.trim());

export const table = (title: Text, specs: string, rows?: string | number): TableBlock => ({
  type: "table",
  title,
  columns: columns(specs),
  ...(typeof rows === "string" && { rows: list(rows) }),
  ...(typeof rows === "number" && { length: rows }),
});
export const plot = (
  title: Text,
  series: string,
  options: Partial<
    Pick<PlotBlock, "style" | "digits" | "around" | "unit" | "opposite" | "bridge">
  > & {
    x?: string;
  } = {},
): PlotBlock => {
  const { x, ...rest } = options;
  const base = { style: "line", digits: 1, around: 100, unit: "" } as const;
  return { type: "plot", title, series: list(series), ...base, ...rest, ...(x && { x: list(x) }) };
};
export const matrix = (
  title: Text,
  rows: string,
  cols: string,
  options: Partial<Pick<MatrixBlock, "digits" | "around" | "scale" | "limit">> = {},
): MatrixBlock => ({
  type: "matrix",
  title,
  rows: list(rows),
  columns: list(cols),
  digits: 2,
  around: 1,
  scale: "signed",
  ...options,
});
export const facts = (title: Text, specs: string): FactsBlock => ({
  type: "facts",
  title,
  items: columns(specs),
});
export const scatter = (
  title: Text,
  x: Text,
  y: Text,
  points: string | number,
  around: number,
): ScatterBlock => {
  const names = typeof points === "string" ? list(points) : undefined;
  return {
    type: "scatter",
    title,
    x,
    y,
    ...(names && { names }),
    length: names?.length ?? (points as number),
    around,
  };
};
export const news = (title: Text): NewsBlock => ({ type: "news", title });
export const tree = (title: Text, groups: string, full?: number): TreeBlock => ({
  type: "tree",
  title,
  groups: list(groups),
  ...(full && { full }),
});
export const surface = (title: Text, rows: string, cols: string): SurfaceBlock => ({
  type: "surface",
  title,
  rows: list(rows),
  columns: list(cols),
});
/** Une rangée : un bloc seul, ou plusieurs avec leur largeur relative. */
export const row = (
  weight: number,
  ...blocks: (Block | [Block, number])[]
): Tab["rows"][number] => ({
  weight,
  blocks: blocks.map((b): [Block, number] => (Array.isArray(b) ? b : [b, 1])),
});
export const tab = (name: Text, ...rows: Tab["rows"]): Tab => ({ name, rows });
