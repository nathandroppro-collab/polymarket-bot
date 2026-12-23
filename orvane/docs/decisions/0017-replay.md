# 0017. Replay synchronisé

Date : 23 décembre 2026. Phase 3, troisième bloc.

## Le même moteur

- Le replay ne recalcule rien à part. Les fichiers enregistrés redeviennent des événements, dans leur ordre d'arrivée, et passent par la même fonction que ceux du direct. Carnet, footprint, delta, profil, heatmap, signaux et compte simulé sont donc les mêmes.
- Il a son propre état, à côté de celui du direct, qui continue. Un marché rejoué porte le nom du vrai, précédé de `rejeu:` : chaque panneau de marché le montre sans rien savoir du replay.
- L'heure vient d'une horloge propre au replay. Elle avance de 0,1 à 100 fois la vitesse réelle, s'arrête, ou saute.
- Une machine trop lente rejoue moins vite. Elle ne saute aucun événement.

## Rien de l'avenir

- Une barre n'est montrée qu'une fois close, à l'heure du replay. La barre en cours est faite des transactions déjà rejouées.
- La courbe de la période s'arrête à l'instant rejoué, échelle comprise. La suite ne se voit que si on le demande.
- Le tableau des moments ne liste que les ouvertures des places, connues d'avance, et ce qui est déjà passé. Les forts mouvements à venir demandent la même case.
- En mode aveugle, le moteur lui-même refuse de donner la suite.

## D'où viennent les barres

Elles ne sont pas enregistrées. Celles d'avant la période viennent de l'historique de Binance ; hors ligne, elles sont refaites avec les transactions enregistrées, et une minute dont il manque une transaction est laissée de côté.

La barre en cours se cale à une minute ronde. La première transaction de cette minute est numérotée, et les numéros se suivent : tout ce qui la précède est dans les barres closes. Ensuite, chaque transaction s'ajoute. Après une coupure, le calage recommence à la minute suivante ; d'ici là, la barre porte la mention `INTERROMPU`.

## Ce que l'enregistrement a gagné

- **Repère** : le carnet entier, toutes les dix minutes. Un saut part du dernier repère au lieu de rejouer des heures depuis le dernier instantané de la bourse. Il évite aussi un carnet inutilisable quand la limite de taille efface l'instantané.
- **Transactions rendues par la bourse** : celles d'une coupure, et celles de la journée d'avant l'ouverture d'Orvane, sont gardées une seule fois, avec l'heure de leur arrivée. Un replay les reçoit donc au même moment que le direct, et ses footprints remontent à minuit.
- Les enregistrements d'avant ce bloc se rejouent aussi, avec des sauts parfois plus lents.

## Ordre des événements

Les fichiers sont fusionnés selon l'heure de réception. Un instantané du carnet, demandé à part, est daté du moment où il entre dans le flux. Une exception : les mises à jour du carnet qui attendaient un instantané ont été reçues avant lui, mais ne comptent qu'après. L'ordre de chaque fichier est donc gardé, quelle que soit l'heure écrite.

## Options

La bourse redonne les transactions et l'indice de volatilité d'un jour passé, mais jamais la chaîne d'un instant passé. Orvane la note donc toutes les cinq minutes, pour BTC et ETH, avec les transactions nouvelles : environ 12 Mo par jour, dans `options/`, tant que l'enregistrement est permis. Un jour s'efface quand la limite d'espace a effacé le marché qui allait avec.

Dans un écran d'options, « REPLAY BTC » donne la dernière chaîne notée avant l'instant rejoué, les transactions jusqu'à lui et les seules barres de volatilité déjà closes. Une chaîne de plus d'un quart d'heure n'est pas montrée. Une transaction publiée en retard n'apparaît qu'au relevé qui l'a apportée. En mode aveugle, les options restent en direct : leurs échéances trahiraient la date.

## Compte séparé

- Le replay a son compte et son journal, dans `compte-replay/`. Ils ne touchent jamais à ceux du direct.
- Avancer joue tout ce qu'il y a entre les deux instants si le compte a quelque chose en cours : un stop touché en chemin s'exécute. Reculer ferme les positions au dernier cours connu, avec la mention `ESTIMÉ`, et oublie les ordres : un compte ne revient pas en arrière.

## Mode aveugle

- Un marché et un moment sont tirés au hasard. Le nom devient « X » et la date tombe autour du 1er janvier 2001, décalée d'un nombre entier de semaines : l'heure et le jour restent vrais, parce qu'ils comptent pour lire un marché.
- Les prix sont ramenés entre 100 et 1 000 et les quantités changent d'autant. Les montants en dollars restent les vrais.
- L'interface ne reçoit ni le nom ni la date avant qu'on demande la réponse.

## Parité

Le cahier des charges demande que direct, replay et backtest donnent les mêmes barres, deltas et profils.

- Essai automatique : une bourse fabriquée est suivie en direct et enregistrée, puis rejouée. Il passe minuit, subit une coupure avec des transactions rattrapées, et compare 31 vues par marché à quatre instants, plus les exécutions simulées. Le replay est essayé joué, puis rejoint d'un saut.
- Sur le vrai marché, le 23 décembre à 16 h 37 UTC : 32 vues de BTC et d'ETH prises au direct, puis au même instant dans le replay. Graphiques et deltas des six périodes, footprint, profil, carnet et liste des transactions sont identiques, nombre par nombre (plus de 310 000). Les 13 397 transactions d'options des 24 heures précédentes le sont aussi.
- La même comparaison juste après l'ouverture d'Orvane diffère sur la matinée : le direct la relit encore pendant quelques minutes, le replay la connaît déjà.
- Le backtest n'existe pas encore. Il sera alimenté par la même bande et entrera dans le même essai.

## Mesures

Sur 2 h 53 de vrai marché, bitcoin et ether : ouverture en 0,7 s hors ligne et 2,2 s avec l'historique de la bourse, saut en 0,6 à 1,5 s, vitesse 100 tenue exactement.

## Limites

- Seuls BTC et ETH sont enregistrés, et seulement quand Orvane tourne.
- Un jour enregistré avant ce bloc n'a de footprints que pendant les heures enregistrées.
- Les options des jours d'avant ce bloc n'ont pas été notées.
- Une période se parcourt sur deux jours UTC ; au-delà, il faut ouvrir le jour suivant.
- Le compte simulé n'influence pas le marché rejoué.
