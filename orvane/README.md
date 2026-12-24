# Orvane

Terminal de marché de bureau, mono-utilisateur. Le cahier des charges est dans [SPEC.md](SPEC.md), l'état réel dans [PROGRESS.md](PROGRESS.md), la suite dans [ROADMAP.md](ROADMAP.md).

La version actuelle montre l'interface complète. Les données réelles couvrent, en direct, toutes les paires au comptant de Binance (cryptomonnaies, or, et jetons de 128 actions et fonds), près de 900 contrats perpétuels d'OKX et d'Hyperliquid (cryptomonnaies, or, pétrole, indices, actions, devises) et les options de Deribit sur Bitcoin et Ether ; et l'économie : taux, inflation, emploi, devises, positions, liquidité, dette, agenda, prévisions, volatilité, énergie et récoltes (statistiques officielles). Les autres écrans attendent leur source et l'annoncent. Les données sont publiques et gratuites, sans clé ni compte. **Aucun ordre réel ne peut être passé** : seul un compte simulé existe.

## Utiliser

Choisis une fonction dans le menu de gauche ou sur le globe, tape une commande n'importe où, ou ouvre la barre avec `Ctrl K`. Dans le menu, un carré plein signale une fonction utilisable, un carré vide une fonction qui attend sa source.

| Commande                  | Effet                                                                  |
| ------------------------- | ---------------------------------------------------------------------- |
| `BTC GRAPH 5m`, `NVDA 1h` | Graphique d'une paire et d'une période (1m, 5m, 15m, 1h, 4h, 1d)       |
| `OR FLOW`, `SP500 HEAT`   | Order flow de l'or, du S&P 500, du pétrole (`WTI`), de l'euro…         |
| `LISTE`, `ACTIFS`         | Listes de surveillance, plus fortes variations                         |
| `CARTE`, `MONDE`          | Carte du marché, vue d'ensemble : fonds, cryptos, or, devises, taux    |
| `SCAN`, `INFO`            | Recherche par règles, fiche complète d'une paire                       |
| `COMPARE`, `CORR`         | Rendements comparés, corrélations ; `REGRESSION` pour le bêta          |
| `AMPLEUR`, `ROTATION`     | Santé du marché, secteurs qui mènent                                   |
| `BTC DOM`                 | Carnet d'ordres                                                        |
| `BTC TAPE`                | Transactions                                                           |
| `BTC FLOW`, `HEAT`        | Footprint, heatmap de liquidité                                        |
| `BTC PROFIL`, `CVD`       | Profil de volume, delta cumulé                                         |
| `BTC SIGFLUX`             | Liste des signaux d'order flow                                         |
| `OPTIONS`, `VOL`, `GEX`   | Chaîne d'options, volatilité implicite, exposition au gamma            |
| `FLUX`                    | Transactions d'options, stratégies reconnues                           |
| `CRYPTO`, `BASE`          | Positions ouvertes, financement, futures datés                         |
| `LIQUID`                  | Liquidations d'OKX, notées en direct                                   |
| `ARBITRAGE`, `AGREGE`     | Écarts et flux entre plateformes                                       |
| `SENTIMENT`, `ONCHAIN`    | Peur et avidité, réseaux Bitcoin et Ethereum, mineurs                  |
| `STABLES`, `DEFI`         | Stablecoins, finance décentralisée, rendements                         |
| `METAUX`, `ENERGIE`       | Or, argent, pétrole, gaz ; `MATIERES` pour l'ensemble                  |
| `GLOBE`                   | Pays, bourses ouvertes, onze données à afficher sur la carte           |
| `PAYS Japon`              | Fiche d'un pays ; `INFLATION Japon` fait de même                       |
| `BANQUES`, `PROBAS`       | Banques centrales, probabilités de leurs prochaines décisions          |
| `TAUX`, `REELS`           | Courbe des taux américains depuis 1962, taux réels                     |
| `MACRO Japon`             | Tous les indicateurs d'un pays, puis comparaison libre                 |
| `CAL`, `DISCOURS`         | Agenda économique, avis des parieurs, discours de la Fed               |
| `EMPLOI`, `RECESSION`     | Emploi américain, signaux de récession et leur bilan depuis 1962       |
| `ALERTES`                 | Alertes à plusieurs conditions, essayées d'abord sur le passé          |
| `BTC TICKET`              | Compte simulé : ordres, positions, risque, historique                  |
| `EXECUTION`, `ALGOS`      | Coût d'un ordre avant et après l'envoi, ordres découpés                |
| `REPLAY`                  | Rejoue un jour enregistré, avec son propre compte simulé               |
| `BTC ICEBERG`             | Niveaux qui se rechargent, ordres cachés estimés                       |
| `FX`, `COT`               | Devises et leur force, positions des fonds sur 42 marchés              |
| `LIQUIDITE`, `SAISON`     | Bilans des banques centrales, saisonnalité de 38 marchés               |
| `VIX`, `SOUVERAINS`       | Indices de volatilité depuis 1990, dettes d'État de quinze pays        |
| `CONSENSUS`, `ACTU`       | Projections de la Fed, de la BCE et du monde ; annonces officielles    |
| `STOCKS`, `ELECTRICITE`   | Pétrole et gaz en stock, prix et production d'électricité              |
| `AGRI`, `METEO`           | Récoltes du monde, chauffage et météo des marchés                      |
| `DECOUVERT`               | Ventes à découvert, à partir des relevés que tu ajoutes                |
| `FUND AAPL`, `KO RATIOS`  | Comptes d'une société cotée aux États-Unis, sur vingt ans              |
| `PAIRS`, `RESULTATS`      | Sociétés comparables, résultats trimestriels et leur heure             |
| `DIVIDENDES`, `RACHATS`   | Ce que la société rend à ses actionnaires                              |
| `DETTE`, `DEFAUT`         | Échéances, solidité des comptes                                        |
| `DOCS`, `EVENTS`          | Dépôts à la SEC, événements et opérations sur titres                   |
| `SECTORIEL`, `ACTSCAN`    | Secteurs comparés, recherche par règles parmi 4 450 sociétés           |
| `CALRES`                  | Prochains résultats, estimés, et ceux qui viennent de paraître         |
| `PREVISIONS`              | Marchés prédictifs, en lecture seule                                   |
| `STRAT`, `OBLIG`          | Calculs d'options et d'obligation                                      |
| `VALO`, `CMPC`, `SANTE`   | Valeur, coût du capital, solidité : à partir des comptes d'une société |
| `RISQUE`, `JOURNAL`       | Taille de position, journal de trading                                 |
| `SOURCES`                 | État réel de la source : délai, coupures, pertes                       |
| `DIAG`                    | Mesures du moteur et de l'affichage                                    |
| `REGLAGES`                | Langue, thème, palette pour daltoniens, enregistrement et sa limite    |
| `AIDE`                    | Toutes les commandes et tous les raccourcis                            |

