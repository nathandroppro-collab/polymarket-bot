# Feuille de route

Le 22 décembre 2026, à la demande de l'utilisateur, l'interface complète passe avant la fin de la phase 2 (décision 0004). Chaque écran existe donc déjà ; ceux dont la source manque ont un carré vide dans le menu, affichent « Source non connectée » et ne montrent aucune valeur.

## Écrans qui attendent une source

| Phase | Écrans                                                                                                                                                                   |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 3     | `REPLAY`, `ALERTES`, `TICKET` (compte simulé)                                                                                                                            |
| 4     | `LISTE`, `INFO`, `CRYPTO`, `FX`, `METAUX`, `ENERGIE`                                                                                                                     |
| 5     | `LAB`, `CORR`                                                                                                                                                            |
| 6     | `OPTIONS`, `VOL`, `GEX`, `FLUX`                                                                                                                                          |
| 7     | `MONDE`, `CARTE`, `COT`, `ACTU`, `CAL`, `MACRO`, `BANQUES`, `TAUX`, `FUND`, `PAIRS`, `RESULTATS`, `ANALYSTES`, `ACTIONNAIRES`, `DOCS`, `EVENTS`, `CHAINE`, `ESG`, `SCAN` |

Leur mise en page peut changer quand la vraie source sera connue. `ANALYSTES`, `CHAINE` et le consensus de `RESULTATS` demandent une source sous licence.

## Absent de l'application

- Assistant IA : phase 10. Taper `ASSISTANT` indique seulement cette phase.
- Messagerie institutionnelle, recherche et actualités propriétaires, prix obligataires de gré à gré, exécution institutionnelle : hors périmètre (section 9 de SPEC.md).
- Order flow : absorption, épuisement, sommets et creux faibles, POC évolutif ou non revisité, profil composite, profil d'une zone, semaine et mois exacts. À faire.
- Icebergs, stops et gros ordres passifs un par un : il faut des données L3, que Binance ne donne pas.
- `PORTEF` : cours automatiques, VaR et attribution, avec la phase 4. Les prix y sont saisis à la main.

## Phase 2 : order flow (en cours)

Les étapes 1 à 4 sont codées. Restent leurs tests d'interface, l'étape 0, l'étape 5 et la mesure de la heatmap sur une journée.

0. Expliquer et corriger la hausse lente de la mémoire d'affichage (voir `PROGRESS.md`).
1. Volume par prix dans chaque barre, puis footprint, delta, CVD et VWAP, avec des cas vérifiés à la main.
2. Profils de volume et value area ; déséquilibres ; grosses transactions.
3. Heatmap de liquidité à partir de l'enregistrement local. Elle commence là où l'enregistrement commence et le dit.
4. `DOM` : ajouts et retraits, profil de session, delta. `TAPE` : regroupement des exécutions simultanées, vitesse, alertes sonores.
5. Rendu dans un worker à réexaminer selon les mesures de la heatmap (décision 0003).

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
