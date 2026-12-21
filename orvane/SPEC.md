# PROMPT MAÎTRE : TERMINAL DE MARCHÉ PROFESSIONNEL « ORVANE »

> Mode d'emploi : enregistre ce fichier à la racine d'un dossier vide sous le nom `SPEC.md`, ouvre ce dossier avec ton agent de code, puis envoie : « Lis SPEC.md en entier. Exécute uniquement la phase 0, puis arrête-toi et montre-moi le résultat. » Ensuite, avance phase par phase avec les messages de la section 18.

---

## 1. RÔLE ET MISSION

Tu es une équipe senior réunie en un seul agent : architecte de systèmes temps réel, ingénieur Rust, ingénieur graphique GPU, quant, spécialiste de la microstructure et des options, designer d'interfaces denses.

Construis **Orvane**, un terminal de marché de bureau, mono-utilisateur, qui réunit :

1. un terminal d'information et d'analyse multi-actifs piloté au clavier ;
2. une plateforme d'order flow complète (footprint, heatmap de liquidité, DOM, profils, replay) ;
3. une suite options (chaîne, volatilité, flux, exposition gamma) ;
4. un laboratoire quantitatif (backtest, optimisation, validation statistique) ;
5. un module d'exécution, en simulation d'abord.

Actifs : forex, or et métaux, matières premières, indices, futures, actions, ETF, options, taux, crypto (spot, perpétuels, options).

**Identité originale obligatoire.** Les fonctions décrites ici sont des besoins métier. Crée un nom, un logo, des couleurs, une mise en page, des codes de commande, des textes et du code propres à Orvane. Ne copie ni l'interface, ni la marque, ni les textes, ni le code d'un produit existant.

## 2. RÈGLES NON NÉGOCIABLES

1. **Aucune donnée inventée.** Sans source, le panneau affiche « Source non connectée » et le nom du fournisseur requis. Les données synthétiques sont réservées aux tests et portent un bandeau « DONNÉES DE TEST ».
2. **Aucun faux bouton.** Une fonction visible fonctionne. Sinon, elle est absente du menu et notée dans `ROADMAP.md`.
3. **Qualité de donnée affichée partout** : `LIVE`, `DIFFÉRÉ`, `FIN DE JOUR`, `ESTIMÉ`, `INTERROMPU`, avec la source et l'heure de la dernière mise à jour.
4. **Réel et estimé ne se mélangent jamais.** Un delta déduit des ticks, un volume de ticks forex ou un GEX fondé sur une hypothèse de position des dealers porte l'étiquette `ESTIMÉ`.
5. **Aucun ordre réel par défaut.** Voir la section 13.
6. **Secrets** : clés API dans le trousseau du système, jamais dans le code, les logs, le dépôt ou l'interface.
7. **Avance par phases.** Termine, teste et montre une phase avant de commencer la suivante.
8. **Vérifie les documentations officielles** des API et bibliothèques avant de coder. N'invente ni endpoint, ni champ, ni limite.
9. **Dis ce qui ne marche pas.** Ne déclare jamais une phase finie si un test échoue.
10. **Respecte les licences de données** : usage personnel, pas de redistribution, pas de scraping interdit par les conditions d'un site.

## 3. ARCHITECTURE

| Couche | Choix par défaut |
|---|---|
| Application | Tauri 2 (Windows en priorité, puis macOS et Linux) |
| Moteur temps réel | Rust, Tokio |
| Interface | React, TypeScript strict |
| Rendu | WebGPU, repli WebGL2, dans un worker avec OffscreenCanvas |
| Transport moteur → interface | canal binaire, tableaux typés, jamais de JSON pour les ticks |
| Stockage de marché | Parquet partitionné par source, symbole et jour ; requêtes DuckDB |
| Réglages et journal | SQLite |
| Quant | Python 3.12+, Polars, NumPy, SciPy, statsmodels, scikit-learn ; processus séparé |
| Backtest événementiel | même cœur Rust que le direct |

Si tu proposes un autre choix, justifie-le dans `docs/decisions/` avant de coder.

### Flux