La barre du haut propose onze pages : Principal, Marchés, Order flow, Options, Économie, Devises, Crypto, Matières premières, Entreprises, Trading et Replay. Chacune se modifie ou se supprime ; `ESPACES` en crée d'autres, vides ou à partir d'un modèle.

Dans un panneau de marché, le nom de la paire ouvre la recherche : un code ou un nom suffit (`SOL`, `or`, `NVIDIA`). Dans `LISTE`, `ACTIFS`, `CARTE` et `SCAN`, un clic montre la paire dans les panneaux du groupe choisi. Bitcoin et Ether sont enregistrés en continu ; la heatmap d'une autre paire commence quand son panneau s'ouvre.

Les actions sont des jetons de Binance (« bStocks ») ou des contrats perpétuels d'OKX et d'Hyperliquid. Comme les contrats d'or, d'indices ou de pétrole, ils suivent le marché officiel jour et nuit, mais leurs volumes et leur carnet sont ceux de la plateforme ([décision 0013](docs/decisions/0013-plusieurs-plateformes.md)).

Les écrans d'entreprise suivent tous la même société ; « Épingler » en garde une autre dans un panneau. La SEC demande à tout programme une adresse où le joindre : `REGLAGES` permet de la saisir, et elle n'est envoyée qu'à elle ([décision 0020](docs/decisions/0020-comptes-des-societes.md)).

Les panneaux d'un même groupe de couleur changent de symbole ensemble. L'interface annonce toujours la qualité de la donnée, sa source et son heure ; sans connexion, elle affiche « Source non connectée » ou `INTERROMPU`.

### Sur le graphique et le footprint

- `Maj` + glisser sur `GRAPH` affiche le profil de volume de la période choisie.
- « Niveaux » trace ouverture, haut, bas, clôture, VWAP, POC et value area de la veille et de la semaine précédente. « POC » trace celui du jour et les POC vierges.
- « Réglages », dans `FLOW` et `HEAT`, ouvre tous les réglages. `HEAT` y propose cinq modèles prêts, puis couleurs, seuils, lissage, bulles et colonnes.
- Les signaux (extrêmes fragiles, épuisements, absorptions…) se choisissent dans les réglages de `FLOW`. Leurs définitions sont dans la [décision 0006](docs/decisions/0006-order-flow.md).
- « 24 h », dans `HEAT`, montre toute la journée enregistrée.

### Ordres simulés

- Clic droit sur `GRAPH`, `FLOW`, `HEAT` ou `DOM` : acheter, vendre, sortir ou poser une alerte à ce prix. La taille est celle du `TICKET`.
- L'étiquette d'un ordre se glisse pour changer son prix ; sa croix l'annule. Celle de la position la ferme.
- « Ordres au clic », dans `DOM` : un clic dans les achats ou les ventes pose un ordre limite.
- Tout se passe sur un compte simulé, contre le vrai carnet. Ses règles sont dans la [décision 0016](docs/decisions/0016-compte-simule.md).

### Rejouer un jour

