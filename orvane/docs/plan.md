# Plan et analyse du cahier des charges

## Ce qui va être construit

Une application de bureau en Tauri 2. Un moteur Rust reçoit, vérifie, agrège et enregistre les données de marché. Une interface React affiche des panneaux ancrables pilotés au clavier, avec des graphiques sur GPU. Direct, replay et backtest passent par le même bus. Les phases 1 à 3 donnent un terminal d'order flow crypto complet ; les phases 4 à 7 ajoutent les autres marchés, le laboratoire quant, les options et l'information ; les phases 8 à 10 le L3, l'exécution réelle et la finition.

## Contradictions relevées

| Sujet                    | Problème                                                                                            | Choix retenu                                                                        |
| ------------------------ | --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Section 3 et section 14  | Le backtest doit partager le cœur Rust, mais les stratégies s'écrivent en Python (section 10).      | Python décide, Rust exécute. Le protocole entre les deux est à fixer en phase 5.    |
| Section 4 et section 7.2 | 24 h de heatmap au démarrage, alors que les flux publics ne fournissent pas l'historique du carnet. | La heatmap commence à l'enregistrement local et affiche où il commence.             |
| Section 7.2 et phase 8   | Les ordres icebergs sont demandés en phase 2, le L3 en phase 8.                                     | Phase 2 : version `ESTIMÉ` seulement.                                               |
| Section 9                | `CHAINE` désigne les fournisseurs et clients, alors que la section 8 parle de chaîne d'options.     | `CHAINE` garde le sens de la section 9 ; la chaîne d'options s'appelle `CHAINEOPT`. |
| Section 5 et règle 2     | Les groupes de liaison, listes et captures n'ont rien à lier ou à montrer sans données.             | Absents des menus, inscrits dans `ROADMAP.md`.                                      |
| Phase 6 et phase 4       | SPX → ES demande des futures ; les données d'indices sont payantes.                                 | Superposition livrée seulement si les deux sources sont connectées.                 |

## Risques techniques

1. **WebGPU dans la webview.** WebView2 (Windows) le propose ; WebKitGTK (Linux) dépend de la version. Le repli WebGL2 doit donc être une voie de premier rang. `DIAG` affiche ce qui est réellement disponible.
2. **Débit moteur → interface.** Le canal de Tauri est mesuré par `DIAG`. Les ticks ne traversent pas : seules des images d'état regroupées passent.
3. **Volume d'enregistrement.** Un carnet L2 complet de BTC peut peser plusieurs gigaoctets par jour. Rétention et compression sont à traiter dès la phase 1.
4. **Accès aux bourses.** Certaines bourses bloquent des pays. Le choix de la première source dépend du lieu d'utilisation.
5. **GEX.** La position des teneurs de marché n'est pas publique : le résultat restera une hypothèse affichée comme telle.
6. **Signature.** Sans certificat payant, Windows et macOS affichent un avertissement à l'installation.

## Dépendances payantes

Les prix ne sont pas donnés ici, car ils n'ont pas été vérifiés.

| Besoin                                                                 | Nécessaire pour                          | Sans lui                                      |
| ---------------------------------------------------------------------- | ---------------------------------------- | --------------------------------------------- |
| Données futures (Databento, Rithmic, dxFeed ou CQG) et frais de bourse | Order flow sur or, indices, forex        | Données différées ou volume de ticks `ESTIMÉ` |
| Flux OPRA ou données Cboe                                              | Options US en direct, flux, GEX intraday | Données différées                             |
| Actions consolidées                                                    | Volume complet                           | Une seule bourse, indiquée comme telle        |
| Consensus économique et estimations                                    | Surprises de `CAL` et `RESULTATS`        | Colonne absente                               |
| Actualités sous licence                                                | Texte intégral dans `ACTU`               | Titres des flux officiels                     |
| Historique L2/L3 crypto                                                | Replay avant la date d'installation      | Enregistrement local                          |
| Certificats de signature Windows et Apple                              | Installeur signé (phase 10)              | Avertissement à l'installation                |

## Questions ouvertes et valeurs par défaut

Le travail continue avec la valeur par défaut tant qu'il n'y a pas de réponse.

1. **Système principal ?** Par défaut : Windows 11.
2. **Première bourse crypto ?** Par défaut : Binance spot, sous réserve d'accès depuis ton pays ; sinon Bybit. Adresses publiques sans clé : `data-api.binance.vision` et `data-stream.binance.vision`, documentées par Binance.
3. **Espace disque pour l'enregistrement ?** Par défaut : 50 Go, les plus anciennes données étant effacées d'abord.
4. **Budget mensuel de données ?** Par défaut : 0 €, donc sources gratuites jusqu'à la phase 4.
5. **Orvane garde-t-il ce dépôt, ou en veux-tu un séparé ?** Par défaut : il reste dans `orvane/`, à côté du bot existant.
