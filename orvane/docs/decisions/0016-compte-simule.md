# 0016. Compte simulé, exécution et algorithmes

Date : 23 décembre 2026. Phase 3, deuxième bloc.

**Aucun ordre ne part vers une bourse.** Le module `crates/execution` ne contient aucun code de réseau : il ne connaît que des carnets, des transactions et un registre.

## Où vit le compte

- Dans le moteur, relié à chaque marché : il voit les mêmes événements que les écrans, dans le même ordre. Les écrans fermés n'y changent rien.
- Presque toujours, aucun marché n'est suivi : le lien coûte alors un test par événement. Débit mesuré avec lui : 912 000 événements par seconde, écriture comprise (objectif : 200 000).
- L'état est gardé dans `compte/compte.json`, et chaque action dans `compte/journal.jsonl`, qui n'est jamais réécrit.
- Le même module servira au replay, avec un compte et un journal séparés.

## Comment un ordre s'exécute

Un ordre simulé n'existe pas dans le vrai carnet. Chaque hypothèse est donc prise du côté défavorable.

- **Délai** : 100 ms entre l'envoi et l'arrivée, réglable. Une modification et une annulation prennent le même temps ; un ordre peut s'exécuter avant qu'elles arrivent. Un ordre au marché déjà parti ne se rattrape pas.
- **Ordre immédiat** : il parcourt les niveaux du vrai carnet. Ce qu'il y prend n'est pas compté une seconde fois pendant une seconde. Au-delà de la partie connue du carnet, le reste est annulé.
- **Ordre au repos** : il se place derrière tout ce qui est affiché à son prix, et n'est servi que par les transactions qui dépassent cette file. Les annulations des autres sont supposées venir de derrière lui. Un cours plus lointain prouve que son prix a été entièrement servi.
- **Stop** : déclenché par une transaction réelle, il n'obtient jamais mieux que le prix de cette transaction, même si le carnet, plus ancien, en montre un meilleur.
- **Sorties** : le stop et les objectifs sont posés à mesure que l'entrée s'exécute, pour la quantité exécutée. L'exécution de l'un réduit l'autre d'autant.

## Coupures et redémarrages

Hors de vue du marché, rien n'est décidé. Au retour, le compte relit les barres depuis la coupure et reconstitue ce qui se serait passé :

- un stop est supposé touché avant un objectif de la même barre ;
- une barre ouverte plus loin que le stop l'exécute à son ouverture ;
- un ordre limite n'est servi que si le cours est allé plus loin que son prix.

Ces exécutions portent la mention `ESTIMÉ`. Un algorithme ne repart jamais seul après un redémarrage.

## Frais

Un coût nul par défaut est interdit par le cahier des charges. Valeurs de départ, pour un compte ordinaire, réglables :

| Marché                            | Au repos | Immédiat | Source                                                                                     |
| --------------------------------- | -------- | -------- | ------------------------------------------------------------------------------------------ |
| Binance au comptant               | 0,10 %   | 0,10 %   | [barème de Binance](https://www.binance.com/en-JP/fee/trading)                             |
| Perpétuels d'OKX                  | 0,02 %   | 0,05 %   | [aide d'OKX](https://www.okx.com/en-us/help/how-to-calculate-the-contract-transaction-fee) |
| Cryptos d'Hyperliquid             | 0,015 %  | 0,045 %  | [barème d'Hyperliquid](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/fees)       |
| Indices et matières d'Hyperliquid | 0,03 %   | 0,09 %   | le même : l'exploitant de ces marchés peut ajouter autant que la plateforme                |

- Financement des contrats perpétuels : payé à l'heure prévue, au dernier taux lu avant elle.
- Vente à découvert au comptant : intérêt de 10 % par an. **C'est une hypothèse** ; aucune source gratuite ne donne le taux réel d'un compte.
- USDT et USDC valent un dollar.

## Risque

- Avant chaque envoi : perte du jour, montant de l'ordre, exposition, ordres par seconde, blocage. Fermer une position reste toujours permis.
- La perte du jour, comptée depuis minuit UTC, ferme tout et bloque jusqu'au lendemain. Lever le blocage à la main ne sert à rien tant que la perte est là.
- Sous 1 % de l'exposition, le compte est liquidé.
- Un même envoi répété, après une réponse perdue, ne crée qu'un ordre.
- **Taille par risque** : la perte au stop, frais d'entrée et de sortie compris, vaut la part choisie du capital.

## Mesure du coût

Chaque ordre garde le milieu du carnet à la décision puis à l'arrivée, et le meilleur prix d'en face. Le coût se décompose sans reste : délai, écart, profondeur ou attente, frais. `EXECUTION` compare aussi, avant l'envoi, ce que coûterait un ordre sur plusieurs plateformes.

## Algorithmes

- TWAP et VWAP : tranches dont l'heure est légèrement décalée. Le VWAP suit le volume moyen de chaque heure sur vingt jours ; sur moins d'une heure, il ressemble donc à un TWAP.
- Part du volume : une fraction de ce que le marché échange depuis le départ.
- Iceberg : la partie affichée n'est renouvelée qu'une fois entièrement servie, et repart au bout de la file.
- Chaque tranche passe par les mêmes limites qu'un ordre du ticket. Un refus met l'algorithme en pause et dit pourquoi.

## Vérification

- 34 essais calculés à la main, et 400 suites d'événements tirées au hasard où l'argent, les positions et les frais doivent toujours se retrouver.
- Sur le vrai marché : achat de bitcoin, vente d'or et du S&P 500, ordre au repos servi par petits morceaux derrière la file, position retrouvée après un redémarrage.

## Limites

- Un gros ordre simulé ne fait pas bouger le marché.
- Le carnet d'Hyperliquid n'a que vingt niveaux par côté : un ordre plus gros n'y est servi qu'en partie.
- Seize marchés au plus restent ouverts en même temps, en plus de BTC et d'ETH : écrans, alertes et compte ensemble.