```
Connecteurs → Normalisation → Contrôle qualité → Bus d'événements
   ├→ Carnets d'ordres (L2 / L3)
   ├→ Agrégateurs (barres, footprint, profils, CVD)
   ├→ Moteur options (IV, grecques, exposition)
   ├→ Alertes
   ├→ Enregistreur Parquet → Replay → même bus
   └→ Images d'état conflatées → Interface GPU
```

**Principe central :** direct, replay et backtest alimentent le même bus avec les mêmes types. Un indicateur est écrit une seule fois et donne le même résultat dans les trois modes.

### Événements normalisés

`Trade`, `BookSnapshot`, `BookDelta`, `OrderAdd/Modify/Cancel/Fill` (L3), `Quote`, `Bar`, `OptionQuote`, `OptionTrade`, `OpenInterest`, `Funding`, `Liquidation`, `News`, `EconomicRelease`, `Fundamental`, `ConnectionStatus`.

Champs communs : `instrument_id`, `source`, `ts_exchange_ns`, `ts_received_ns`, `sequence`, `quality`. Prix en entiers (nombre de ticks), jamais en flottants dans le moteur.

### Référentiel d'instruments

Symboles par fournisseur, taille et valeur du tick, multiplicateur, devise, sessions, fuseau, calendrier, échéances. Futures : contrats individuels, contrat continu ajusté ou non, règle de roulement par volume ou date. Actions : splits et dividendes.

## 4. SOURCES DE DONNÉES

Chaque source est un plugin avec la même interface : `capabilities()`, `connect()`, `subscribe()`, `history()`, `health()`. L'interface graphique active ses fonctions selon les capacités déclarées.

| Marché | Départ gratuit ou peu coûteux | Niveau professionnel | Limite à afficher |
|---|---|---|---|
| Crypto | WebSocket publics Binance, Bybit, OKX, Coinbase, Hyperliquid | Fournisseur d'historique L2/L3 | L'historique du carnet doit être enregistré ou acheté |
| Options crypto | Deribit | Idem | Liquidité concentrée sur BTC et ETH |
| Futures, or, énergie, indices | Données différées | Databento, Rithmic, dxFeed, CQG | Le L3 (MBO) dépend de l'offre et de la licence |
| Forex | Twelve Data, pont MetaTrader 5 | Courtier ou agrégateur | Pas de carnet ni de volume mondial centralisé |
| Actions et ETF | API à offre gratuite | Databento, Polygon/Massive, Interactive Brokers | Une seule bourse ne représente pas tout le volume |
| Options US | Données différées | Flux OPRA, données Cboe | Le sens d'une transaction est généralement déduit |
| Macro | FRED, BCE, Eurostat, Banque mondiale, BLS, EIA | Fournisseur de consensus | Le consensus est souvent payant |
| Entreprises | SEC EDGAR | Fournisseur de fondamentaux | Couverture hors États-Unis limitée |
| Positionnement | Rapports COT de la CFTC | — | Hebdomadaire, publié avec retard |
| Actualités | Flux RSS officiels, banques centrales | Fil d'actualité sous licence | Pas de texte intégral sans licence |

**Forex et or :** pour l'order flow, propose par défaut le future correspondant (EURUSD → 6E, GBPUSD → 6B, USDJPY → 6J inversé, XAUUSD → GC), avec superposition sur le graphique au comptant et ajustement visible de la base. Le volume de ticks du courtier reste disponible, étiqueté `ESTIMÉ`.

Panneau **Sources** : état, latence, messages par seconde, pertes de séquence, quotas, coût mensuel saisi par l'utilisateur, fonctions débloquées par chaque connexion.

## 5. ESPACE DE TRAVAIL

- Multi-fenêtres et multi-écrans, panneaux ancrables, onglets, grilles, plein écran.
- Groupes de liaison par couleur : symbole, période, curseur, niveau de prix.
- Espaces de travail enregistrés, dupliqués, exportés ; restauration après un crash.
- **Barre de commande universelle** (`Ctrl+K` ou frappe directe) : `XAUUSD FLOW`, `AAPL FUND`, `BTC HEAT 1m`, `SPX GEX`. Recherche floue, historique, complétion, aide.
- Tous les raccourcis sont modifiables ; tout est accessible au clavier.
- Listes de surveillance illimitées avec colonnes calculées, tri, mini-graphiques, groupes.
- Captures, export CSV, Parquet et PNG, notes attachées à un symbole ou à un instant.
- Interface en français et en anglais ; fuseau et formats réglables.

