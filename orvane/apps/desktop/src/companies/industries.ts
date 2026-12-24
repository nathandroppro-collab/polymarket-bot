import type { Text } from "../screens/model";

/**
 * Secteurs lisibles, regroupés à partir des quelque quatre cents activités de la nomenclature SIC.
 * Le début de code le plus long l'emporte : « 3674 » passe avant « 36 ».
 */
const LINES = `
farming|Agriculture et pêche|Farming and fishing|01 02 07 08 09
gold|Or et argent|Gold and silver|104 1220
mining|Mines et métaux|Mining|10 14
coal|Charbon|Coal|1221 1222 1231
oil|Pétrole et gaz, extraction|Oil and gas production|13
drilling|Services pétroliers|Oil services|138 3533
building|Construction de logements|Home building|15 2451
works|Travaux et installations|Construction and engineering|16 17 8711
food|Alimentation|Food|20
drinks|Boissons|Beverages|208
tobacco|Tabac|Tobacco|21
clothes|Vêtements et chaussures|Apparel and footwear|22 23 31 3021
furniture|Bois et meubles|Wood and furniture|24 25
paper|Papier et emballages|Paper and packaging|26 3221 3411 3412
press|Édition et presse|Publishing|27
chemicals|Chimie|Chemicals|28
drugs|Pharmacie|Pharmaceuticals|2833 2834
biotech|Biotechnologie et diagnostics|Biotech and diagnostics|2835 2836 8731
beauty|Cosmétiques et entretien|Cosmetics and household|284
refining|Raffinage|Refining|29
plastics|Caoutchouc et plastiques|Rubber and plastics|30
cement|Verre et ciment|Glass and cement|32
steel|Acier et métaux|Steel and metals|33
metalwork|Produits métalliques|Metal products|34
machines|Machines industrielles|Industrial machinery|35
computers|Ordinateurs et réseaux|Computers and networks|357
electrical|Équipement électrique|Electrical equipment|36
telecomgear|Équipement de télécoms|Telecom equipment|366
parts|Composants électroniques|Electronic components|367
chips|Semi-conducteurs|Semiconductors|3674
cars|Automobile|Automobiles|371
aerospace|Aéronautique et défense|Aerospace and defence|372 376 348 3812
vehicles|Autres véhicules|Other vehicles|37
instruments|Instruments de mesure|Measuring instruments|38
medical|Matériel médical|Medical devices|384 385
toys|Jeux, sport et bijoux|Toys, sports and jewellery|39
rail|Rail et route|Rail and road|40 41 42
ships|Transport maritime|Shipping|44
airlines|Transport aérien|Airlines|45
logistics|Voyages et logistique|Travel and logistics|47
telecoms|Télécommunications|Telecommunications|48
broadcast|Radio et télévision|Radio and television|483 484
utilities|Électricité, gaz et eau|Utilities|49 46
waste|Déchets|Waste|495
wholesale|Commerce de gros|Wholesale|50 51
home|Bricolage et maison|Home improvement stores|52 57
stores|Grande distribution|General and grocery stores|53 54 5912
dealers|Vente d'automobiles|Car dealers|55
fashion|Magasins de vêtements|Clothing stores|56
restaurants|Restaurants|Restaurants|58
shops|Autres magasins|Other stores|59
online|Commerce en ligne|Online retail|596
banks|Banques|Banks|60
credit|Crédit et paiements|Credit and payments|61
brokers|Bourse et gestion|Brokers and asset managers|62
insurance|Assurances|Insurance|63
healthplans|Assurance santé|Health insurance|6324
agents|Courtiers d'assurance|Insurance brokers|64
property|Immobilier|Real estate|65
reits|Foncières cotées|Real estate trusts|6798
holdings|Redevances et placements|Royalties and investments|67
hotels|Hôtels|Hotels|70
personal|Services aux personnes|Personal services|72 75 76 83
business|Services aux entreprises|Business services|73 81 89
advertising|Publicité|Advertising|731
software|Logiciels|Software|7372
data|Informatique et internet|IT and internet services|7370 7371 7373 7374
cinema|Cinéma et vidéo|Film and video|78
leisure|Loisirs et casinos|Leisure and casinos|79
care|Soins|Health care services|80
education|Éducation|Education|82
consulting|Conseil et recherche|Consulting and research|87
`;
export interface Industry {
  id: string;
  name: Text;
}
const CODES = new Map<string, Industry>();
export const INDUSTRIES: readonly Industry[] = LINES.trim()
  .split("\n")
  .map((line) => {
    const [id = "", fr = "", en = "", codes = ""] = line.split("|");
    const industry = { id, name: `${fr}|${en}` };
    for (const code of codes.split(" ")) CODES.set(code, industry);
    return industry;
  });

/** Secteur d'une activité ; `null` pour un fonds ou une société sans activité. */
export function industryOf(sic: string): Industry | null {
  // 6221 : fonds d'or, de pétrole ou de bitcoin ; 6770 : sociétés créées pour en acheter une autre.
  if (sic === "6221" || sic === "6770") return null;
  for (let n = sic.length; n >= 2; n--) {
    const found = CODES.get(sic.slice(0, n));
    if (found) return found;
  }
  return null;
}
