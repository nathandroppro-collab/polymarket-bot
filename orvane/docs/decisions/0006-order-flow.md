# 0006. Définitions de l'order flow et rendu

Date : 22 décembre 2026. Phase 2.

Plusieurs termes de l'order flow n'ont pas de définition officielle. Voici celles d'Orvane. Chacune est vérifiée par un cas calculé à la main dans les tests.

## Signaux du footprint

Ils ne portent que sur des barres terminées dont toutes les transactions sont connues, avec au moins six lignes échangées.

- **Extrême fragile** (deux traits) : la ligne extrême a échangé au moins autant que la moyenne des lignes de la barre. L'enchère s'est arrêtée en plein échange.
- **Épuisement** (chevron) : le volume du côté qui poussait baisse sur les trois dernières lignes et finit au quart, ou moins, de sa moyenne.
- **Absorption** (double anneau) : même règle que la heatmap (décision 0005). C'est une estimation.

Les deux premiers dépendent de la hauteur des lignes choisie : changer le regroupement peut les faire apparaître ou disparaître. L'aide du bouton « Signaux » le dit.

## POC

- **POC du jour** : à la fin de chaque barre, le prix le plus échangé depuis minuit UTC. Il ne se déplace que si un autre prix le dépasse strictement. Il n'est tracé que si toutes les transactions du jour sont connues.
- **POC vierge** : POC d'un jour passé que les barres de 15 minutes n'ont plus touché depuis la fin de ce jour. La recherche remonte aussi loin que ces barres, soit environ dix jours.

## Exact ou estimé

Un profil est exact quand toutes ses transactions sont connues. Sinon, il est tiré de barres, dont le volume est réparti entre leur bas et leur haut, et l'écran affiche `ESTIMÉ`. Cela vaut pour la veille, la semaine, 5 jours, 20 jours, le mois, les POC vierges et les zones anciennes.

## Zone

`Maj` + glisser choisit une période du graphique et affiche son profil. Terminée sur la dernière barre, la zone suit le direct : elle sert alors de profil ancré. Elle est enregistrée avec l'espace de travail.

## Le rendu reste sur le fil principal

La décision 0003 demandait de réexaminer un worker avec `OffscreenCanvas`. Il n'est pas retenu : WebKitGTK n'offre toujours pas WebGL2 hors écran, et dessiner la heatmap prend 1 à 3 ms en médiane sur 16,6. Sans carte graphique, le temps passe dans la composition de la fenêtre, qu'un worker ne déplacerait pas.