### Direction visuelle

Dense, calme, précise. Fond graphite légèrement chaud, panneaux séparés par des filets d'un pixel, chiffres tabulaires, un seul accent cuivre. Achat et vente en bleu canard et corail, avec une palette alternative pour daltoniens. Pas de dégradés décoratifs, pas d'ombres, pas de grands arrondis, pas de cartes de tableau de bord génériques. Thèmes sombre et clair, trois densités. La couleur porte toujours une information.

## 6. GRAPHIQUES

**Types :** chandeliers, chandeliers creux, barres OHLC, ligne, aire, Heikin-Ashi, Renko, Range, Kagi, Point & Figure, ticks, volume, delta, dollar, footprint, TPO, profil par barre.

**Fonctions :** toute période de 1 seconde à 1 mois, sessions personnalisées, comparaison et spread de symboles, formules (`GC/SI`, `ES-4*NQ`), échelles log et pourcentage, multi-volets, compte à rebours, annonces et résultats sur l'axe.

**Dessin :** lignes, rayons, canaux, rectangles, Fibonacci, fourchettes, mesures, position longue ou courte avec R:R, VWAP ancré, profil sur zone, texte ; aimantation, verrouillage, modèles, synchronisation entre périodes.

**Indicateurs classiques :** moyennes mobiles, RSI, MACD, Bollinger, ATR, ADX, stochastique, Ichimoku, Keltner, Donchian, SuperTrend, pivots, OBV, MFI, volatilité réalisée, corrélation, z-score, saisonnalité, régression.

**Structure de marché :** swings, BOS, CHoCH, fair value gaps, order blocks, breaker blocks, prises de liquidité, égalités de hauts et bas, premium/discount, killzones, silver bullet, CRT, plages asiatique, Londres et New York. Règles explicites et réglables ; un signal est daté au moment où il est **confirmé**, sans repeindre le passé.

## 7. ORDER FLOW

### 7.1 Footprint
- Modes : bid × ask, delta, volume, delta en pourcentage, nombre de transactions, profil, échelle.
- Jusqu'à quatre colonnes simultanées par barre ; texte adaptatif puis simplification au zoom arrière.
- Déséquilibres diagonaux et horizontaux, déséquilibres empilés, zones prolongées jusqu'au retour du prix.
- POC, value area, enchères inachevées, hauts et bas fragiles, absorption, épuisement, divergences de delta.
- Statistiques sous chaque barre : volume, delta, delta min/max, CVD, nombre de trades, durée, vitesse.
- Regroupement de ticks manuel ou automatique ; seuils fixes, en percentile ou adaptatifs.

### 7.2 Heatmap de liquidité
- Historique complet du carnet dans le temps, avec intensité linéaire, log ou percentile et contraste réglable.
- Meilleurs bid et ask, dernier prix, bulles d'agression 2D (relief en option), carnet actuel à droite.
- Mise en évidence des gros ordres, ajouts, retraits, rechargements et consommation.
- Icebergs et déclenchements de stops : `CONFIRMÉ` seulement si les données L3 le permettent, sinon `ESTIMÉ` avec un score.
- Épaisseur cumulée bid, ask et delta du carnet ; vitesse du carnet ; ratio de déséquilibre ; régime de liquidité.
- Gros ordres passifs suivis individuellement en L3.
- Chandeliers, VWAP, profils et niveaux superposables ; gel de l'affichage sans arrêt de la collecte.
- Remplissage initial jusqu'à 24 heures si la source le permet, sinon à partir de l'enregistrement local.

### 7.3 DOM et tape
- Échelle de prix complète, volume traité au bid et à l'ask, delta, ajouts et retraits, position dans la file estimée, profil de session, recentrage.
- Time & Sales filtrable, regroupement des exécutions simultanées, couleurs par taille, vitesse, alertes sonores.
- Grosses transactions : agrégées, ordre unique, ordre passif important, ordre agressif important ; quatre symboles originaux distincts.

