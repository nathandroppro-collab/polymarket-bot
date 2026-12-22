# 0011. Statistiques officielles

Date : 22 décembre 2026. L'utilisateur veut un terminal plus proche de Trade Sider, Bloomberg et Andra : taux, inflation, probabilités des banques centrales, fiches par pays, globe qui affiche des données.

## Sources

Toutes sont publiques, gratuites et sans clé.

| Source                               | Données                                                                  | Pourquoi celle-là                                   |
| ------------------------------------ | ------------------------------------------------------------------------ | --------------------------------------------------- |
| Réserve fédérale (fichiers préparés) | Rendements depuis 1962, réunions du comité                               | Toute l'histoire en un seul fichier                 |
| Trésor américain                     | Courbes nominale et réelle                                               | Un jour plus frais que la Fed ; échéances courtes   |
| Fed de New York                      | SOFR, EFFR, fourchette cible, prises en pension                          | C'est elle qui calcule ces taux                     |
| Banque des règlements internationaux | Taux directeurs, inflation, changes effectifs, logement, crédit et dette | Un seul format pour 49 banques centrales et 64 pays |
| Banque mondiale                      | PIB, chômage, population, commerce                                       | Presque tous les pays, depuis 1990                  |
| Polymarket                           | Décisions attendues des banques centrales                                | Seule source gratuite trouvée                       |

- **La BRI plutôt que la BCE.** Le service de la BCE n'a répondu qu'une fois sur trois pendant les essais.
- **Des marchés prédictifs plutôt que les contrats à terme sur les fed funds.** Aucune source gratuite de ces contrats n'a été trouvée. Une probabilité affichée est donc un avis de parieurs, et l'écran donne le volume qui la porte.
- **Pas encore de FRED ni d'EIA**, qui demandent une clé, donc le trousseau du système. Pas de SEC EDGAR, qui demande une adresse de contact : c'est à l'utilisateur d'en décider.

## Lecture

- Rien n'est demandé tant qu'aucun écran ne le montre.
- Chaque réponse est gardée dans le dossier `officiel`, avec son heure. Elle s'affiche tout de suite à l'ouverture suivante, puis se renouvelle à son rythme : 30 minutes pour la courbe du Trésor, 3 heures pour les taux directeurs, une semaine pour la Banque mondiale. Les probabilités se relisent chaque minute et ne sont pas gardées.
- Six demandes à la fois au plus. Après un échec, l'écran garde les derniers chiffres, passe à `INTERROMPU` et dit pourquoi.
- L'interface envoie l'heure de la réponse qu'elle a déjà ; le moteur ne renvoie les données que si elles ont changé.
- Trois ajouts en Rust : `csv` et `quick-xml` pour lire les fichiers, la décompression `gzip` de `reqwest` pour en réduire la taille.

## Qualité affichée

- `FIN DE JOUR` : chiffre quotidien. `DIFFÉRÉ` : chiffre mensuel, trimestriel ou annuel, ou relevé. `ESTIMÉ` : calculé ici.
- Une étiquette par organisme, avec la date de son dernier chiffre et l'heure de lecture.

## Calculs

- **Taux réel** : taux directeur moins dernière inflation publiée sur un an.
- **Probabilités** : les cinq prix d'une question sont ramenés à 100 %. Baisse, statu quo et hausse en sont les sommes ; « 50 et plus » compte pour 50. Une question dont un libellé n'est pas reconnu est écartée.
- **Taux attendu** après chaque réunion : taux actuel plus la somme des variations attendues.
- **Date d'une décision** : la nouvelle fourchette s'applique le lendemain ; l'écran donne la veille. Au-delà de deux ans, la BRI ne donne que le mois.
- **Fin de mois** : « un an avant » le 28 février 2025 est le 29 février 2024, sinon on comparerait à janvier.
- **Récessions** : dates du NBER, écrites dans le code. Une nouvelle récession devra y être ajoutée.

## Globe

La teinte suit la racine de la valeur, entre le 5e et le 95e centile : un pays extrême n'éteint pas les autres. Elle suit le logarithme pour le PIB. Une valeur signée va du corail au bleu canard, avec zéro au milieu. Un pays sans chiffre récent n'est pas teinté.

## Contrôles

- 2 662 rendements comparés entre le Trésor et la Fed : tous identiques.
- Taux directeur américain de la BRI égal au milieu de la fourchette de la Fed de New York aux six derniers changements.
