# Feuille de route

Ce qui suit n'existe pas dans l'application et n'y apparaît dans aucun menu. Taper une commande prévue indique seulement sa phase.

## Phase 2 : order flow (prochaine)

Dans cet ordre, car chaque étape sert à la suivante :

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
