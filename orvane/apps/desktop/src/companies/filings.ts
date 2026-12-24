import type { Company, Filing } from "../macro/source";
import type { Text } from "../screens/model";
import { splitName } from "./book";

/** Familles de formulaires de la SEC. */
export const FAMILIES = {
  annual: "Rapports annuels|Annual reports",
  quarterly: "Rapports trimestriels|Quarterly reports",
  events: "Événements|Events",
  insiders: "Initiés|Insiders",
  owners: "Gros actionnaires|Large holders",
  offers: "Émissions de titres|Securities offerings",
  meeting: "Assemblées|Meetings",
  other: "Autres|Other",
} satisfies Record<string, Text>;
export type Family = keyof typeof FAMILIES;
const PATTERNS: readonly (readonly [Family, RegExp])[] = [
  ["annual", /^(10-K|20-F|40-F|11-K|ARS)/],
  ["quarterly", /^10-Q/],
  ["events", /^(8-K|6-K)/],
  ["insiders", /^(3|4|5|144)(\/A)?$/],
  ["owners", /^(SC|SCHEDULE) 13[DG]/],
  ["offers", /^(S-\d|F-\d|424B|FWP|D$|D\/A|POS|EFFECT|S-8)/],
  ["meeting", /^(DEF|PRE|DFAN|DEFA|DEFM|PX14)/],
];
export const familyOf = (form: string): Family =>
  PATTERNS.find(([, p]) => p.test(form))?.[0] ?? "other";

/** Ce que contient chaque formulaire ; le premier motif reconnu l'emporte. */
const FORMS: readonly (readonly [RegExp, Text])[] = [
  [/^NT /, "Rapport qui aura du retard|Late report notice"],
  [/^10-K/, "Rapport annuel|Annual report"],
  [/^(20-F|40-F)/, "Rapport annuel d'une société étrangère|Foreign company's annual report"],
  [/^10-Q/, "Rapport trimestriel|Quarterly report"],
  [/^11-K/, "Comptes d'un plan d'épargne des salariés|Employee savings plan accounts"],
  [/^ARS/, "Rapport annuel aux actionnaires|Annual report to shareholders"],
  [/^8-K/, "Événement important|Material event"],
  [/^6-K/, "Information d'une société étrangère|Foreign company's report"],
  [/^3(\/A)?$/, "Titres détenus par un nouvel initié|New insider's holdings"],
  [/^4(\/A)?$/, "Opération d'un initié|Insider's transaction"],
  [/^5(\/A)?$/, "Opérations d'un initié, relevé annuel|Insider's yearly statement"],
  [/^144/, "Vente prévue par un initié|Insider's planned sale"],
  [/^(SC|SCHEDULE) 13D/, "Plus de 5 % du capital, avec une intention|Over 5%, with intent"],
  [/^(SC|SCHEDULE) 13G/, "Plus de 5 % du capital, simple placement|Over 5%, passive"],
  [/^S-8/, "Actions pour les salariés|Shares for employees"],
  [/^(S-1|F-1)/, "Offre au public|Public offering"],
  [/^(S-3|F-3)/, "Offres futures|Future offerings"],
  [/^(S-4|F-4)/, "Échange d'actions pour une fusion|Shares exchanged in a merger"],
  [/^424B/, "Prospectus d'une émission|Prospectus of an offering"],
  [/^FWP/, "Conditions d'une émission|Terms of an offering"],
  [/^(EFFECT|POS)/, "Mise à jour d'une émission|Update to an offering"],
  [/^D(\/A)?$/, "Placement privé|Private placement"],
  [/^DEFM14/, "Vote sur une fusion|Vote on a merger"],
  [/^(DEF|PRE) ?14A/, "Convocation à l'assemblée|Proxy statement"],
  [/^DEFA/, "Complément pour l'assemblée|Additional proxy material"],
  [/^PX14/, "Appel d'un actionnaire au vote|Shareholder's call to vote"],
  [/^SC (TO|14D9)/, "Offre publique d'achat|Tender offer"],
  [/^8-A12B/, "Titres admis en bourse|Securities admitted to an exchange"],
  [/^CERT/, "Cotation confirmée par la bourse|Listing certified by the exchange"],
  [/^25/, "Titres retirés de la bourse|Securities removed from an exchange"],
  [/^15-/, "Fin des publications à la SEC|End of reporting to the SEC"],
  [/^CORRESP/, "Réponse à la SEC|Answer to the SEC"],
  [/^UPLOAD/, "Lettre de la SEC|Letter from the SEC"],
  [/^SD/, "Origine des minerais|Conflict minerals"],
  [/^13F/, "Portefeuille d'un gérant|Manager's holdings"],
  [/^IRANNOTICE/, "Activité liée à l'Iran|Iran-related activity"],
];
export function formName(form: string): Text {
  const name = FORMS.find(([pattern]) => pattern.test(form))?.[1] ?? "Autre dépôt|Other filing";
  const [fr, en] = name.split("|");
  return form.endsWith("/A") ? `${fr}, corrigé|${en}, amended` : name;
}

