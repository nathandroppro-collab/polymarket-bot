# 0010. Heatmap refaite, carnet et signaux

Date : 22 décembre 2026. L'utilisateur a jugé la première heatmap mauvaise et demandé un rendu à la manière de Bookmap, avec ses réglages.

## Heatmap

- **Plusieurs couleurs, toujours sur fond sombre.** La règle d'une seule couleur par grandeur (0005) cède ici : sur une image aussi dense, un mur doit se voir de loin. La luminosité croît quand même du vide au plus gros ordre, et la légende donne les valeurs. Trois palettes à une seule teinte restent au choix. Le thème clair ne change pas la heatmap.
- **L'échelle suit ce qui est visible.** Les seuils bas et haut sont des centiles des quantités affichées, et se règlent.
- **Le lissage ne touche que l'image.** Il est fait par la carte graphique. Le curseur donne toujours la quantité exacte enregistrée.
- **Cinq modèles** : Standard, Murs, Échanges, Complet, Sobre. Chaque réglage reste modifiable ensuite.
- Marques bas, droite et haut : volume, delta ou delta cumulé ; carnet en direct et volume échangé par prix ; bulles pleines, partagées entre achats et ventes, ou en anneau.

## Carnet et transactions

- **Mur** : quantité d'au moins 3, 5 ou 10 fois la moyenne des lignes visibles du même côté.
- **Équilibre** : part des achats dans les quantités visibles du carnet, ou dans le montant échangé sur dix secondes.

## Signaux (`SIGFLUX`)

L'écran liste ce que `FLOW` dessine : gros ordres, absorptions, suites de déséquilibres, divergences, épuisements, extrêmes fragiles (définitions dans 0006). Un signal est un fait passé, pas un conseil. La barre en cours n'en donne aucun, sauf gros ordres et absorptions, qui ne dépendent pas des barres.

Le côté indiqué est celui qui agit (gros ordre, suite), qui tient (absorption) ou qui reprend la main (divergence, épuisement, extrême fragile).

## Un panneau caché ne se dessine pas

Un onglet caché n'a pas de style calculé. Une hauteur de ligne lue à ce moment-là n'est pas un nombre, et une boucle de regroupement ne finissait jamais : toute la page se figeait. Les surfaces relisent maintenant leur style au retour à l'écran, et les calculs de pas refusent une valeur non finie. Un test cache la heatmap, change un réglage et la rouvre.