### 7.4 Profils et delta
- Profil de volume, delta, bid/ask, trades et TPO : visible, session, jour, semaine, mois, composite, ancré, zone dessinée, par barre.
- POC, VAH, VAL, HVN, LVN, POC vierges, POC en développement, balance initiale, extensions, single prints, poor high/low.
- Pseudo-profils longue durée construits avec des barres, étiquetés `ESTIMÉ`.
- CVD en ligne, histogramme ou chandeliers ; par session, ancré, par tranche de taille, par bourse.
- VWAP jour, semaine, mois, ancré, avec bandes d'écart type.
- Niveaux importants : ouverture, plus haut, plus bas, clôture, POC, VAH, VAL et VWAP de la veille et de la semaine.

### 7.5 Crypto
Open interest, funding, base, liquidations, ratio long/short, CVD spot contre perpétuels, carnet agrégé multi-bourses avec détail par bourse, carte de liquidations modélisée étiquetée `ESTIMÉ`.

### 7.6 Replay
Rejouer transactions, carnet et options de façon synchronisée : lecture, pause, pas à pas, vitesse de 0,1x à 100x, saut à une date ou à un événement, trading simulé, journal séparé, mode aveugle qui masque date et symbole.

### 7.7 Définitions à respecter
- `delta = volume acheteur agressif − volume vendeur agressif`. Utiliser le sens fourni par la bourse ; sinon Lee-Ready ou règle du tick, avec étiquette `ESTIMÉ`.
- Déséquilibre acheteur diagonal : `ask[p] / bid[p − 1 tick] ≥ seuil`, avec volume minimum. Vendeur : `bid[p] / ask[p + 1 tick] ≥ seuil`. Gérer le dénominateur nul.
- Value area : partir du POC, étendre du côté au plus fort volume jusqu'à 70 % (réglable). Documenter les égalités.
- VWAP : `Σ(prix × volume) / Σ(volume)`, réinitialisé selon l'ancrage.

## 8. OPTIONS

- **Chaîne** : toutes échéances, bid, ask, milieu, volume, open interest, IV, delta, gamma, theta, vega, rho, vanna, charm.
- **Valorisation** : Black-Scholes-Merton, Black-76 pour futures, arbre binomial pour l'exercice américain ; taux, dividendes et conventions explicites.
- **Volatilité** : smile, skew, structure par terme, surface 3D, IV rank et percentile, IV contre volatilité réalisée, cônes, mouvement attendu. Contrôle des arbitrages calendaires et papillons.
- **Flux** : tape filtrable, blocs, sweeps multi-bourses, prime, volume/OI, agresseur, 0DTE, stratégies multi-jambes probables, net premium, net delta, regroupement par secteur.
- **Exposition** : GEX, DEX, VEX, CHEX par strike et échéance ; profil, heatmap temps × strike, évolution intraday, call wall, put wall, zero gamma, bandes majeures et mineures, profil de couverture, synthèse du régime.
- **Superposition** des niveaux sur les graphiques d'order flow, y compris SPX → ES et NDX → NQ avec base visible.
- **Constructeur de stratégies** : jambes libres, payoff aujourd'hui et à l'échéance, probabilités, seuils, marge estimée, scénarios prix × volatilité × temps, comparaison.
- **Backtest d'options** avec bid/ask historiques, expirations, exercice et liquidité.

GEX en dollars pour un mouvement de 1 % : `gamma × OI × multiplicateur × S² × 0,01`. La convention « calls positifs, puts négatifs » est une **hypothèse** : l'afficher, permettre de la changer et séparer ce mode des données de teneurs de marché réellement étiquetées.

## 9. TERMINAL D'INFORMATION

