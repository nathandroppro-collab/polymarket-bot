# État réel du projet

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

## Phase 1 : tranche verticale crypto — commencée

- Fait : `crates/core` (événements, prix entiers) et `crates/book` (carnet L2, détection des trous et des croisements), avec leurs tests.
- Reste : connecteur, enregistrement Parquet, moteur de rendu, `GRAPH`, `TAPE`, `DOM`, état des sources, essai réel d'une heure.