- La page Replay réunit tout. Un clic sur un enregistrement l'ouvre ; les panneaux du même groupe montrent alors le marché rejoué, avec la mention `REPLAY`.
- `Espace` lit ou met en pause, `→` avance d'une seconde, `Maj` + `→` d'une minute, `+` et `−` changent la vitesse. Un clic sur la courbe mène à cet instant.
- Le compte du replay est séparé. Avancer exécute ce qui aurait dû l'être ; reculer ferme ses positions.
- « Exercice à l'aveugle » tire un marché et un moment au hasard et cache leur nom et leur date.
- Dans un écran d'options, choisis « REPLAY BTC » pour le suivre aussi. Les règles sont dans la [décision 0017](docs/decisions/0017-replay.md).

## Installer

Chaque exécution du workflow « Orvane » de GitHub Actions publie un installeur Windows (`.exe`) et un paquet Debian (`.deb`) dans ses artefacts. L'installeur Windows n'est pas signé : SmartScreen affichera un avertissement.

## Ouvrir dans un navigateur

`orvane-web` est le même terminal, sans fenêtre : il démarre le moteur, affiche un lien et ouvre le navigateur. Il est publié avec les installeurs, dans l'artefact `orvane-web-Windows` ou `orvane-web-Linux` (là, rends-le exécutable avec `chmod +x`).

```
orvane-web [--port 4180] [--donnees <dossier>] [--sans-navigateur]
```

Le lien contient une clé : ne le partage pas. Le programme ne répond qu'à la machine où il tourne et ne chiffre pas la liaison. Pour l'utiliser sur un VPS, garde-le ainsi et passe par un tunnel depuis ton ordinateur, puis ouvre le lien dans ton navigateur :

```
ssh -L 4180:127.0.0.1:4180 utilisateur@adresse-du-vps
```

## Développer

Prérequis : Node 22, pnpm 10, Rust par `rustup` (la version exacte est dans `rust-toolchain.toml` et s'installe seule), et les [dépendances de Tauri 2](https://v2.tauri.app/start/prerequisites/) pour ton système.

| Commande         | Effet                                                                            |
| ---------------- | -------------------------------------------------------------------------------- |
| `pnpm install`   | Installe les dépendances                                                         |
| `pnpm app`       | Lance l'application                                                              |
| `pnpm dev`       | Lance l'interface seule dans un navigateur, sans le moteur Rust                  |
| `pnpm app:build` | Construit l'installeur dans `target/release/bundle/`                             |
| `pnpm web`       | Construit et lance `orvane-web`                                                  |
| `pnpm lint`      | Analyse le TypeScript ; pour le Rust : `cargo clippy --all-targets`              |
| `pnpm types`     | Vérifie les types                                                                |
| `pnpm test`      | Tests unitaires TypeScript ; pour le Rust : `cargo test`                         |
| `pnpm test:ui`   | Tests de l'interface dans Chromium (après `pnpm --filter @orvane/desktop build`) |
| `pnpm test:app`  | Test de l'application compilée, avec arrêt brutal (demande `tauri-driver`)       |

Sous Linux sans écran : `apps/desktop/e2e/linux.sh`.

## Où sont les données

Les espaces de travail et les réglages sont dans `orvane.db`, dans le dossier de données de l'application. Le marché est enregistré en Parquet dans le sous-dossier `marche`, avec une limite de 50 Go par défaut. Les statistiques officielles déjà lues sont dans `officiel`, les liquidations notées dans `liquidations`, les options notées toutes les cinq minutes dans `options`, les comptes simulés dans `compte` et `compte-replay`. La commande `DIAG` affiche le chemin exact. La variable `ORVANE_DATA_DIR` permet d'en choisir un autre.

## Mesurer

- `cargo run --release -p orvane-recorder --example soak -- <minutes> <dossier>` compare le carnet et les barres à ceux de la bourse.
- `cargo run --release -p orvane-engine --example throughput -- <dossier vide>` mesure le débit du moteur sur des événements fabriqués.
- `cargo run --release -p orvane-engine --example replay -- <dossier du marché> <heure UTC en secondes>` mesure l'ouverture, les sauts et la vitesse d'un replay.
- `cargo run --release -p orvane-recorder --example repeat -- <sortie> <dossier>...` prépare 24 heures de carnet en répétant de vrais enregistrements, pour mesurer la heatmap.
- `cargo run --release -p orvane-connectors --example options` contrôle les options réelles de Deribit ; `--example official`, les statistiques officielles ; `--example venues -- BTC`, les autres plateformes ; `--example ask -- '{"kind":"fear"}'`, n'importe quelle demande de l'interface.
- `cargo run --release -p orvane-engine --example contracts -- 60 XAU-USDT-SWAP xyz:SP500` suit des contrats perpétuels pendant une minute.
- `node apps/desktop/e2e/endurance.mjs <programme> <minutes> <dossier>` relève les mesures de l'application installée (Linux).
- L'adresse `?donnees-de-test`, dans un navigateur seulement, affiche des données fabriquées sous un bandeau permanent « DONNÉES DE TEST ».

## Ajouter un panneau

Crée un fichier dans `apps/desktop/src/panels/` qui exporte `module` (code, autres noms, composant), puis ajoute son titre dans `i18n.ts` et sa rubrique dans `groups.ts`. Un écran d'information se décrit sans code d'affichage dans `screens/catalog.ts`. Il apparaît alors dans la barre de commande et l'aide.
