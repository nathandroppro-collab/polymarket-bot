# État réel du projet

## Interface complète — 22 décembre 2026, en attente des retours de l'utilisateur

- **Menu toujours visible**, avec recherche et quinze rubriques repliables. Il compte **159 fonctions** : 35 utilisables (carré plein) et 124 qui attendent une source (carré vide).
- **124 écrans d'information** dessinés avec leurs onglets, tableaux, courbes, nuages de points, matrices, carte et surface. Sans source, ils n'affichent que « – » et le nom du fournisseur requis : un test ouvre chaque onglet de chaque écran pour le vérifier.
- **23 outils utilisables sans source**, sur les valeurs saisies : options, obligations, valorisation, risque, Kelly, pivots, couverture, échéances, horaires des bourses, notes, etc. Les formules des nouveaux outils sont vérifiées par des cas faits à la main. Les horaires des bourses ignorent les jours fériés, et l'écran le dit.
- **Densité compacte** par défaut, cours de Bitcoin et d'Ether dans l'en-tête, animations courtes que l'on peut couper, curseur partagé entre les panneaux (décision 0005).
- **Heatmap** : bulles de volume et doubles anneaux d'absorption, calculés par le moteur sur les transactions réelles. L'absorption est une estimation.
- **Six modèles d'espace de travail** dans `ESPACES`.
- **Order flow** : `FLOW`, `HEAT`, `PROFIL`, `CVD`, et `DOM` et `TAPE` complétés.

| Suite                        | Résultat                                                |
| ---------------------------- | ------------------------------------------------------- |
| Rust                         | tous réussis, clippy sans avertissement                 |
| Unitaires TypeScript         | 60 réussis                                              |
| Interface dans Chromium      | 32 réussis                                              |
| Application installée, Linux | réussi, avec un document retrouvé après un arrêt brutal |

Mesures de l'application installée sur le marché réel, sans carte graphique, espace d'origine plus `DIAG`, deux relevés de 9 secondes : temps d'image médian de 34 et 35 ms (p99 48 et 77 ms), reçu → affiché p95 de 70 et 116 ms. **Les objectifs (16,6 ms et 50 ms) ne sont donc pas atteints sur cette machine** ; ils restent à mesurer sur un PC avec carte graphique.

**La phase 2 n'est pas terminée.** Il manque les tests d'interface propres au footprint et à la heatmap, la mesure de la heatmap sur une journée, et l'explication de la hausse de mémoire décrite en phase 1.

## Phase 0 : fondations — validée le 21 décembre 2026

Critère : « l'application s'installe, s'ouvre et restaure un espace de travail ». Vérifié sur l'application **installée**, sous Windows (machine GitHub, installeur NSIS) et Ubuntu 24.04 (paquet Debian), par `apps/desktop/e2e/app.mjs`. Le test tue le processus, le relance et compare les panneaux, l'espace actif et le thème.

### Ce qui fonctionne

Panneaux ancrables à la souris et au clavier, espaces de travail (créer, renommer, dupliquer, supprimer), barre de commande avec recherche floue, complétion et historique, raccourcis modifiables, thèmes sombre et clair, trois densités, français et anglais, fuseau et formats, panneau de diagnostic. Aucune donnée de marché.

### Tests

| Suite                                   | Résultat                                                                                        |
| --------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Stockage Rust                           | 8 réussis                                                                                       |
| Unitaires TypeScript                    | 16 réussis                                                                                      |
| Interface dans Chromium                 | 12 réussis                                                                                      |
| Application installée, Windows et Linux | réussi                                                                                          |
| `pnpm audit`                            | aucune faille connue                                                                            |
| `cargo audit`                           | aucune faille ; 3 avertissements « non maintenu » (`zbus_names`, `zvariant`, `zvariant_derive`) |

### Mesures

Machines virtuelles sans carte graphique : ces chiffres ne disent rien d'un vrai PC, et la fenêtre n'affiche encore aucun graphique.

| Mesure                                  | Windows (CI) | Linux (conteneur)          |
| --------------------------------------- | ------------ | -------------------------- |
| Entrée du programme → premier affichage | 550 ms       | 479 à 1 349 ms             |
| Images par seconde                      | 64,0         | 61,9 (38,3 en écran 2x)    |
| Temps d'image p99                       | 15,7 ms      | 17,0 ms (68,0 en écran 2x) |
| Canal binaire moteur → interface        | 45 Mio/s     | 60 à 152 Mio/s             |
| WebGPU                                  | indisponible | indisponible               |
| WebGL2 hors écran                       | disponible   | indisponible               |
| WebGL2 sur le fil principal             | disponible   | disponible                 |

### Limites et défauts connus

- WebGPU n'a été observé sur aucune machine de test. Il reste à vérifier sur un PC avec carte graphique, avec la commande `DIAG`.
- macOS n'a jamais été compilé ni lancé.
- L'installeur n'est pas signé.
- Le glisser-déposer des panneaux est testé dans Chromium, pas dans l'application installée.
- Après un arrêt brutal, la taille de la fenêtre peut dater de la session précédente.
- Les annonces vocales de Dockview sont désactivées, car elles n'existent qu'en anglais par défaut.