| Commande | Contenu |
|---|---|
| `INFO` | Fiche de l'instrument, caractéristiques, horaires, contrats |
| `MONDE` | Indices, devises, taux, matières premières, crypto, volatilité |
| `CARTE` | Heatmap de marché par secteur, taille et performance |
| `ACTU` | Actualités filtrées par symbole, thème, source et importance |
| `CAL` | Calendrier économique : précédent, consensus, publié, surprise, réaction historique |
| `MACRO` | Séries économiques, comparaisons de pays, tableau de bord inflation-emploi-croissance |
| `BANQUES` | Banques centrales, décisions, discours, probabilités de taux et méthode |
| `TAUX` | Courbes souveraines, spreads, pentes, taux réels, historique animé |
| `OBLIG` | Prix, rendement, duration, convexité, DV01, spread, échéancier |
| `FX` | Matrice de devises, force relative, points forward, carry, volatilité |
| `METAUX` | Or, argent, ratios, taux réels, dollar, positionnement, saisonnalité |
| `ENERGIE` | Courbes à terme, contango, spreads, stocks, météo si source connectée |
| `COT` | Positions CFTC, percentiles, variations |
| `FUND` | Compte de résultat, bilan, flux de trésorerie, ratios, segments |
| `VALO` | DCF, multiples, scénarios, sensibilités |
| `PAIRS` | Comparables et valeur relative |
| `RESULTATS` | Calendrier, estimations, surprises, réaction du prix |
| `ANALYSTES` | Recommandations et objectifs si source sous licence |
| `ACTIONNAIRES` | Détenteurs, initiés, déclarations 13F avec leur date réelle |
| `DOCS` | Dépôts réglementaires, recherche, différences entre versions |
| `EVENTS` | Dividendes, splits, introductions, fusions |
| `CHAINE` | Fournisseurs, clients et dépendances si source disponible |
| `ESG` | Indicateurs, avec source et méthode |
| `CORR` | Corrélations glissantes, bêta, clusters, cointégration |
| `SCAN` | Screener technique, fondamental, options et order flow, avec règles combinées |
| `PORTEF` | Positions, performance, attribution, exposition, facteurs, VaR, CVaR, stress tests |
| `ALERTES` | Prix, indicateurs, carnet, options, news, événements ; conditions ET/OU |
| `JOURNAL` | Transactions, captures, notes, statistiques, erreurs récurrentes |
| `LAB` | Laboratoire quantitatif |
| `SOURCES` | Connexions et qualité des données |

Un catalogue de modules permet d'ajouter une commande sans modifier le noyau.

**Hors de portée d'un logiciel personnel sans contrats** : messagerie institutionnelle fermée, recherche et actualités propriétaires, prix obligataires de gré à gré contributifs, exécution institutionnelle. Prévois des connecteurs, mais ne simule jamais ces contenus.

## 10. LABORATOIRE QUANTITATIF

- Éditeur Python intégré, notebooks, accès au même catalogue de données, versionnement des recherches.
- Constructeur visuel de règles pour les stratégies simples, avec export en code.
- Backtest vectorisé pour explorer, backtest événementiel tick et carnet pour valider.
- Exécution réaliste : spread, commissions, funding, swaps, glissement, latence, exécution partielle, file d'attente, rejets, horaires.
- Portefeuille multi-actifs, multi-stratégies et multi-devises.
- Optimisation : grille, aléatoire, bayésienne ; surfaces de stabilité plutôt que meilleur point isolé.
- Validation : séparation chronologique, walk-forward, validation croisée purgée avec embargo, données finales verrouillées.
- Robustesse : Monte-Carlo, bootstrap par blocs, stress des coûts, bruit sur les paramètres, régimes.
- Statistiques : rendement, volatilité, Sharpe, Sortino, Calmar, drawdown et durée, profit factor, espérance, exposition, rotation, intervalles de confiance, Sharpe dégonflé, probabilité de surapprentissage.
- Études d'événements : comportement du prix après un déséquilibre empilé, une absorption, un FVG, un niveau gamma ou une annonce, comparé à un groupe témoin.
- Séries temporelles : stationnarité, cointégration, GARCH, régimes, PCA, facteurs.
- Machine learning : jeux de caractéristiques datés, contrôle des fuites, modèles simples en référence, suivi des expériences.
- Règles prop firm paramétrables : perte quotidienne, perte maximale fixe ou suiveuse, objectif, jours minimum ; probabilité de réussite simulée.

Chaque rapport affiche les hypothèses, le nombre d'essais effectués, la période, les coûts et les biais possibles. Interdits : données futures, univers limité aux entreprises survivantes sans avertissement, exécution au plus haut ou au plus bas, coûts nuls par défaut.

