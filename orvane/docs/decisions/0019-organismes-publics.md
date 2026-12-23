# 0019. Volatilité, États, énergie, récoltes, météo et annonces

Date : 23 décembre 2026. Neuf écrans qui attendaient une source en ont une, publique et gratuite.

## Sources

| Écran         | Source                                                                                       | Conditions                                                                                 |
| ------------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `VIX`         | Cboe : neuf indices de volatilité et le S&P 500, clôtures                                    | Une copie, usage personnel et non commercial                                               |
| `SOUVERAINS`  | Fed, Bundesbank, ministère des Finances du Japon, Banque d'Angleterre, Banque du Canada, BCE | Libres, source à citer ; les taux canadiens sont pour consultation personnelle             |
| `CONSENSUS`   | Fed (projections du comité), BCE (projections et enquête), Banque mondiale                   | Domaine public ; libre avec la source ; CC BY 4.0                                          |
| `STOCKS`      | EIA : rapport pétrolier et stocks de gaz                                                     | Domaine public                                                                             |
| `ELECTRICITE` | Energy-Charts.info (Fraunhofer ISE)                                                          | CC BY 4.0 pour la plupart des zones, usage privé pour les autres, deux demandes par minute |
| `AGRI`        | USDA, base PSD                                                                               | Domaine public                                                                             |
| `METEO`       | NOAA (degrés-jours) et Open-Meteo (prévisions)                                               | Domaine public ; CC BY 4.0, non commercial, 10 000 demandes par jour et par adresse        |
| `ACTU`        | Fils de la Fed, de la BCE, des banques d'Angleterre et du Canada, annonces d'OKX et Deribit  | Titres et résumés seulement, avec le lien d'origine                                        |
| `DECOUVERT`   | FINRA, fichiers que l'utilisateur télécharge lui-même                                        | Usage personnel ; **collecte par un programme interdite**                                  |

Rien de tout cela n'est redistribué. La démonstration et les essais n'emploient que des chiffres inventés, et le dépôt ne contient aucune ligne de ces sources.

## Ventes à découvert : pourquoi Orvane ne va pas les chercher

Un premier lecteur prenait seul les fichiers de la FINRA. Ses [conditions d'utilisation](https://www.finra.org/terms-of-use) interdisent de surveiller ou de copier son site avec un programme. Ce lecteur a donc été retiré.

- L'utilisateur télécharge un relevé dans son navigateur, puis l'ajoute dans `DECOUVERT`. Un seul fichier suffit pour les classements : il donne la position, celle d'avant et le volume moyen. Vingt-quatre donnent un an.
- Le fichier est reconnu à son en-tête, réduit aux titres cotés dont la position dépasse 100 000 actions, et gardé sur la machine.
- La FINRA offre aussi un accès automatique gratuit, avec une clé personnelle. Il viendra avec le trousseau du système, en phase 4.

## Choix

- **Fichiers plutôt que clé** pour l'EIA : `ir.eia.gov` publie les mêmes chiffres sans inscription, à l'heure de parution. Le gaz est un classeur Excel ancien, lu par `calamine` ; les récoltes sont des archives, lues par `zip`. Ce sont les deux seuls ajouts.
- **Pas de MOVE, d'indice de volatilité obligataire** : il appartient à ICE et n'est pas gratuit. L'alias a disparu de `VIX`.
- **Pas de prix du carbone en direct** : l'écran s'appelle maintenant « Électricité ». Le prix que la BCE retient comme hypothèse se lit dans `CONSENSUS`.
- **Le consensus des économistes reste payant.** À sa place : ce que disent les membres du comité de la Fed, les services de la BCE, une soixantaine de prévisionnistes qu'elle interroge, et la Banque mondiale. Ce sont des avis publiés, étiquetés avec leur auteur et leur date.
- **Zone euro** : seule l'Allemagne publie une courbe quotidienne libre. Les autres pays ont la moyenne du mois à dix ans, celle des critères de convergence. Leur écart se calcule contre la moyenne allemande du même mois, jamais contre le taux du jour.
- **Agences de presse** : absentes. Leurs dépêches sont sous licence.

## Calculs

- **Volatilité réalisée** : écart type des vingt dernières variations du S&P 500, sur 252 séances par an.
- **Rang** : part des séances passées où l'indice était plus bas.
- **Ce que le S&P 500 a fait ensuite** : moyennes depuis 1990, sans dividendes. Les périodes se recouvrent ; l'écran dit que c'est un repère et non un signal. La courbe moyenne ne prend que les séances dont l'année suivante est entièrement connue.
- **Habitude de saison d'un stock** : moyenne, plus bas et plus haut de la même semaine sur les cinq années pleines d'avant. Une semaine que les cinq années ne couvrent pas toutes n'a pas d'habitude.
- **Jours de consommation** : stock divisé par la demande moyenne de quatre semaines.
- **Division d'actions** : les positions d'avant sont comptées en anciennes actions. Aucune variation n'est calculée au travers, et le graphique marque la date.
- **Récoltes** : le coton passe de balles de 480 livres en tonnes, le café de sacs de 60 kg. La dernière campagne est une estimation de l'USDA.
- **Fin de validité** : la Banque d'Angleterre change de fournisseur de taux ; ses prochaines courbes sont annoncées pour le 4 janvier 2027.

## Contrôles

- Chaque lecteur a ses essais sur des fichiers inventés, à la forme exacte de la source.
- Les médianes et les points de la Fed du 9 décembre 2026 ont été comparés à la page officielle.
- Vingt-quatre réunions de la Fed lues, depuis mars 2021 : jusqu'en 2021, les fourchettes s'écrivent avec un trait d'union.
- `www.eia.gov` et `www.imf.org` refusent l'adresse de la machine d'essai ; rien n'en dépend.
