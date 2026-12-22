# 0008. Options : Deribit

Date : 22 décembre 2026. Demande de l'utilisateur : un meilleur flux d'options, sans attendre la phase 6.

## Une seule source, gratuite et complète

Deribit publie sans clé la chaîne entière et chaque transaction de ses options sur Bitcoin et Ether, avec le côté agresseur. Les options sur actions demandent un abonnement (OPRA, Cboe) et ne donnent pas ce côté : elles restent en phase 6.

Conditions : l'usage des données de marché et des données dérivées est réservé à un usage personnel (clause 2.10 des [conditions de Deribit FZE](https://support.deribit.com/hc/en-us/articles/25944532191645-Deribit-Exchange-Membership-Terms-Deribit-FZE), version du 26 janvier 2026). Orvane ne les redistribue pas.

## Un flux, pas des demandes répétées

La [documentation](https://docs.deribit.com/articles/market-data-collection-best-practices) demande de recevoir en flux ce qui change sans cesse, et de réserver les requêtes aux instantanés et au passé.

| Donnée                                                   | Moyen                                                                   | Rythme         |
| -------------------------------------------------------- | ----------------------------------------------------------------------- | -------------- |
| Transactions                                             | flux `trades.option.BTC.100ms`, après lecture des 24 dernières heures   | à mesure       |
| Prix et volatilité de référence, indice                  | flux `markprice.options.btc_usd` et `deribit_price_index.btc_usd`       | chaque seconde |
| Offres, volumes, positions ouvertes, prix à terme        | `public/get_book_summary_by_currency`                                   | 15 s           |
| Indice de volatilité DVOL, clôtures du contrat perpétuel | `public/get_volatility_index_data`, `public/get_tradingview_chart_data` | 10 min         |

La liaison s'ouvre avec le premier écran d'options et se ferme une minute après le dernier. Après une coupure, ce qui manque est relu ; l'écran affiche `INTERROMPU` entre-temps.

## Ce qui est mesuré, ce qui est estimé

- Prix, volatilité implicite, volumes et transactions viennent de la bourse.
- **Les positions ouvertes ont 8 heures de retard** : Deribit les publie toujours ainsi. Chaque écran qui les montre ou les utilise porte `DIFFÉRÉ`.
- Les grecs viennent du modèle de Black, avec la volatilité et le prix à terme de la bourse.
- `GEX` et `GRECS` sont `ESTIMÉ` : aucune place ne publie la position des teneurs de marché. Trois hypothèses au choix : ils possèdent les calls et ont vendu les puts ; ils ont tout vendu ; ils portent l'inverse du flux des dernières 24 heures.
- `DISTRIB` est `ESTIMÉ` : la probabilité vient de la pente des prix d'options, après un lissage local. Rien n'est prolongé hors des prix d'exercice cotés.

## Réunir les exécutions

Les exécutions d'un même bloc ou d'une même stratégie forment une ligne. Sinon, deux exécutions du même contrat, dans le même sens et à moins d'une demi-seconde, comptent pour un seul ordre. Le nom de la stratégie se déduit de ses jambes ; une forme inconnue s'écrit « Sur mesure ».

## Limites

L'historique du flux n'est pas enregistré : il commence 24 heures avant l'ouverture de l'écran. Seuls BTC et ETH sont suivis.
