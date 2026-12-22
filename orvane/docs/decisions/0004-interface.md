# 0004. L'interface complète avant les moteurs

Date : 22 décembre 2026. Demande de l'utilisateur.

## Ordre des travaux

Le cahier des charges avance phase par phase. L'utilisateur a demandé de finir d'abord toute l'interface, pour la juger et la modifier tôt. La phase 2 reprend ensuite.

## Un écran sans source reste visible

La section 2 interdit les faux boutons et les données inventées. Un écran en attente respecte les deux : il montre ses rubriques, n'affiche que des tirets, nomme la source requise et la phase, et ses onglets fonctionnent. Il ne propose aucun bouton d'action. Le menu le distingue par un carré vide.

Le contenu fabriqué ne se charge que dans un navigateur, avec `?donnees-de-test`, sous le bandeau permanent.

## Des écrans décrits, pas codés

`screens/catalog.ts` décrit chaque écran par ses blocs (tableau, courbe, matrice, carte, surface, chiffres, fil). Changer une disposition ne touche que cette description, et un style corrigé l'est partout.

## Courbes

Un seul axe par graphique. Les séries utilisent quatre couleurs, contrôlées pour le contraste et le daltonisme en thème sombre et clair. Les couleurs d'achat et de vente restent réservées aux valeurs signées.

## Documents de l'utilisateur

Journal, portefeuille et calculs vont dans la table `kv` de la base locale, sous le préfixe `document.`. Les garder dans le panneau les aurait effacés à sa fermeture.
