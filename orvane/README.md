# Orvane

Terminal de marché de bureau, mono-utilisateur. Le cahier des charges est dans [SPEC.md](SPEC.md), l'état réel dans [PROGRESS.md](PROGRESS.md), la suite dans [ROADMAP.md](ROADMAP.md).

La version actuelle est la phase 0 : la coque de l'application. **Elle ne contient aucune donnée de marché.**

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

Les espaces de travail et les réglages sont dans `orvane.db`, dans le dossier de données de l'application. La commande `DIAG` affiche le chemin exact. La variable `ORVANE_DATA_DIR` permet d'en choisir un autre.

## Ajouter un panneau

Crée un fichier dans `apps/desktop/src/panels/` qui exporte `module` (code, autres noms, composant) et ajoute son titre dans `i18n.ts`. Il apparaît alors dans la barre de commande et l'aide.
