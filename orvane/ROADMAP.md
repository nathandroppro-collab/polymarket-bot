# Feuille de route

Le 22 décembre 2026, à la demande de l'utilisateur, l'interface complète passe avant la fin de la phase 2 (décision 0004). Chaque écran existe donc déjà ; ceux dont la source manque ont un carré vide dans le menu, affichent « Source non connectée » et ne montrent aucune valeur.

## Écrans qui attendent une source

Il y en a 114, choisis d'après les listes publiques de fonctions des grands terminaux.

| Phase | Écrans                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 3     | `REPLAY`, `ALERTES`, `TICKET`, `ICEBERG`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 4     | `LISTE`, `INFO`, `CRYPTO`, `FX`, `METAUX`, `ENERGIE`, `ACTIFS`, `COMPARE`, `LIQUID`, `BASE`, `ARBITRAGE`, `ONCHAIN`, `STABLES`, `DEFI`, `AGREGE`, `CROISES`, `FORCEFX`, `MATIERES`, `COURBES`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 5     | `LAB`, `CORR`, `ROTATION`, `SAISON`, `FACTEURS`, `REGRESSION`, `OPTIMISER`, `REGIMES`, `ETUDE`, `SIGNAUX`, `STRESS`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 6     | `BLOCS`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 7     | `MONDE`, `CARTE`, `COT`, `ACTU`, `CAL`, `MACRO`, `BANQUES`, `TAUX`, `FUND`, `PAIRS`, `RESULTATS`, `ANALYSTES`, `ACTIONNAIRES`, `DOCS`, `EVENTS`, `CHAINE`, `ESG`, `SCAN`, `INDICES`, `AMPLEUR`, `SENTIMENT`, `PREVISIONS`, `FLUXBTC`, `DEBLOCAGES`, `VIX`, `PROBAS`, `CONSENSUS`, `SURPRISES`, `INFLATION`, `EMPLOI`, `LIQUIDITE`, `RECESSION`, `COMMERCE`, `IMMOBILIER`, `PAYS`, `DISCOURS`, `SOUVERAINS`, `MONETAIRE`, `REELS`, `ADJUDICATIONS`, `CREDIT`, `NOTATIONS`, `DETTE`, `PORTAGE`, `PARITES`, `STOCKS`, `AGRI`, `METEO`, `ELECTRICITE`, `RATIOS`, `SEGMENTS`, `ESTIMATIONS`, `CALRES`, `TRANSCRITS`, `DIRIGEANTS`, `INITIES`, `DIVIDENDES`, `RACHATS`, `DECOUVERT`, `DEFAUT`, `FUSIONS`, `IPO`, `SECTORIEL`, `MEMBRES`, `ETF`, `FONDS`, `FLUXFONDS`, `GERANTS`, `DEPECHES`, `TENDANCES` |
| 9     | `SWAPS`, `CDS`, `OBLIGSCAN`, `EMISSIONS`, `VOLFX`, `EXECUTION`, `ALGOS`, `ATTRIBUTION`, `RISQUEPF`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |

Leur mise en page peut changer quand la vraie source sera connue. `ANALYSTES`, `CHAINE`, `ESTIMATIONS`, `TRANSCRITS`, `CDS`, `SWAPS`, `VOLFX`, `OBLIGSCAN`, `EMISSIONS` et le consensus de `RESULTATS` demandent une source sous licence.

## Absent de l'application

- Assistant IA : phase 10. Taper `ASSISTANT` indique seulement cette phase.
- Messagerie institutionnelle, recherche et actualités propriétaires, prix obligataires de gré à gré, exécution institutionnelle : hors périmètre (section 9 de SPEC.md).
- Messages, courriels, réservations, offres d'emploi et recherche de courtiers des terminaux professionnels : hors périmètre aussi.
- Order flow : profils exacts de la semaine et du mois (il faut l'historique complet des transactions ; ils sont `ESTIMÉ`), profil dessiné par barre sur `GRAPH`. À faire en phase 3.
- Options : autres sous-jacents que BTC et ETH, options sur actions (source payante), historique du flux au-delà de 24 heures, construction d'une stratégie à partir de la chaîne. À faire en phase 6.
- Globe : valeurs économiques par pays, dès qu'une source officielle est connectée.
- Icebergs, stops et gros ordres passifs un par un : il faut des données L3, que Binance ne donne pas.
- `PORTEF` : cours automatiques, VaR et attribution, avec la phase 4. Les prix y sont saisis à la main.

## Dans un navigateur

`orvane-web` fonctionne (décision 0007). Restent à faire avant l'installation sur le VPS :

- liaison chiffrée sans tunnel SSH, avec un nom de domaine ;
- espaces de travail partagés avec l'application de bureau ;
- démarrage automatique avec la machine.

## Reporté depuis les phases 0 et 1

| Fonction                                | Phase | Raison                                                              |
| --------------------------------------- | ----- | ------------------------------------------------------------------- |
| Export et import d'un espace de travail | 3     | Ne sert pas à valider les phases 1 et 2                             |
| Fenêtres et écrans multiples            | 3     | Chaque fenêtre aura sa propre demande au moteur ; à mesurer d'abord |
| Listes de surveillance                  | 4     | Deux symboles seulement pour l'instant                              |
| Captures et notes                       | 3     | Vont avec le journal                                                |
| Trousseau du système pour les clés API  | 4     | Les flux publics n'en demandent pas                                 |
| Installeur signé, macOS testé           | 10    | Certificats payants ; aucune machine macOS utilisée                 |

## Phases suivantes

3 replay et simulation · 4 multi-actifs · 5 laboratoire quant · 6 options · 7 terminal d'information · 8 L3 · 9 exécution réelle · 10 finition. Le détail est dans la section 17 de [SPEC.md](SPEC.md).
