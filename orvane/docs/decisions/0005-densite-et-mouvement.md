# 0005. Densité, menu fixe et mouvement

Date : 22 décembre 2026. Demandes de l'utilisateur après les premières captures : couleurs gardées, densité d'un terminal professionnel, menu toujours visible, bien plus de fonctions, interface un peu futuriste, interactive et fluide.

## Densité et menu

La densité compacte (12 px, lignes de 20 px) devient celle d'origine. Le menu ne se masque plus. Avec 159 fonctions, il a une recherche et des rubriques repliables, et il signale les fonctions ouvertes et la fonction active.

## Mouvement

La section 5 de SPEC.md demande une interface calme, sans ombre ni dégradé décoratif. Le mouvement respecte cette règle : il est court (120 à 220 ms, 900 ms pour la recherche de source à l'ouverture), porte sur la position et l'opacité, et montre ce qui vient de changer. Le trait et les coins de cuivre désignent le panneau actif. Le réglage « Animations » les coupe ; la préférence du système aussi.

**Aucune animation en boucle.** Un voyant qui pulsait sans fin forçait WebKitGTK à recomposer la fenêtre à chaque image. Sans carte graphique, le temps d'image médian passait de 38-40 ms à 76-84 ms. Avec une impulsion limitée, il est de 34-35 ms, contre 34-36 ms animations coupées.

## Panneaux qui se répondent

Viser un point dans un panneau de marché le montre dans tous les panneaux du même instrument. Les courbes aux mêmes dates partagent leur repère.

## Absorption

Une absorption est une estimation, et l'infobulle le dit. Règle : dans un bloc de 10 secondes, le volume agressif des deux cases extrêmes vaut au moins deux fois le volume contraire, et le bloc suivant ne franchit pas cet extrême. Sa force est le rapport entre ce volume et la moyenne de l'heure qui précède. Elle s'affiche à partir de 5 par défaut. Le double anneau prend la couleur du côté passif, celui qui a tenu.