/** Adresse du document principal, sur le site de la SEC. */
export const linkOf = (c: Pick<Company, "cik">, [, , , , accession, doc]: Filing) =>
  `https://www.sec.gov/Archives/edgar/data/${c.cik}/${accession.replaceAll("-", "")}/${doc}`;

/** Rubriques d'un 8-K, dans les termes du formulaire de la SEC. */
export const ITEMS: Record<string, Text> = {
  "1.01": "Accord important signé|Material agreement signed",
  "1.02": "Accord important rompu|Material agreement ended",
  "1.03": "Faillite ou redressement|Bankruptcy or receivership",
  "1.04": "Sécurité des mines|Mine safety",
  "1.05": "Incident de cybersécurité|Cybersecurity incident",
  "2.01": "Acquisition ou cession terminée|Acquisition or disposal completed",
  "2.02": "Résultats publiés|Results released",
  "2.03": "Nouvelle dette|New financial obligation",
  "2.04": "Dette exigible plus tôt|Obligation accelerated",
  "2.05": "Restructuration|Exit or restructuring costs",
  "2.06": "Dépréciation importante|Material impairment",
  "3.01": "Cotation menacée ou transférée|Delisting notice or transfer",
  "3.02": "Actions vendues sans offre publique|Unregistered share sale",
  "3.03": "Droits des actionnaires modifiés|Holders' rights modified",
  "4.01": "Changement d'auditeur|Auditor changed",
  "4.02": "Anciens comptes à ne plus croire|Past accounts no longer reliable",
  "5.01": "Changement de contrôle|Change in control",
  "5.02": "Dirigeants : départ, nomination, rémunération|Officers: departure, appointment, pay",
  "5.03": "Statuts ou exercice modifiés|Bylaws or fiscal year amended",
  "5.04": "Transactions suspendues dans un plan d'épargne|Trading suspended in a benefit plan",
  "5.05": "Code d'éthique modifié|Code of ethics amended",
  "5.06": "Fin d'une société sans activité|Shell company status changed",
  "5.07": "Votes des actionnaires|Shareholder votes",
  "5.08": "Administrateurs proposés|Director nominations",
  "7.01": "Information donnée au public|Regulation FD disclosure",
  "8.01": "Autre événement|Other event",
  "9.01": "Pièces jointes|Exhibits",
};
/** Rubriques d'une publication, sans les pièces jointes quand il y a autre chose. */
export function itemsOf([, , , items]: Filing): string[] {
  const all = items.split(",").filter(Boolean);
  const told = all.filter((i) => i !== "9.01");
  return told.length ? told : all;
}

