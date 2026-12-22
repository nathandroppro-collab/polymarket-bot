# Orvane

Terminal de marché de bureau, mono-utilisateur. Le cahier des charges est dans [SPEC.md](SPEC.md), l'état réel dans [PROGRESS.md](PROGRESS.md), la suite dans [ROADMAP.md](ROADMAP.md).

La version actuelle montre l'interface complète. Les données réelles couvrent Bitcoin et Ether au comptant, en direct de Binance ; les autres écrans attendent leur source et l'annoncent. Les données sont publiques et gratuites, sans clé ni compte. **Aucun ordre ne peut être passé.**

## Utiliser

Choisis une fonction dans le menu de gauche, tape une commande n'importe où, ou ouvre la barre avec `Ctrl K`. Dans le menu, un carré plein signale une fonction utilisable, un carré vide une fonction qui attend sa source.

| Commande                 | Effet                                                               |
| ------------------------ | ------------------------------------------------------------------- |
| `BTC GRAPH 5m`, `ETH 1h` | Graphique d'un symbole et d'une période (1m, 5m, 15m, 1h, 4h, 1d)   |
| `BTC DOM`                | Carnet d'ordres                                                     |
| `BTC TAPE`               | Transactions                                                        |
| `BTC FLOW`, `HEAT`       | Footprint, heatmap de liquidité                                     |
| `BTC PROFIL`, `CVD`      | Profil de volume, delta cumulé                                      |
| `STRAT`, `OBLIG`, `VALO` | Calculs d'options, d'obligation et de valorisation                  |
| `RISQUE`, `JOURNAL`      | Taille de position, journal de trading                              |
| `SOURCES`                | État réel de la source : délai, coupures, pertes                    |
| `DIAG`                   | Mesures du moteur et de l'affichage                                 |
| `REGLAGES`               | Langue, thème, palette pour daltoniens, enregistrement et sa limite |
| `AIDE`                   | Toutes les commandes et tous les raccourcis                         |

Les panneaux d'un même groupe de couleur changent de symbole ensemble. L'interface annonce toujours la qualité de la donnée, sa source et son heure ; sans connexion, elle affiche « Source non connectée » ou `INTERROMPU`.

## Installer

Chaque exécution du workflow « Orvane » de GitHub Actions publie un installeur Windows (`.exe`) et un paquet Debian (`.deb`) dans ses artefacts. L'installeur Windows n'est pas signé : SmartScreen affichera un avertissement.

## Développer

Prérequis : Node 22, pnpm 10, Rust stable (1.90 ou plus), et les [dépendances de Tauri 2](https://v2.tauri.app/start/prerequisites/) pour ton système.

| Commande         | Effet                                                                            |
| ---------------- | -------------------------------------------------------------------------------- |
| `pnpm install`   | Installe les dépendances                                                         |
| `pnpm app`       | Lance l'application                                                              |
| `pnpm dev`       | Lance l'interface seule dans un navigateur, sans le moteur Rust                  |
| `pnpm app:build` | Construit l'installeur dans `target/release/bundle/`                             |
| `pnpm lint`      | Analyse le TypeScript ; pour le Rust : `cargo clippy --all-targets`              |
| `pnpm types`     | Vérifie les types                                                                |
| `pnpm test`      | Tests unitaires TypeScript ; pour le Rust : `cargo test`                         |
| `pnpm test:ui`   | Tests de l'interface dans Chromium (après `pnpm --filter @orvane/desktop build`) |
| `pnpm test:app`  | Test de l'application compilée, avec arrêt brutal (demande `tauri-driver`)       |

Sous Linux sans écran : `apps/desktop/e2e/linux.sh`.

## Où sont les données

Les espaces de travail et les réglages sont dans `orvane.db`, dans le dossier de données de l'application. Le marché est enregistré en Parquet dans le sous-dossier `marche`, avec une limite de 50 Go par défaut. La commande `DIAG` affiche le chemin exact. La variable `ORVANE_DATA_DIR` permet d'en choisir un autre.

## Mesurer

- `cargo run --release -p orvane-recorder --example soak -- <minutes> <dossier>` compare le carnet et les barres à ceux de la bourse.
- `cargo run --release -p orvane-engine --example throughput -- <dossier vide>` mesure le débit du moteur sur des événements fabriqués.
- `node apps/desktop/e2e/endurance.mjs <programme> <minutes> <dossier>` relève les mesures de l'application installée (Linux).
- L'adresse `?donnees-de-test`, dans un navigateur seulement, affiche des données fabriquées sous un bandeau permanent « DONNÉES DE TEST ».

## Ajouter un panneau

Crée un fichier dans `apps/desktop/src/panels/` qui exporte `module` (code, autres noms, composant) ajoute son titre dans `i18n.ts` et sa rubrique dans `GROUPS` (`modules.ts`). Un écran d'information se décrit sans code d'affichage dans `screens/catalog.ts`. Il apparaît alors dans la barre de commande et l'aide.
