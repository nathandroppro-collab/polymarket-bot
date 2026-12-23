/**
 * Pays du globe : numéro ISO 3166-1, code, monnaie ayant cours, fuseau de la capitale ou de
 * la place financière. Tiré du CLDR 49 (Unicode) et de la base des fuseaux de l'IANA.
 */
const TABLE = `
  784 AE AED Asia/Dubai
  004 AF AFN Asia/Kabul
  008 AL ALL Europe/Tirane
  051 AM AMD Asia/Yerevan
  024 AO AOA Africa/Luanda
  032 AR ARS America/Argentina/Buenos_Aires
  040 AT EUR Europe/Vienna
  036 AU AUD Australia/Sydney
  031 AZ AZN Asia/Baku
  070 BA BAM Europe/Sarajevo
  050 BD BDT Asia/Dhaka
  056 BE EUR Europe/Brussels
  854 BF XOF Africa/Ouagadougou
  100 BG EUR Europe/Sofia
  108 BI BIF Africa/Bujumbura
  204 BJ XOF Africa/Porto-Novo
  096 BN BND Asia/Brunei
  068 BO BOB America/La_Paz
  076 BR BRL America/Sao_Paulo
  044 BS BSD America/Nassau
  064 BT BTN Asia/Thimphu
  072 BW BWP Africa/Gaborone
  112 BY BYN Europe/Minsk
  084 BZ BZD America/Belize
  124 CA CAD America/Toronto
  180 CD CDF Africa/Kinshasa
  140 CF XAF Africa/Bangui
  178 CG XAF Africa/Brazzaville
  756 CH CHF Europe/Zurich
  384 CI XOF Africa/Abidjan
  152 CL CLP America/Santiago
  120 CM XAF Africa/Douala
  156 CN CNY Asia/Shanghai
  170 CO COP America/Bogota
  188 CR CRC America/Costa_Rica
  192 CU CUP America/Havana
  196 CY EUR Asia/Nicosia
  203 CZ CZK Europe/Prague
  276 DE EUR Europe/Berlin
  262 DJ DJF Africa/Djibouti
  208 DK DKK Europe/Copenhagen
  214 DO DOP America/Santo_Domingo
  012 DZ DZD Africa/Algiers
  218 EC USD America/Guayaquil
  233 EE EUR Europe/Tallinn
  818 EG EGP Africa/Cairo
  732 EH MAD Africa/El_Aaiun
  232 ER ERN Africa/Asmara
  724 ES EUR Europe/Madrid
  231 ET ETB Africa/Addis_Ababa
  246 FI EUR Europe/Helsinki
  242 FJ FJD Pacific/Fiji
  238 FK FKP Atlantic/Stanley
  250 FR EUR Europe/Paris
  266 GA XAF Africa/Libreville
  826 GB GBP Europe/London
  268 GE GEL Asia/Tbilisi
  288 GH GHS Africa/Accra
  304 GL DKK America/Nuuk
  270 GM GMD Africa/Banjul
  324 GN GNF Africa/Conakry
  226 GQ XAF Africa/Malabo
  300 GR EUR Europe/Athens
  320 GT GTQ America/Guatemala
  624 GW XOF Africa/Bissau
  328 GY GYD America/Guyana
  344 HK HKD Asia/Hong_Kong
  340 HN HNL America/Tegucigalpa
  191 HR EUR Europe/Zagreb
  332 HT HTG America/Port-au-Prince
  348 HU HUF Europe/Budapest
  360 ID IDR Asia/Jakarta
  372 IE EUR Europe/Dublin
  376 IL ILS Asia/Jerusalem
  356 IN INR Asia/Kolkata
  368 IQ IQD Asia/Baghdad
  364 IR IRR Asia/Tehran
  352 IS ISK Atlantic/Reykjavik
  380 IT EUR Europe/Rome
  388 JM JMD America/Jamaica
  400 JO JOD Asia/Amman
  392 JP JPY Asia/Tokyo
  404 KE KES Africa/Nairobi
  417 KG KGS Asia/Bishkek
  116 KH KHR Asia/Phnom_Penh
  408 KP KPW Asia/Pyongyang
  410 KR KRW Asia/Seoul
  414 KW KWD Asia/Kuwait
  398 KZ KZT Asia/Almaty
  418 LA LAK Asia/Vientiane
  422 LB LBP Asia/Beirut
  144 LK LKR Asia/Colombo
  430 LR LRD Africa/Monrovia
  426 LS LSL Africa/Maseru
  440 LT EUR Europe/Vilnius
  442 LU EUR Europe/Luxembourg
  428 LV EUR Europe/Riga
  434 LY LYD Africa/Tripoli
  504 MA MAD Africa/Casablanca
  498 MD MDL Europe/Chisinau
  499 ME EUR Europe/Podgorica
  450 MG MGA Indian/Antananarivo
  807 MK MKD Europe/Skopje
  466 ML XOF Africa/Bamako
  104 MM MMK Asia/Yangon
  496 MN MNT Asia/Ulaanbaatar
  478 MR MRU Africa/Nouakchott
  454 MW MWK Africa/Blantyre
  484 MX MXN America/Mexico_City
  458 MY MYR Asia/Kuala_Lumpur
  508 MZ MZN Africa/Maputo
  516 NA NAD Africa/Windhoek
  540 NC XPF Pacific/Noumea
  562 NE XOF Africa/Niamey
  566 NG NGN Africa/Lagos
  558 NI NIO America/Managua
  528 NL EUR Europe/Amsterdam
  578 NO NOK Europe/Oslo
  524 NP NPR Asia/Kathmandu
  554 NZ NZD Pacific/Auckland
  512 OM OMR Asia/Muscat
  591 PA PAB America/Panama
  604 PE PEN America/Lima
  598 PG PGK Pacific/Port_Moresby
  608 PH PHP Asia/Manila
  586 PK PKR Asia/Karachi
  616 PL PLN Europe/Warsaw
  630 PR USD America/Puerto_Rico
  275 PS ILS Asia/Hebron
  620 PT EUR Europe/Lisbon
  600 PY PYG America/Asuncion
  634 QA QAR Asia/Qatar
  642 RO RON Europe/Bucharest
  688 RS RSD Europe/Belgrade
  643 RU RUB Europe/Moscow
  646 RW RWF Africa/Kigali
  682 SA SAR Asia/Riyadh
  090 SB SBD Pacific/Guadalcanal
  729 SD SDG Africa/Khartoum
  752 SE SEK Europe/Stockholm
  702 SG SGD Asia/Singapore
  705 SI EUR Europe/Ljubljana
  703 SK EUR Europe/Bratislava
  694 SL SLE Africa/Freetown
  686 SN XOF Africa/Dakar
  706 SO SOS Africa/Mogadishu
  740 SR SRD America/Paramaribo
  728 SS SSP Africa/Juba
  222 SV USD America/El_Salvador
  760 SY SYP Asia/Damascus
  748 SZ SZL Africa/Mbabane
  148 TD XAF Africa/Ndjamena
  768 TG XOF Africa/Lome
  764 TH THB Asia/Bangkok
  762 TJ TJS Asia/Dushanbe
  626 TL USD Asia/Dili
  795 TM TMT Asia/Ashgabat
  788 TN TND Africa/Tunis
  792 TR TRY Europe/Istanbul
  780 TT TTD America/Port_of_Spain
  158 TW TWD Asia/Taipei
  834 TZ TZS Africa/Dar_es_Salaam
  804 UA UAH Europe/Kyiv
  800 UG UGX Africa/Kampala
  840 US USD America/New_York
  858 UY UYU America/Montevideo
  860 UZ UZS Asia/Tashkent
  862 VE VES America/Caracas
  704 VN VND Asia/Ho_Chi_Minh
  548 VU VUV Pacific/Efate
  887 YE YER Asia/Aden
  710 ZA ZAR Africa/Johannesburg
  894 ZM ZMW Africa/Lusaka
  716 ZW ZWG Africa/Harare
`;

