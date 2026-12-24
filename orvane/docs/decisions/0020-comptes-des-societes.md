# 0020. Comptes et publications des sociétés : SEC EDGAR

Date : 24 décembre 2026. Treize écrans d'entreprise ont une source : `FUND`, `RATIOS`, `PAIRS`, `RESULTATS`, `DIVIDENDES`, `RACHATS`, `DETTE`, `DEFAUT`, `DOCS`, `EVENTS`, `SECTORIEL`, `ACTSCAN` et `CALRES`. `VALO`, `CMPC` et `SANTE` peuvent reprendre les mêmes comptes.

## Source

- **`data.sec.gov`**, l'[interface officielle](https://www.sec.gov/search-filings/edgar-application-programming-interfaces) de la SEC, sans clé. Deux réponses par société : ses mille derniers dépôts, et tous les chiffres qu'elle a publiés sous une forme lisible par une machine. Relues toutes les six heures quand un écran les montre.
- **Conditions** : [information publique](https://www.sec.gov/about/privacy-information), libre de copie, la SEC citée. [Dix demandes par seconde](https://www.sec.gov/search-filings/edgar-search-assistance/accessing-edgar-data) au plus : Orvane en fait huit.
- **Adresse de contact** : la SEC demande à tout programme de dire qui l'emploie. `data.sec.gov` répond sans adresse, `www.sec.gov` refuse. L'adresse se saisit dans `REGLAGES`, vide au départ. Elle n'est envoyée qu'aux machines de `sec.gov`, jamais écrite dans un journal ni dans le dépôt.

## Liste des sociétés

`companies/list.txt` : 5 944 sociétés avec symbole, nom, numéro et activité, de la plus grande à la plus petite. Elle vient de `data.sec.gov`, relevée le 23 décembre 2026. La SEC publie sa liste officielle sur `www.sec.gov`, qui refuse un programme sans adresse. Une société cotée depuis, ou dont le bilan n'a pas encore paru, manque donc.

L'ordre vient du flottant déclaré, sinon du total des actifs. Il ne sert qu'à classer les recherches et à choisir des comparables ; aucun écran ne le donne comme une valeur en bourse.

## Lecture des comptes

- Chaque poste a plusieurs noms possibles, américains ou IFRS. Orvane prend le premier connu, période par période. Un poste absent reste vide ; il n'est calculé que si les autres le déterminent : marge brute, dettes, résultat opérationnel.
- Le dernier dépôt l'emporte : une correction remplace le premier chiffre. Deux exceptions, trouvées sur de vrais comptes. Les convocations à l'assemblée redonnent le résultat net, parfois en millions sans le dire (Arista) : elles ne comptent pas. Un rapport trimestriel donne parfois à un trimestre les dates de l'année entière (Comfort Systems) : il ne corrige jamais un exercice.
- Les contrats d'une banque avec ses clients ne sont que des commissions : ils ne tiennent pas lieu de chiffre d'affaires.
- Un exercice ne vient que d'un rapport annuel. Le quatrième trimestre n'est jamais publié seul : c'est l'année moins les trois autres.
- Une **division d'actions** se reconnaît aux comptes qui publient de nouveau les mêmes périodes avec un autre nombre d'actions. Il faut deux indices concordants. Les montants par action d'avant sont ajustés. La date affichée est celle des premiers comptes qui la montrent.

## Toutes les sociétés à la fois

`SECTORIEL` et `ACTSCAN` emploient les tableaux « frames » de la même interface : [un montant par déclarant](https://www.sec.gov/search-filings/edgar-application-programming-interfaces), pour un poste et une année. Une centaine de demandes, une fois par jour, en un quart de minute ; les exercices de plus de trois ans ne sont lus qu'une fois.

- 4 270 sociétés, fonds et coquilles exclus, de plus de 5 millions de dollars de ventes, ou de 50 millions d'actifs, qui publient en dollars. TSMC, ASML ou Alibaba n'y sont donc pas.
- Ces tableaux ne disent pas de quel formulaire vient un montant. Les erreurs d'unité ou de période s'y reconnaissent à leur taille, face aux ventes et au résultat opérationnel. Un montant douteux est remplacé par l'autre nom du même poste, sinon laissé vide.
- L'exercice est rattaché à l'année civile la plus proche ; le bilan est le dernier publié.
- Soixante-douze secteurs regroupent les quelque quatre cents activités de la nomenclature SIC. Chaque société garde l'activité qu'elle a déclarée : Meta est dans l'informatique, 3M dans le matériel médical.
- Un secteur est décrit par sa société du milieu, jamais par une moyenne qu'une seule société déplacerait. Il en faut trois.

`CALRES` lit les dépôts des deux cents plus grandes sociétés. L'annonce d'un trimestre est le premier rapport 8-K, rubrique 2.02, déposé plus de huit jours après sa fin : avant, c'est un chiffre provisoire, comme les livraisons de Tesla.

## Calculs

- **Douze derniers mois** : quatre trimestres qui se suivent, tous connus ; sinon le dernier exercice.
- **Rendements** : sur la moyenne du bilan d'ouverture et de clôture. Le capital investi est la somme des capitaux propres et de la dette nette, l'impôt celui payé, ou 21 % quand une perte le rend absurde.
- **Rapport sans sens** : vide. Un bénéfice négatif n'a pas de multiple, des capitaux propres négatifs n'ont pas de rendement.
- **Z″ d'Altman** : 6,56 × fonds de roulement + 3,26 × résultats accumulés + 6,72 × résultat opérationnel, sur les actifs, + 1,05 × capitaux propres sur dettes. Seuils : 2,6 et 1,1. `SANTE` garde le Z de 1968, qui prend la valeur en bourse.
- **Neuf questions de Piotroski** : une question sans réponse n'est pas comptée comme un échec ; l'écran donne « 6 / 8 ».
- **Prochains résultats** : cinquante-deux semaines après ceux du même trimestre. C'est une estimation, étiquetée comme telle.
- **`VALO`** : la croissance proposée est celle des ventes sur cinq ans, bornée entre −5 % et 20 %. L'écran donne aussi la croissance que le cours suppose.

## Cours des actions

Aucune source gratuite ne permet d'afficher les cours officiels. Orvane prend celui du contrat perpétuel ou du jeton le plus échangé, sur Binance, OKX ou Hyperliquid, et le nomme. Sans marché, l'utilisateur tape un cours, étiqueté `ESTIMÉ`. Un cours en dollars n'est jamais divisé par des comptes en une autre monnaie.

## Limites

- Les ventes par activité ou par pays ne sont pas dans cette interface : `SEGMENTS` attend `www.sec.gov`, comme `INITIES`, `ACTIONNAIRES`, `GERANTS`, `IPO`, `FUSIONS` et `DIRIGEANTS`.
- Une société étrangère ne dépose que ses comptes annuels, parfois tard : ceux de TSMC s'arrêtent à 2024.
- Ni attente des analystes, ni date de détachement, ni prix de rachat.
- Une banque ou une assurance n'a ni marge brute, ni actifs courants : ces lignes restent vides.

## Contrôles

Seize sociétés lues et comparées à leurs rapports : trimestres, exercices, dettes et divisions d'Apple, Alphabet, Amazon, Nvidia, General Electric, Tesla, Walmart, JPMorgan, Berkshire, Realty Income, ExxonMobil, AT&T, Boeing, Alibaba, ASML et TSMC.
