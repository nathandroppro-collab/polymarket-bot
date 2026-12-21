# Feuille de route

Ce qui suit n'existe pas dans l'application et n'y apparaît dans aucun menu. Taper une commande prévue indique seulement sa phase.

## Phase 1 : tranche verticale crypto (prochaine)

- Un connecteur public, BTC et ETH : transactions et carnet L2, avec contrôle de séquence et reconnexion.
- `crates/core` : événements normalisés, prix en ticks entiers, instruments.
- `GRAPH`, `TAPE`, `DOM`, enregistrement Parquet, indicateur de qualité par panneau.
- Moteur de rendu : WebGPU si présent, sinon WebGL2. Le rendu doit aussi marcher sur le fil principal, car WebKitGTK n'offre pas WebGL2 hors écran (mesuré).
- `SOURCES` : état réel, latence, débit, pertes.
- `DIAG` : mémoire, files, latence événement → affichage.

## Reporté depuis la phase 0

| Fonction                                                          | Phase | Raison                                              |
| ----------------------------------------------------------------- | ----- | --------------------------------------------------- |
| Groupes de liaison par couleur, symbole dans la barre de commande | 1     | Aucun panneau n'a encore de symbole                 |
| Palette pour daltoniens                                           | 1     | Aucune donnée d'achat ou de vente à colorer         |
| Export et import d'un espace de travail                           | 1     | Non demandé pour valider la phase 0                 |
| Fenêtres multiples et écrans multiples                            | 1     | À concevoir avec le canal de données                |
| Trousseau du système pour les clés API                            | 4     | Les flux publics de la phase 1 n'en demandent pas   |
| Listes de surveillance, captures, notes                           | 1 à 3 | Demandent des données                               |
| Installeur signé, macOS testé                                     | 10    | Certificats payants ; aucune machine macOS utilisée |

## Phases suivantes

2 order flow · 3 replay et simulation · 4 multi-actifs · 5 laboratoire quant · 6 options · 7 terminal d'information · 8 L3 · 9 exécution réelle · 10 finition. Le détail est dans la section 17 de [SPEC.md](SPEC.md).
