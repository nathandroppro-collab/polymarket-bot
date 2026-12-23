# 0011. Statistiques officielles

Date : 22 décembre 2026. L'utilisateur veut un terminal plus proche de Trade Sider, Bloomberg et Andra : taux, inflation, probabilités des banques centrales, fiches par pays, globe qui affiche des données.

## Sources

Toutes sont publiques, gratuites et sans clé.

| Source                               | Données                                                                  | Pourquoi celle-là                                   |
| ------------------------------------ | ------------------------------------------------------------------------ | --------------------------------------------------- |
| Réserve fédérale (fichiers préparés) | Rendements depuis 1962, devises, bilan, monnaie, agenda, discours        | Toute l'histoire en un seul fichier                 |
| Trésor américain                     | Courbes nominale et réelle                                               | Un jour plus frais que la Fed ; échéances courtes   |
| Fed de New York                      | SOFR, EFFR, fourchette cible, prises en pension                          | C'est elle qui calcule ces taux                     |
| Banque des règlements internationaux | Taux directeurs, inflation, changes effectifs, logement, crédit et dette | Un seul format pour 49 banques centrales et 64 pays |
| Banque mondiale                      | PIB, chômage, population, commerce, parités                              | Presque tous les pays, depuis 1990                  |
| Bureau of Labor Statistics           | Emploi, salaires et prix américains, poste par poste                     | C'est lui qui les mesure                            |
| CFTC                                 | Positions sur 42 contrats à terme                                        | Seule source de ces relevés                         |
| Trésor américain, Fiscal Data        | Adjudications, dette fédérale et son taux moyen                          | Publication d'origine                               |
| Binance                              | Clôtures de vingt paires depuis leur cotation                            | Déjà la source du marché                            |
| Polymarket                           | Décisions attendues, statistiques attendues, autres questions            | Seule source gratuite trouvée                       |

- **La BRI plutôt que la BCE.** Le service de la BCE n'a répondu qu'une fois sur trois pendant les essais.
- **Des marchés prédictifs plutôt que les contrats à terme sur les fed funds.** Aucune source gratuite de ces contrats n'a été trouvée. Une probabilité affichée est donc un avis de parieurs, et l'écran donne le volume qui la porte.
- **Des marchés prédictifs aussi pour les statistiques à venir.** Le consensus des économistes est payant. L'agenda donne donc l'issue que les parieurs jugent la plus probable, et le dit.
- **Le prix d'une réponse suit la règle de Polymarket** : le milieu de l'achat et de la vente, ou le dernier échange quand plus de 10 points les séparent. Une réponse sans offre ni échange n'est pas affichée : la source lui donne 0,5 par défaut, ce n'est pas un avis.
- **Pas encore de FRED**, qui demande une clé, donc le trousseau du système. Les fichiers de l'EIA, eux, se lisent sans clé : voir la [décision 0019](0019-organismes-publics.md). La SEC, qui demande une adresse de contact, est venue ensuite : voir la [décision 0020](0020-comptes-des-societes.md).

## Lecture

- Rien n'est demandé tant qu'aucun écran ne le montre.
- Chaque réponse est gardée dans le dossier `officiel`, avec son heure. Elle s'affiche tout de suite à l'ouverture suivante, puis se renouvelle à son rythme : 30 minutes pour la courbe du Trésor, 3 heures pour les taux directeurs, une semaine pour la Banque mondiale. Les probabilités se relisent chaque minute et ne sont pas gardées.
- Le BLS accepte 25 demandes par jour et par adresse sans clé : une seule demande pour les 24 séries, toutes les 12 heures.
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
- **Probabilité de récession** : modèle d'Orvane, calculé à l'ouverture de l'écran. Il relie l'écart entre les taux à 10 ans et à 1 an au fait qu'une récession soit en cours douze mois plus tard (probit, mois par mois depuis 1962 ; un an ajouté pour laisser au NBER le temps de dater). Il est marqué `ESTIMÉ`. Les coefficients publiés par la Fed de New York n'ont pas pu être vérifiés : ils ne sont pas repris.
- **Inflation américaine** : celle de la BRI, longue, prolongée par le BLS, qui publie des semaines plus tôt.
- **Mois absents** : le BLS n'a jamais publié l'enquête auprès des ménages ni les prix d'octobre 2025. Une variation qui en a besoin reste vide ; elle ne prend pas le mois voisin.
- **Force d'une devise** : moyenne géométrique de ses variations contre les neuf autres. Elle ne dépend pas de la monnaie de compte.
- **Panier de portage** : trois monnaies aux taux les plus hauts achetées, trois aux plus bas vendues, revu chaque fin de mois, sans frais. C'est une illustration, pas une stratégie testée.
- **Saisonnalité** : le mois en cours se montre, mais ne compte pas dans les moyennes. Le parcours moyen d'une année est une moyenne de logarithmes.
- **Positions de la CFTC** : la variation d'une semaine compare à sept jours plus tôt, car il y a deux relevés par semaine depuis décembre 2026.

## Codes de pays

La BRI et la Banque mondiale n'ont pas les mêmes. « XM » est la zone euro pour la première, les pays à faible revenu pour la seconde, qui note la zone euro « XC ». Le connecteur traduit, et un test garde de vraies lignes des deux groupes. Les réponses enregistrées avant cette correction sont ignorées : leur format est passé à 2.

## Globe

La teinte suit la racine de la valeur, entre le 5e et le 95e centile : un pays extrême n'éteint pas les autres. Elle suit le logarithme pour le PIB. Une valeur signée va du corail au bleu canard, avec zéro au milieu. Un pays sans chiffre récent n'est pas teinté.

## Contrôles

- 2 662 rendements comparés entre le Trésor et la Fed : tous identiques.
- Taux directeur américain de la BRI égal au milieu de la fourchette de la Fed de New York aux six derniers changements.
- Clôtures de vingt paires de Binance : aucun jour manquant depuis leur cotation.