/** Opérations sur les titres d'une société, tirées de ses comptes et de ses dépôts. */
export const DEALS = {
  split: "Division d'actions|Stock split",
  dividend: "Dividende|Dividend",
  merger: "Fusion ou offre publique|Merger or tender offer",
  deal: "Acquisition ou cession terminée|Acquisition or disposal completed",
  control: "Changement de contrôle|Change in control",
  listing: "Cotation|Listing",
  offer: "Émission de titres|Securities offering",
} satisfies Record<string, Text>;
export type DealKind = keyof typeof DEALS;
export interface Deal {
  ms: number;
  kind: DealKind;
  detail: Text;
  /** Dividende par action. */
  value: number | null;
  filing: Filing | null;
}
const DEAL_FORMS: readonly (readonly [DealKind, RegExp, Text])[] = [
  ["merger", /^(S-4|F-4)/, "Échange d'actions pour une fusion|Shares exchanged in a merger"],
  ["merger", /^DEFM14/, "Vote des actionnaires sur une fusion|Shareholder vote on a merger"],
  ["merger", /^SC (TO|14D9)/, "Offre publique d'achat|Tender offer"],
  ["listing", /^(8-A12B|CERT)/, "Titres admis en bourse|Securities admitted to an exchange"],
  ["listing", /^25/, "Titres retirés de la bourse|Securities removed from an exchange"],
  ["listing", /^15-/, "Fin des publications à la SEC|End of reporting to the SEC"],
  ["offer", /^(S-1|F-1)/, "Offre au public déclarée|Public offering registered"],
  ["offer", /^(S-3|F-3)/, "Offres futures déclarées|Future offerings registered"],
  ["offer", /^424B/, "Prospectus d'une émission|Prospectus of an offering"],
];
const DEAL_ITEMS: readonly (readonly [string, DealKind])[] = [
  ["2.01", "deal"],
  ["5.01", "control"],
  ["3.01", "listing"],
  ["3.02", "offer"],
];
export function dealsOf(c: Company): Deal[] {
  const day = 86_400_000;
  const splits = c.splits.map(([d, ratio]): Deal => {
    // La date exacte n'est pas dans les comptes : ce sont les premiers à montrer la division.
    const [fr, en] = splitName(ratio).split("|");
    const detail = `${fr}, vue d'abord dans les comptes de ce jour|${en}, first seen in that day's accounts`;
    return { ...{ ms: (d + 0.5) * day, kind: "split", detail, value: null, filing: null } };
  });
  const paid = c.quarters.flatMap((d, i): Deal[] => {
    const value = c.lines["dividend"]?.quarters[i];
    const detail = "Déclaré pour le trimestre clos ce jour|Declared for the quarter ended that day";
    return value ? [{ ms: (d + 0.5) * day, kind: "dividend", detail, value, filing: null }] : [];
  });
  const filed = c.filings.flatMap((filing): Deal[] => {
    const [form, ms] = filing;
    const found = DEAL_FORMS.find(([, pattern]) => pattern.test(form));
    if (found) return [{ ms, kind: found[0], detail: found[2], value: null, filing }];
    if (familyOf(form) !== "events") return [];
    const items = itemsOf(filing);
    return DEAL_ITEMS.filter(([item]) => items.includes(item)).map(([item, kind]) => {
      return { ms, kind, detail: ITEMS[item]!, value: null, filing };
    });
  });
  return [...splits, ...paid, ...filed].sort((a, b) => b.ms - a.ms);
}

/** Résultats d'un trimestre : la première annonce qui suit sa fin, avant celle du suivant. */
export function releaseOf(c: Company, quarter: number): Filing | null {
  const from = quarter * 86_400_000;
  const near = c.filings.filter(
    ([form, ms, , items]) =>
      form.startsWith("8-K") && items.includes("2.02") && ms > from && ms < from + 80 * 86_400_000,
  );
  // Du plus récent au plus ancien : la première annonce est la dernière de la liste. Dans les huit
  // premiers jours, c'est plutôt un chiffre provisoire, comme les livraisons de Tesla.
  const early = from + 9 * 86_400_000;
  return near.findLast((f) => f[1] >= early) ?? near.at(-1) ?? null;
}
/** Trimestre clos, et instant de son annonce. */
export type Told = readonly [end: number, ms: number];
/** Prochaine annonce, d'après celle d'il y a un an ; `null` : rien à quoi se fier. */
export function nextOf(told: readonly Told[]): number | null {
  const last = told.at(-1)?.[0];
  if (last === undefined) return null;
  const again = told.findLast(([end]) => last - end > 250 && last - end < 290);
  // Cinquante-deux semaines plus tard : le même jour de la semaine.
  return again ? again[1] + 364 * 86_400_000 : null;
}
export function nextRelease(c: Company): number | null {
  return nextOf(
    c.quarters.flatMap((end, i) => {
      const release = releaseOf(c, end);
      // Le dernier trimestre compte même si son annonce n'est pas parmi les dépôts lus.
      return release ? [[end, release[1]] as const] : i === c.quarters.length - 1 ? [[end, 0]] : [];
    }),
  );
}