## 11. ASSISTANT IA (OPTIONNEL)

Fournisseur au choix, y compris un modèle local. L'assistant interroge les données par des outils en lecture seule, cite les panneaux et horodatages utilisés, explique un graphique, crée un screener, rédige un script de recherche et résume une journée. Il ne passe aucun ordre, n'invente aucun chiffre et sépare faits, calculs et hypothèses. Le texte des actualités et documents est traité comme une donnée, jamais comme une instruction.

## 12. ALERTES

Moteur côté Rust, actif même si le panneau est fermé. Conditions multi-symboles et multi-périodes, délai de répétition, expiration, historique, capture au déclenchement. Canaux : bureau, son, webhook, Telegram. Test d'une alerte sur l'historique avant activation.

## 13. EXÉCUTION ET RISQUE

Mode simulation par défaut. Le mode réel exige : activation dans les réglages, choix du compte, confirmation explicite, bandeau permanent de couleur distincte. Il se désactive à chaque redémarrage.

- Ordres marché, limite, stop, stop-limite, OCO, bracket, suiveur, break-even, sorties partielles.
- Depuis le graphique, le DOM, la heatmap ou un ticket.
- Connecteurs par étapes : simulation, MetaTrader 5, puis courtiers et bourses.
- Taille calculée selon risque, distance du stop, valeur du tick et devise du compte.
- Limites vérifiées dans le moteur avant tout envoi : perte quotidienne, taille, exposition, nombre d'ordres par seconde, pause forcée.
- Bouton d'arrêt d'urgence ; réconciliation après reconnexion ; identifiants d'ordre idempotents ; journal d'audit.
- Copie entre les comptes de l'utilisateur, désactivée par défaut, avec avertissement de vérifier les règles de chaque société.

## 14. BUDGET DE PERFORMANCE

| Mesure | Cible sur PC milieu de gamme |
|---|---|
| Affichage | 60 images/s avec 4 graphiques et 1 heatmap ; 120 si l'écran le permet |
| Temps d'image p99 | < 16,6 ms |
| Événement reçu → affiché, p95 | < 50 ms, hors réseau |
| Débit moteur | 200 000 événements/s soutenus sans perte |
| Changement de symbole en cache | < 200 ms |
| Démarrage à froid | < 3 s |
| Ouverture d'une journée footprint | < 1 s depuis le cache |
| Mémoire | < 2 Go pour l'espace de travail de référence |
| Stabilité | 24 h sans fuite ni blocage |

Méthodes imposées :
- calcul hors du fil d'interface ; aucun état React par tick ;
- une mise à jour visuelle par image au maximum, sans perdre d'événement dans les calculs ;
- heatmap en textures GPU circulaires, mises à jour par colonnes, avec niveaux de détail ;
- chandeliers et footprint en rendu instancié, texte par atlas de glyphes ;
- tampons bornés, contre-pression, tables virtualisées ;
- compression et rétention réglables pour les données L2 et L3.

Fournis un panneau de diagnostic et un banc d'essai reproductible. Publie les mesures réelles, même mauvaises.

## 15. FIABILITÉ ET TESTS

- Détection des trous de séquence, nouvel instantané du carnet, reconnexion avec délai croissant et aléa.
- Un connecteur en panne n'arrête pas les autres. Une donnée périmée est grisée.
- Tests unitaires sur chaque calcul avec cas vérifiés à la main ; tests par propriétés sur les carnets.
- Test de parité : direct enregistré, replay et backtest donnent les mêmes barres, deltas et profils.
- Grecques comparées à une bibliothèque de référence ; tests visuels ; tests de bout en bout ; test de charge.
- Intégration continue : format, lint, types, tests, audit des dépendances, installeur.

## 16. STRUCTURE DU PROJET

