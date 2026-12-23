# Feuille de route

Le 22 décembre 2026, à la demande de l'utilisateur, l'interface complète passe avant la fin de la phase 2 (décision 0004). Chaque écran existe donc déjà ; ceux dont la source manque ont un carré vide dans le menu, affichent « Source non connectée » et ne montrent aucune valeur.

## Écrans qui attendent une source

Il y en a 65, choisis d'après les listes publiques de fonctions des grands terminaux.

| Phase | Écrans                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 3     | `REPLAY`, `TICKET`, `ICEBERG`                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 4     | `COURBES`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 5     | `LAB`, `FACTEURS`, `OPTIMISER`, `REGIMES`, `ETUDE`, `SIGNAUX`, `STRESS`                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 6     | `BLOCS`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 7     | `ACTU`, `FUND`, `PAIRS`, `RESULTATS`, `ANALYSTES`, `ACTIONNAIRES`, `DOCS`, `EVENTS`, `CHAINE`, `ESG`, `FLUXBTC`, `DEBLOCAGES`, `VIX`, `CONSENSUS`, `SURPRISES`, `SOUVERAINS`, `CREDIT`, `NOTATIONS`, `DETTE`, `STOCKS`, `AGRI`, `METEO`, `ELECTRICITE`, `RATIOS`, `SEGMENTS`, `ESTIMATIONS`, `CALRES`, `TRANSCRITS`, `DIRIGEANTS`, `INITIES`, `DIVIDENDES`, `RACHATS`, `DECOUVERT`, `DEFAUT`, `FUSIONS`, `IPO`, `SECTORIEL`, `MEMBRES`, `ETF`, `FONDS`, `FLUXFONDS`, `GERANTS`, `DEPECHES`, `TENDANCES` |
| 9     | `SWAPS`, `CDS`, `OBLIGSCAN`, `EMISSIONS`, `VOLFX`, `EXECUTION`, `ALGOS`, `ATTRIBUTION`, `RISQUEPF`                                                                                                                                                                                                                                                                                                                                                                                                      |

Leur mise en page peut changer quand la vraie source sera connue. `ANALYSTES`, `CHAINE`, `ESTIMATIONS`, `TRANSCRITS`, `CDS`, `SWAPS`, `VOLFX`, `OBLIGSCAN`, `EMISSIONS` et le consensus de `RESULTATS` demandent une source sous licence.

## Absent de l'application

- Assistant IA : phase 10. Taper `ASSISTANT` indique seulement cette phase.
- Alertes par webhook et par Telegram : avec le trousseau du système (décision 0015).
- Messagerie institutionnelle, recherche et actualités propriétaires, prix obligataires de gré à gré, exécution institutionnelle : hors périmètre (section 9 de SPEC.md).
- Messages, courriels, réservations, offres d'emploi et recherche de courtiers des terminaux professionnels : hors périmètre aussi.
- Order flow : profils exacts de la semaine et du mois (il faut l'historique complet des transactions ; ils sont `ESTIMÉ`), profil dessiné par barre sur `GRAPH`. À faire en phase 3.
- Options : autres sous-jacents que BTC et ETH, options sur actions (source payante), historique du flux au-delà de 24 heures, construction d'une stratégie à partir de la chaîne. À faire en phase 6.
- Économie : production industrielle, ventes de détail, consensus des économistes et dates de publication du BLS. `SOUVERAINS` attend une source fiable (le service de la BCE répond une fois sur trois) ; `CREDIT` attend une clé FRED.
- `FX` : cours en direct des 23 monnaies. Seuls l'euro, la livre et le yen en ont, par des contrats perpétuels, dans `MONDE` ; les autres cours de la Fed paraissent le lundi pour la semaine écoulée.
- Binance Futures et Bybit : ils refusent l'adresse des essais. À brancher depuis l'ordinateur de l'utilisateur ou le VPS.
- Futures officiels (CME, ICE, Eurex), leur courbe à terme et leur carnet : source payante. Les contrats perpétuels d'OKX et d'Hyperliquid en suivent les cours, pas les volumes.
- Sentiment des actions : indice VIX, rapport put / call du Cboe et sondage AAII. `SENTIMENT` couvre la crypto et les positions des fonds.
- Matières agricoles en direct : aucune source gratuite trouvée. `MATIERES` n'en montre que les positions, publiées par la CFTC.
- Actions : volumes et carnet des bourses américaines. Ceux d'Orvane sont ceux des jetons de Binance ; l'Europe n'en a pas.
- Heatmap de plus de huit paires à la fois, et enregistrement d'autres paires que BTC et ETH : à faire avec le réglage de l'espace disque.
- Icebergs, stops et gros ordres passifs un par un : il faut des données L3, qu'aucune de ces plateformes ne donne.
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
| Captures et notes                       | 3     | Vont avec le journal                                                |
| Trousseau du système pour les clés API  | 4     | Les flux publics n'en demandent pas                                 |
| Installeur signé, macOS testé           | 10    | Certificats payants ; aucune machine macOS utilisée                 |

## Phases suivantes

3 replay et simulation · 4 multi-actifs · 5 laboratoire quant · 6 options · 7 terminal d'information · 8 L3 · 9 exécution réelle · 10 finition. Le détail est dans la section 17 de [SPEC.md](SPEC.md).
