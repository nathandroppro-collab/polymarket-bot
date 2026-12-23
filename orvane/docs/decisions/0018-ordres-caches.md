# 0018. Niveaux rechargés et ordres cachés

Date : 23 décembre 2026. Phase 3, troisième bloc.

Un ordre iceberg ne montre qu'une partie de sa quantité et la renouvelle quand elle est servie. Le carnet public de Binance, d'OKX et d'Hyperliquid ne dit pas à qui sont les ordres : rien ne peut donc être `CONFIRMÉ`. Tout ce que montre `ICEBERG` est `ESTIMÉ`, avec un score, comme le demande le cahier des charges.

## Ce que disent les vraies données

Deux heures de bitcoin et d'ether, transaction par transaction :

- Les heures du carnet et des transactions concordent à moins d'une milliseconde : 99,3 % des prix échangés entre deux mises à jour figurent dans la suivante. Chaque transaction peut donc être rattachée à la mise à jour qui la contient.
- Un quart des prix touchés échangent plus que ce qui y était affiché cent millisecondes plus tôt. Ce ne sont presque jamais des icebergs : des ordres ont été posés et servis entre deux mises à jour. Compter ce volume comme « caché » serait faux.
- Aucun ordre agressif n'a rencontré trois parts égales de suite au même prix, la trace la plus nette d'un iceberg.

## Règle

Un niveau est suivi de sa première exécution jusqu'à ce que sa quantité affichée tombe à zéro. Il se recharge quand, entamé pendant une mise à jour, il finit plus haut que ce que les transactions lui laissaient, d'au moins un cinquième du plus gros montant affiché. Il est signalé si, ensemble :

- il s'est rechargé au moins deux fois sans jamais disparaître ;
- on y a échangé au moins 10 000 $, et 1,5 fois le plus gros montant jamais affiché ;
- ce montant affiché vaut au moins 1 000 $.

Il finit **épuisé** (servi jusqu'au bout), **retiré** (annulé), **plus touché** depuis un quart d'heure, ou **perdu de vue** après une coupure.

## Score

`0,45 × recharges / (recharges + 2) + 0,35 × volume + 0,2 × régularité`

- `volume` va de 0, quand on échange autant qu'affiché, à 1 à partir de quatre fois. Au-delà de dix fois, il vaut 0 : Binance limite un iceberg à dix parts, et un tel écart trahit plutôt un gros ordre éclair.
- `régularité` est la part des recharges revenues à la même taille, à 15 % près.

Deux recharges à peine au-dessus du seuil donnent environ 25 %, dix recharges égales pour cinq fois l'affiché environ 92 %.

## Ce que l'on voit sur le vrai marché

Sur dix heures enregistrées, une vingtaine de niveaux pour le bitcoin, la plupart d'une fraction de seconde à quelques secondes. Les vrais icebergs y semblent donc rares.

La détection a un prix : le moteur passe de 912 000 à 635 000 événements par seconde, pour un objectif de 200 000.

## Limites

- Plusieurs ordres ordinaires arrivés coup sur coup au même prix laissent la même trace.
- Le carnet d'Hyperliquid arrive deux fois par seconde seulement : ses détections sont moins sûres.
- BTC et ETH sont relus sur 24 heures à l'ouverture. Un autre marché, ou un replay, se suit depuis son ouverture.
- Les heures où Orvane était fermé n'ont pas de barre, au lieu d'un zéro.