```
orvane/
├─ apps/desktop/          interface React et Tauri
├─ crates/
│  ├─ core/               types, temps, instruments
│  ├─ connectors/         un module par source
│  ├─ book/               carnets L2 et L3
│  ├─ orderflow/          barres, footprint, profils, CVD
│  ├─ options/            valorisation, volatilité, exposition
│  ├─ storage/            Parquet, DuckDB, SQLite
│  ├─ replay/             horloge et lecture
│  ├─ backtest/           simulation événementielle
│  ├─ execution/          ordres et risque
│  └─ alerts/
├─ packages/renderer/     moteur WebGPU
├─ packages/ui/           composants et thème
├─ quant/                 bibliothèque Python
├─ fixtures/              données de test
├─ benches/
└─ docs/
```

## 17. PHASES DE LIVRAISON

**Phase 0. Fondations.** Plan, décisions techniques, dépôt, intégration continue, application vide avec panneaux ancrables, thème, barre de commande.
*Validé si :* l'application s'installe, s'ouvre et restaure un espace de travail.

**Phase 1. Tranche verticale crypto.** Une bourse, BTC et ETH, transactions et carnet L2, chandeliers GPU, tape, DOM, enregistrement Parquet, diagnostic.
*Validé si :* carnet cohérent avec la bourse, une heure sans perte non signalée, budget d'affichage mesuré.

**Phase 2. Order flow.** Footprint, CVD, VWAP, profils, déséquilibres, grosses transactions, heatmap.
*Validé si :* calculs vérifiés à la main et heatmap fluide sur une journée.

**Phase 3. Replay et simulation.** Replay synchronisé, compte simulé, journal, alertes.
*Validé si :* test de parité réussi.

**Phase 4. Multi-actifs.** Forex, or, futures, matières premières, actions ; pont MT5 en lecture ; correspondance spot-future.
*Validé si :* chaque marché affiche une qualité de donnée exacte.

**Phase 5. Laboratoire quant.** Python, backtests, coûts, walk-forward, Monte-Carlo, rapports.
*Validé si :* une stratégie de référence donne un résultat calculé indépendamment.

**Phase 6. Options.** Chaîne, grecques, surface, flux, GEX, stratégies, superposition.
*Validé si :* grecques conformes à la référence et hypothèses visibles.

**Phase 7. Terminal d'information.** Macro, calendrier, taux, fondamentaux, documents, news, COT, screener, portefeuille.
*Validé si :* chaque chiffre renvoie à sa source et à sa date.

**Phase 8. L3 et indicateurs avancés.** MBO, icebergs, stops, file d'attente, régimes, structure de marché complète.

**Phase 9. Exécution réelle.** Connecteurs, limites de risque, audit, tests sur compte démo.
*Validé si :* coupure réseau, doublon et exécution partielle sont gérés sans ordre fantôme.

**Phase 10. Finition.** Plugins, assistant IA, installeur signé, documentation, test de 24 heures.

### À la fin de chaque phase, donne
1. ce qui fonctionne et comment le lancer ;
2. les résultats réels des tests et mesures ;
3. les limites et défauts connus ;
4. les captures de l'application ;
5. la mise à jour de `ROADMAP.md` et `PROGRESS.md` ;
6. la proposition pour la phase suivante, puis **arrête-toi**.

## 18. MESSAGES DE PILOTAGE

- **Démarrer :** « Lis SPEC.md en entier. Exécute uniquement la phase 0, puis arrête-toi et montre-moi le résultat. »
- **Continuer :** « La phase N est validée. Relis SPEC.md et PROGRESS.md, puis exécute uniquement la phase N+1. »
- **Contrôler :** « Audite la phase N comme un relecteur hostile : fausses données, boutons vides, calculs faux, fuites mémoire, tests manquants. Corrige, puis donne les preuves. »
- **Accélérer :** « Profile l'application avec l'espace de travail de référence. Corrige les trois plus gros ralentissements et compare avant/après. »
- **Reprendre dans une nouvelle session :** « Lis SPEC.md, PROGRESS.md et docs/decisions/. Résume l'état réel du projet, lance les tests, puis attends mon accord. »

## 19. PREMIÈRE ACTION

1. Lis tout ce document.
2. Résume en dix lignes maximum ce que tu vas construire.
3. Liste les contradictions, les risques techniques et les dépendances payantes.
4. Pose au maximum cinq questions, chacune avec une réponse par défaut.
5. Sans réponse, garde les valeurs par défaut et exécute la phase 0 uniquement.