## Phase 1 : tranche verticale crypto

Critère : « carnet cohérent avec la bourse, une heure sans perte non signalée, budget d'affichage mesuré ». Les trois points sont remplis le 21 décembre 2026. Les objectifs de fluidité avec quatre graphiques restent à démontrer sur un vrai PC, et une hausse lente de la mémoire reste à expliquer (voir plus bas).

### Ce qui fonctionne

- **Source :** Binance au comptant, BTCUSDT et ETHUSDT, en direct, sans clé. Reconnexion automatique, contrôle des numéros de séquence, pertes comptées et affichées.
- **`GRAPH` :** chandeliers et volume acheteur/vendeur sur carte graphique, six périodes, 1 000 barres d'historique, zoom et déplacement à la souris et au clavier.
- **`DOM` :** carnet par prix, regroupement, volumes échangés depuis l'ouverture. Une quantité inconnue s'écrit « ? », jamais zéro.
- **`TAPE` :** transactions, filtre par montant, pause au défilement.
- **Enregistrement** Parquet local, avec limite de taille.
- `SOURCES` et `DIAG` avec des mesures réelles, groupes de liaison, symbole dans la barre de commande, palette pour daltoniens.

### Tests

| Suite                                   | Résultat                                                                        |
| --------------------------------------- | ------------------------------------------------------------------------------- |
| Rust                                    | 35 réussis, clippy sans avertissement                                           |
| Unitaires TypeScript                    | 27 réussis                                                                      |
| Interface dans Chromium                 | 19 réussis, dont la comparaison des pixels WebGPU et WebGL2                     |
| Application installée, Windows et Linux | réussi : direct, arrêt brutal, enregistrement écrit à la fermeture, sans réseau |

### Essais d'une heure sur le marché réel

| Essai                                                              | Durée  | Coupures | Pertes | Résultat                                                                                                       |
| ------------------------------------------------------------------ | ------ | -------- | ------ | -------------------------------------------------------------------------------------------------------------- |
| Moteur comparé à Binance toutes les 30 secondes                    | 63 min | 0        | 0      | 250 contrôles du carnet et 124 barres d'une minute, tous conformes ; 153 195 transactions relues à l'identique |
| Application installée (Linux), 4 graphiques étroits, `DOM`, `TAPE` | 60 min | 0        | 0      | 226 782 événements, aucun perdu à l'enregistrement ; 11,7 Mo écrits, soit environ 0,3 Go par jour à ce rythme  |

Le marché était calme. La mémoire totale est passée de 740 Mio (5 min) à 870 Mio (60 min), pour un objectif de moins de 2 Go.

### Mesures d'affichage

Aucune de ces machines n'a de carte graphique : le dessin est fait par le processeur.

| Mesure                          | Objectif  | Windows (CI), 1 graphique | Linux (CI), 1 graphique | Linux (conteneur), 4 graphiques |
| ------------------------------- | --------- | ------------------------- | ----------------------- | ------------------------------- |
| Temps d'image p99               | < 16,6 ms | 15,7 et 31,2 ms           | 40,0 ms                 | 30 à 61 ms                      |
| Reçu → affiché p95              | < 50 ms   | 29,7 et 29,2 ms           | 31,0 ms                 | 47,9 à 89,1 ms                  |
| Entrée du programme → affichage | < 3 s     | 521 et 674 ms             | 443 ms                  | non relevé                      |

- Windows : deux exécutions, relevées sur quelques secondes chacune.
- Le tout premier lancement sous Windows, préparation de WebView2 comprise, a pris 6 à 7,5 s sur les machines de GitHub.
- Débit du moteur : 1,2 million d'événements fabriqués par seconde pendant 3,3 s, écriture comprise, sans perte (objectif : 200 000).

### Limites et défauts connus

- **L'objectif de 16,6 ms par image avec quatre graphiques n'est pas démontré.** Il demande un PC avec carte graphique : `DIAG` y donnera la réponse.
- WebGPU n'a été vérifié que par comparaison de pixels sur une carte simulée. À l'écran, seul WebGL2 a été vu.
- Un arrêt brutal perd au plus la dernière minute d'enregistrement.
- Le délai bourse → Orvane inclut l'écart entre les deux horloges.
- La mémoire affichée par `DIAG` exclut la webview.
- **La mémoire de la webview grossit d'environ 1,9 Mio par minute (Linux), sans cause trouvée.** À ce rythme, les 2 Go seraient atteints après une dizaine d'heures. Ni le canal vers le moteur ni le dessin des textes, testés séparément en accéléré, ne l'expliquent. Le moteur, lui, est stable (239 Mio). Non mesuré sous Windows.
- Le flux du carnet arrive toutes les 100 ms : c'est le plus rapide que propose Binance au comptant.
