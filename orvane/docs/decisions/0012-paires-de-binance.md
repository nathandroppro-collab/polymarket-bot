# 0012. Toutes les paires de Binance

Date : 23 décembre 2026. L'utilisateur a demandé de brancher les sources gratuites, la crypto d'abord.

## Ce que Binance donne

| Besoin                                | Source                                             | Coût                                |
| ------------------------------------- | -------------------------------------------------- | ----------------------------------- |
| Cours de toutes les paires            | Flux `!miniTicker@arr`, après un relevé complet    | 10 Ko par seconde pour 1 386 paires |
| Règles de chaque paire                | `exchangeInfo`                                     | Une demande toutes les six heures   |
| Mille jours de clôtures, chaque paire | `klines`, une demande par paire                    | Deux minutes, une fois par jour     |
| Graphique, carnet, footprint, heatmap | Les flux de la décision 0003, ouverts à la demande | Une liaison par paire               |
| Capitalisations                       | CoinGecko, sans clé, mention obligatoire           | Quatre demandes par heure, espacées |

- Binance permet 6 000 points de requêtes par minute. La lecture de l'historique en consomme 600, celle des transactions passées au plus 3 000, toutes paires réunies.
- L'historique est relu après minuit UTC et gardé sur le disque. La première lecture prend deux minutes ; l'écran le dit, et les cours s'affichent sans l'attendre.
- Le flux s'arrête quand plus aucun écran ne le lit.

## Paires ouvertes à la demande

Bitcoin et Ether restent toujours ouverts et enregistrés. Toute autre paire s'ouvre quand un panneau la montre et se ferme trois minutes après la dernière lecture. Huit au plus à la fois.

- **Elles ne sont pas enregistrées.** Leur heatmap commence donc à l'ouverture du panneau, et `SOURCES` écrit « non enregistré ».
- **Une paire calme n'est pas une panne.** Certaines ne s'échangent que quelques fois par heure. Après trois secondes sans message, le moteur demande le carnet, les barres et la dernière transaction ; ensuite, les signaux de vie de la bourse suffisent à la tenir pour vivante.
- Le pas du carnet et l'échelle de la heatmap s'adaptent au cours : une paire à huit décimales s'ouvre sur assez de lignes pour se lire.

## Les actions sont des jetons

Binance cote 128 jetons d'actions et de fonds, les « bStocks ». Selon Binance, chacun est adossé à un titre gardé chez un dépositaire ; il se négocie jour et nuit, sans droit de vote. Je n'ai pas trouvé d'audit indépendant.

- L'interface dit « bStock » dans l'étiquette de qualité et l'explique dans la fiche. Volumes et carnet sont ceux du jeton, pas ceux de l'action.
- Ils se reconnaissent à un groupe de comptes, `TRD_GRP_261`, présent sur eux seuls le 22 décembre 2026. Ce n'est pas documenté : si Binance le change, ces jetons rejoindront les cryptomonnaies jusqu'à la correction.
- Le nom d'un titre n'est écrit que s'il est établi. Sinon, l'écran garde son code.

### Fractionnements

Binance ne corrige pas l'historique après un fractionnement ou un regroupement. Trois jetons sont concernés à ce jour : SNDK, SNXX et CYPH. Sans correction, SNXX aurait affiché +589 % sur 30 jours au lieu de −14 %.

- Ces marchés n'ont pas de pause : une clôture et l'ouverture suivante diffèrent de moins de 3 %. Un saut plus grand que 1,45 trahit un changement d'unité.
- Une variation de plus de 2,5 fois en un jour est aussi tenue pour un fractionnement, fait en pleine journée.
- **Rien de cela ne s'applique aux cryptomonnaies** : elles peuvent perdre 90 % en un jour, et l'une d'elles (SCR) a vraiment ouvert à moitié prix après sa pré-cotation.
- Le facteur retenu est le rapport usuel le plus proche. La fiche annonce la date et le facteur.

## Reconnaître une cryptomonnaie

Des centaines de codes sont partagés par plusieurs cryptomonnaies. Une capitalisation n'est donnée que si le code et le cours concordent, à un cinquième près. `1000SATS` compte pour mille SATS.

**Secteurs :** classement d'Orvane, écrit dans `pairs/sectors.ts`. Celui de CoinGecko demandait douze lectures de plus et était souvent refusé. Un code récent va dans « Autres cryptos ».

## Calculs

- **24 h** : variation donnée par la bourse. Au-delà, le cours du moment contre la clôture de minuit UTC. Une paire trop jeune n'a pas de variation sur toute la période.
- **RSI** : celui de Wilder sur 14 jours, le cours tenant lieu de clôture du jour. **Moyennes** : de même.
- **Volatilité** : écart type des rendements logarithmiques de 30 jours, multiplié par la racine de 365.
- **Activité** : montant échangé en 24 heures, contre la moyenne des 30 derniers jours.
- **Capitalisation** : quantité en circulation donnée par CoinGecko, au cours de Binance.
- **Rotation** : indices à poids égaux. Force : écart entre le rapport du secteur à la référence et sa moyenne de 60 jours. Élan : ce que cette force a gagné en 10 jours. C'est une formule d'Orvane, pas celle, déposée, des graphiques RRG.
- **Ampleur** : seulement les paires cotées aujourd'hui. Celles qui ont disparu manquent au passé, ce qui l'embellit ; l'écran le dit.
- **Régression** : moindres carrés sur les rendements quotidiens. `t` et Durbin-Watson sont donnés pour juger le résultat.