export interface Country {
  id: string;
  code: string;
  currency: string;
  zone: string;
}
export const COUNTRIES: readonly Country[] = TABLE.trim()
  .split("\n")
  .map((line) => {
    const [id = "", code = "", currency = "", zone = ""] = line.trim().split(" ");
    return { id, code, currency, zone };
  });
export const BY_CODE: ReadonlyMap<string, Country> = new Map(COUNTRIES.map((c) => [c.code, c]));
export const BY_ID: ReadonlyMap<string, Country> = new Map(COUNTRIES.map((c) => [c.id, c]));

const EURO = "AT BE BG CY DE EE ES FI FR GR HR IE IT LT LU LV MT NL PT SI SK";
const BANKS: Record<string, string> = {
  US: "Réserve fédérale|Federal Reserve",
  GB: "Banque d'Angleterre|Bank of England",
  JP: "Banque du Japon|Bank of Japan",
  CN: "Banque populaire de Chine|People's Bank of China",
  CH: "Banque nationale suisse|Swiss National Bank",
  CA: "Banque du Canada|Bank of Canada",
  AU: "Banque de réserve d'Australie|Reserve Bank of Australia",
  NZ: "Banque de réserve de Nouvelle-Zélande|Reserve Bank of New Zealand",
  SE: "Banque de Suède|Sveriges Riksbank",
  NO: "Banque de Norvège|Norges Bank",
  DK: "Banque nationale du Danemark|Danmarks Nationalbank",
  IN: "Banque de réserve de l'Inde|Reserve Bank of India",
  BR: "Banque centrale du Brésil|Central Bank of Brazil",
  MX: "Banque du Mexique|Bank of Mexico",
  ZA: "Banque de réserve d'Afrique du Sud|South African Reserve Bank",
  KR: "Banque de Corée|Bank of Korea",
  TR: "Banque centrale de Turquie|Central Bank of Türkiye",
  RU: "Banque de Russie|Bank of Russia",
  PL: "Banque nationale de Pologne|National Bank of Poland",
  CZ: "Banque nationale tchèque|Czech National Bank",
  HU: "Banque nationale de Hongrie|Hungarian National Bank",
  RO: "Banque nationale de Roumanie|National Bank of Romania",
  ID: "Banque d'Indonésie|Bank Indonesia",
  SA: "Banque centrale saoudienne|Saudi Central Bank",
  IL: "Banque d'Israël|Bank of Israel",
  CL: "Banque centrale du Chili|Central Bank of Chile",
  CO: "Banque de la République|Bank of the Republic",
  TH: "Banque de Thaïlande|Bank of Thailand",
  SG: "Autorité monétaire de Singapour|Monetary Authority of Singapore",
  HK: "Autorité monétaire de Hong Kong|Hong Kong Monetary Authority",
};
export const bankOf = (code: string): string | undefined =>
  EURO.split(" ").includes(code) ? "Banque centrale européenne|European Central Bank" : BANKS[code];

const names = new Map<string, Intl.DisplayNames>();
function display(type: "region" | "currency", language: string): Intl.DisplayNames {
  const key = `${type}|${language}`;
  let d = names.get(key);
  if (!d) names.set(key, (d = new Intl.DisplayNames(language, { type })));
  return d;
}
/** Un code qui n'a pas la forme d'un pays s'affiche tel quel : le navigateur, lui, le refuse. */
export const countryName = (code: string, language: string) =>
  /^[A-Z]{2}$/.test(code) ? (display("region", language).of(code) ?? code) : code;
export const currencyName = (code: string, language: string) =>
  display("currency", language).of(code) ?? code;
