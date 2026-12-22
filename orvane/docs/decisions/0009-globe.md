# 0009. Un globe pour naviguer

Date : 22 décembre 2026. Demande de l'utilisateur.

## Rôle

Le globe est une entrée dans le terminal, pas un décor. Un pays donne son heure, sa monnaie, sa banque centrale et ses bourses ouvertes ou fermées ; les rubriques autour mènent aux fonctions. Il montre le jour et la nuit et l'état des places boursières.

Une valeur économique par pays demande une source officielle : elle ne s'affiche qu'une fois celle-ci connectée.

## Bibliothèques

| Besoin                        | Choix                                                         | Licence                             |
| ----------------------------- | ------------------------------------------------------------- | ----------------------------------- |
| Projection, tracé, point visé | `d3-geo`                                                      | ISC                                 |
| Contours des pays             | `world-atlas` et `topojson-client`                            | ISC ; Natural Earth, domaine public |
| Monnaies, noms, fuseaux       | CLDR 49 et base de l'IANA, recopiés dans `globe/countries.ts` | Unicode ; domaine public            |

Le dessin est fait dans un canevas 2D. Un moteur 3D (three.js, Cesium) pèse plusieurs centaines de Kio et n'apporterait que l'éclairage. Rien n'est chargé depuis l'extérieur : le globe marche sans réseau. Les contours ne sont lus qu'à sa première ouverture.

## Limites

- Les frontières sont celles de Natural Earth, qui suit le contrôle de fait. Orvane ne prend pas position.
- Les horaires des bourses ignorent les jours fériés, et l'écran le dit.
