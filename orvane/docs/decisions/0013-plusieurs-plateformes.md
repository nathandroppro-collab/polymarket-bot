# 0013. Contrats perpétuels et plusieurs plateformes

Date : 23 décembre 2026. Suite de la demande de brancher les sources gratuites, la crypto d'abord.

## Ce que chaque plateforme donne

| Plateforme       | Ce qu'Orvane y lit, sans clé                                                                                                                     |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| OKX              | 558 contrats perpétuels : carnet de 400 niveaux, transactions, barres, clôtures, positions ouvertes, financement, achats et ventes, liquidations |
| Hyperliquid      | 317 contrats perpétuels : carnet, transactions, barres, clôtures, financement ; financement prévu chez Binance et Bybit                          |
| Kraken Futures   | 213 contrats perpétuels et datés : cours, positions, financement                                                                                 |
| Deribit          | 229 contrats perpétuels et datés : cours, positions, financement                                                                                 |
| Coinbase, Kraken | Dix cryptomonnaies au comptant : meilleurs prix et carnet                                                                                        |

**OKX et Hyperliquid cotent aussi l'or, l'argent, le pétrole, le gaz, le cuivre, des centaines d'actions, le S&P 500, le Nasdaq 100, le Nikkei, l'euro, la livre et le yen.** L'order flow, le footprint et la heatmap de ces marchés ne demandent donc plus d'abonnement.

### Ce que sont ces contrats

- Un contrat perpétuel suit le marché officiel jour et nuit, grâce à un prix de référence et à un paiement régulier entre acheteurs et vendeurs, le financement.
- **Ses volumes et son carnet sont ceux de la plateforme**, pas ceux du CME, de l'ICE ou de New York. Pour l'or, OKX échange environ 300 millions de dollars par jour ; le marché officiel, bien davantage.
- L'interface écrit toujours « perpétuel » et le nom de la plateforme.

### Plateformes laissées de côté

Binance Futures et Bybit refusent les adresses américaines, dont celle d'où partent les essais. Rien n'est livré sans avoir été essayé : seul leur financement prévu s'affiche, relayé par Hyperliquid.

## Conditions d'usage

- OKX réserve ses données à un usage personnel et non commercial, sans redistribution. C'est l'usage d'Orvane.
- Les comptes européens d'OKX passent par une autre adresse. Orvane essaie l'adresse mondiale, puis celle-là, comme la documentation le prévoit. **Ce second chemin n'a pas pu être essayé.**
- Hyperliquid compte 1 200 points de requêtes par minute et par adresse. La lecture de l'historique en consomme la moitié. Après un refus, Orvane attend la minute suivante.

## Carnet

- **OKX** ne suit que ses 400 meilleurs niveaux de chaque côté. Quand le prix bouge, il oublie les plus éloignés. Orvane fait de même : la partie connue glisse, et ce qui en sort devient inconnu, pas vide.
- **Hyperliquid** donne 20 niveaux précis, puis 20 groupes de prix dix fois plus larges. Les deux sont réunis. Les champs qui signalent la vue large ne sont pas documentés : ils ont été observés le 23 décembre 2026. S'ils changent, il restera les 20 niveaux précis.

## Barres, achats et ventes

Ces plateformes ne disent pas quelle est la dernière transaction de chaque barre. Les barres arrivent donc entières, et sont remplacées à chaque envoi.

- **Le partage entre achats et ventes n'est affiché que s'il est sûr.** Il vient des statistiques d'OKX, ou des transactions quand Orvane les a toutes. Dans les deux cas, il doit redonner exactement le volume de la barre. Sinon, la barre est grise et son delta reste vide.
- Chez OKX, environ 30 % des barres quotidiennes et 20 % des anciennes barres de quatre heures ne tombent pas juste.
- Hyperliquid ne donne pas le montant échangé : le VWAP y est calculé au cours moyen des barres et porte la mention `ESTIMÉ`.
- Le delta cumulé commence à la première transaction connue quand le début du jour manque. Son titre donne l'heure.

### Transactions passées

- OKX : 250 000 par contrat au plus, en quatre minutes et demie. C'est la journée entière pour l'or, environ une heure pour le bitcoin.
- Hyperliquid : aucune. Le footprint commence à l'ouverture du panneau.

## Liquidations

- **Réelles** (`LIQUID`) : OKX les annonce en direct et n'en garde pas l'historique. Orvane les note tant qu'il est ouvert et les garde soixante jours. Les heures sans écoute sont grisées. OKX prévient que ce flux n'est pas le total de ses liquidations.
- **Probables** (`CRYPTO`, troisième onglet) : un modèle, toujours marqué `ESTIMÉ`. Chaque hausse horaire des positions ouvertes chez OKX depuis vingt jours est supposée prise au cours de l'heure, moitié à l'achat, moitié à la vente, selon une répartition de leviers à choisir. La marge de maintien supposée est de 0,5 %. Une baisse ferme toutes les positions au même prorata ; un niveau franchi disparaît. Personne ne publie les leviers réels : c'est une carte de zones, pas un chiffre.

## Calculs

- **Financement annuel** : taux payé, ramené à 8 760 heures. Celui de plusieurs plateformes est pondéré par leurs positions ouvertes.
- **Base annuelle** d'un contrat daté : écart au comptant × 365 / jours restants. À moins de sept jours de l'échéance, elle n'a plus de sens et n'est pas donnée.
- **Base à trois mois** : entre les deux échéances qui encadrent quatre-vingt-dix jours, au prorata. Rien si l'une manque.
- **Prime de Coinbase** : cours en dollars chez Coinbase contre celui de Binance, converti par le cours de l'USDT. L'heure en cours est écartée du graphique, car Coinbase la publie avec retard.
- **Écart entre plateformes** : acheter à la meilleure vente de l'une, vendre au meilleur achat de l'autre. Les quantités et les virements ne sont pas comptés.

### Frais proposés

Ils dépendent du pays et du compte, et se règlent dans l'écran. Valeurs de départ, pour un ordre immédiat à l'entrée :

| Plateforme | Frais  | Source                                                                                                                    |
| ---------- | ------ | ------------------------------------------------------------------------------------------------------------------------- |
| Binance    | 0,10 % | [aide de Binance](https://www.binance.com/en/support/faq/detail/e85d6e703b874674840122196b89780a)                         |
| OKX        | 0,20 % | [avis pour l'Europe](https://www.okx.com/en-us/help/important-notice-upcoming-spot-fee-adjustment-eea), 25 septembre 2026 |
| Coinbase   | 0,50 % | [annonce de Coinbase](https://www.coinbase.com/blog/were-lowering-fees-for-many-active-traders-on-coinbase-advanced)      |
| Kraken     | 0,80 % | [barème de Kraken Pro](https://www.kraken.com/pro/fees)                                                                   |

## Clôtures quotidiennes

- OKX : 600 jours de chaque contrat, en une minute.
- Hyperliquid : 400 jours des contrats qui échangent plus d'un million de dollars par jour, et de cinq autres (Nikkei, KOSPI, Nifty, livre, fioul), en six minutes et demie.
- Elles sont relues après minuit UTC et gardées sur le disque. Les cours s'affichent sans les attendre.
