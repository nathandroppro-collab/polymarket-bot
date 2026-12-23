# 0014. Réseaux, stablecoins, finance décentralisée et sentiment

Date : 23 décembre 2026. Troisième et dernier bloc crypto des sources gratuites.

## Sources

| Source         | Ce qu'Orvane y lit                                                         | Conditions                                    |
| -------------- | -------------------------------------------------------------------------- | --------------------------------------------- |
| Coin Metrics   | Bitcoin depuis 2011, Ethereum depuis 2015 : onze mesures par jour          | CC BY-NC 4.0 : non commercial, source à citer |
| mempool.space  | Transactions en attente, frais, difficulté, puissance de calcul, mineurs   | Service public ; une lecture par minute       |
| DefiLlama      | Dépôts, protocoles, frais, bourses décentralisées, stablecoins, placements | Source à citer                                |
| alternative.me | Indice « peur et avidité », chaque jour depuis février 2018                | Source à citer à côté du chiffre              |

Glassnode, prévu au départ, est payant. Coin Metrics donne gratuitement l'essentiel : cours réalisé, avoirs et flux des plateformes.

## Avoirs des plateformes : une estimation

Aucune chaîne ne dit à qui appartient une adresse. Coin Metrics reconnaît celles des plateformes ; ses chiffres sont donc une estimation, et changent encore quelques jours après leur parution. L'écran porte la mention `ESTIMÉ`.

**Un portefeuille déplacé ressemble à un retrait massif.** En cinq journées, entre le 10 et le 18 décembre 2026, plus de 600 000 bitcoins semblaient quitter les plateformes ; après les deux premières, leurs avoirs remontaient d'autant. Affichés tels quels, ces chiffres auraient été faux.

- Un jour où plus de 1,2 % des avoirs bougent est grisé, et écarté du flux net et de ses moyennes. Un jour ordinaire en déplace 0,1 %.
- Le nombre de jours écartés est affiché. La courbe des avoirs reste celle de la source.
- De vrais événements dépassent parfois ce seuil, comme la chute de FTX en novembre 2022. Ils sont grisés aussi, donc visibles.

## Calculs

- **Cours réalisé** : cours divisé par le MVRV, soit le prix moyen auquel les pièces ont bougé pour la dernière fois.
- **Gain latent** : 1 − 1 / MVRV, en % de la valeur totale.
- **Puell** : émission du jour en dollars, contre sa moyenne d'un an.
- **Revenu des mineurs** : frais et pièces neuves du jour, divisés par la puissance de calcul en pétahash par seconde.
- **Place d'une jauge** : part de ses valeurs passées au plus égales à la dernière.
- **Humeur d'Orvane** : moyenne des places de six jauges, sur 100. C'est un calcul d'Orvane, toujours marqué `ESTIMÉ`, montré à côté de l'indice d'alternative.me et jamais mélangé avec lui.
- **Ce que le bitcoin a fait ensuite** : variation médiane et part de hausses, 30 et 90 jours après chaque jour d'une zone. Les jours d'une même zone se suivent : le nombre d'épisodes est bien plus petit que le nombre de jours, et l'écran le dit.
- **Frais par an** d'un protocole : ceux des trente derniers jours, ramenés à l'année et rapportés aux dépôts.

## Choix

- **Familles de protocoles** : classement d'Orvane, fait des catégories de DefiLlama. Plateformes centralisées, ponts et réseaux n'y sont pas : ce ne sont pas des protocoles de finance décentralisée.
- **Montant d'un stablecoin** : au pair pour ceux qui visent un dollar, au cours du jour pour les autres monnaies.
- **Placements** : seulement ceux de plus de dix millions de dollars que DefiLlama ne juge pas aberrants. L'écran rappelle qu'un rendement élevé paie un risque.
- **Échelle logarithmique** pour les cours sur plusieurs années : une même hauteur y vaut un même pourcentage.
