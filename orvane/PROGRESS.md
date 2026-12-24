# État réel du projet

## Sociétés cotées aux États-Unis — 24 décembre 2026

Deuxième bloc de la phase 7. Le menu compte **163 fonctions** : 124 utilisables et 39 qui attendent une source.

### Ce qui fonctionne

- **`FUND`** : compte de résultat, bilan et trésorerie de 5 944 sociétés, sur vingt exercices et quarante-huit trimestres.
- **`RATIOS`, `PAIRS`** : quinze rapports sur dix ans ; sociétés comparables, choisies par Orvane ou par toi.
- **`RESULTATS`, `CALRES`** : chaque trimestre et l'heure de son annonce ; prochaines annonces des plus grandes sociétés, estimées.
- **`DIVIDENDES`, `RACHATS`, `DETTE`, `DEFAUT`** : ce que la société rend, ce qu'elle doit, et la solidité de ses comptes.
- **`DOCS`, `EVENTS`** : ses mille derniers dépôts, ses événements et ses opérations sur titres, avec leur adresse sur sec.gov.
- **`SECTORIEL`, `ACTSCAN`** : 72 secteurs comparés, et une recherche par règles parmi 4 270 sociétés à la fois.
- **`VALO`, `CMPC`, `SANTE`** reprennent les comptes d'une société d'un clic. `VALO` dit aussi la croissance que le cours suppose.
- Page **« Entreprises »**, et commandes `MSFT FUND`, `FUND MSFT` ou un simple nom.

### Défauts trouvés et corrigés

- La marge nette d'Arista s'affichait à zéro : les convocations à l'assemblée redonnent le résultat en millions sans le dire. Elles ne comptent plus.
- L'année 2025 de Comfort Systems valait un trimestre : un rapport trimestriel s'était trompé de dates. Il ne corrige plus jamais un exercice.
- Une banque affichait 90 % de marge opérationnelle, puis 136 % de marge nette : les intérêts de ses dépôts étaient ajoutés à son résultat, et ses commissions tenaient lieu de revenus.
- Les livraisons de Tesla, publiées deux jours après le trimestre, passaient pour ses résultats.

### Tests

| Suite                         | Résultat                                                                                                                                |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Rust                          | 288 réussis, clippy sans avertissement                                                                                                  |
| Unitaires TypeScript          | 364 réussis                                                                                                                             |
| Interface dans Chromium       | 138 réussis                                                                                                                             |
| Navigateur sur le vrai marché | réussi, SEC comprise. Deux sources en panne, mises de côté : la BRI (`ENDETTEMENT`) et Energy-Charts (`ELECTRICITE`), qui répondent 503 |
| Application de bureau         | réussi sous Linux                                                                                                                       |

### Limites

- Pas de cours officiel des actions : celui d'un jeton ou d'un contrat perpétuel, sinon celui que tu tapes.
- `SECTORIEL` et `ACTSCAN` ne couvrent que les comptes en dollars. TSMC, ASML ou Alibaba se lisent un par un.
- La liste des sociétés date du 23 décembre 2026 ; une société cotée depuis n'y est pas.
- `INITIES`, `ACTIONNAIRES`, `GERANTS`, `IPO`, `FUSIONS`, `DIRIGEANTS` et `SEGMENTS` attendent l'adresse de contact que demande `www.sec.gov`.
- Ni attente des analystes, ni ventes par activité, ni dates de détachement.

## Neuf écrans de données publiques — 23 décembre 2026

Premier bloc de la phase 7, avancé à ta demande : les sources gratuites d'abord. Le menu compte **162 fonctions** : 111 utilisables et 51 qui attendent une source.

### Ce qui fonctionne

- **`VIX`** : neuf indices de volatilité depuis 1990, courbe du VIX, prime des options, et ce que le S&P 500 a fait ensuite selon le niveau du VIX.
- **`SOUVERAINS`** : rendements d'État de quinze pays, courbes, écarts avec un pays de référence.
- **`CONSENSUS`** : taux jugé approprié par chaque membre de la Fed, réunion par réunion depuis 2021 ; projections de la BCE et leurs révisions ; croissance prévue de 153 pays.
- **`STOCKS`** : pétrole et gaz américains, semaine par semaine, devant l'habitude des cinq dernières années.
- **`ELECTRICITE`** : prix de gros heure par heure dans treize zones européennes, demain compris, et production par filière.
- **`AGRI`** : bilan mondial de neuf récoltes depuis 2000 et leurs premiers producteurs.
- **`METEO`** : besoin de chauffage aux États-Unis, contre la normale et l'an dernier ; prévisions pour douze lieux.
- **`ACTU`** : annonces de quatre banques centrales, d'OKX et de Deribit, à la source.
- **`DECOUVERT`** : ventes à découvert de chaque titre américain, à partir des relevés que tu télécharges et ajoutes.

### Défauts trouvés et corrigés

- Orvane prenait seul les fichiers de la FINRA, ce que ses conditions interdisent aux programmes. Il ne le fait plus ([décision 0019](docs/decisions/0019-organismes-publics.md)).
- `CONSENSUS` s'arrêtait sur les vrais chiffres : la Banque mondiale donne aux régions des codes qui ne sont pas des pays. Aucun code inconnu ne peut plus arrêter un écran.
- Une division d'actions passait pour une chute de moitié des ventes à découvert. Rien ne se compare plus au travers, et le graphique la marque.
- Une prévision affichait comme date l'année prévue, et non celle de sa parution.
- La Banque du Canada publie ses annonces dans un format plus ancien, qui n'était pas lu.
- Les treize zones de `ELECTRICITE`, demandées ensemble, faisaient attendre toute l'interface dans un navigateur. Elles arrivent maintenant l'une après l'autre, en arrière-plan.

### Tests

| Suite                         | Résultat                                                                                                                                                   |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rust                          | 270 réussis, clippy sans avertissement                                                                                                                     |
| Unitaires TypeScript          | 335 réussis                                                                                                                                                |
| Interface dans Chromium       | 124 réussis                                                                                                                                                |
| Navigateur sur le vrai marché | réussi : chaque nouvel organisme a répondu, et un relevé ajouté à la main s'affiche. `ENDETTEMENT` mis de côté : la BRI est toujours en panne (erreur 503) |
| Application de bureau         | réussi sous Linux                                                                                                                                          |

### Limites

- Les prévisions d'Open-Meteo n'ont pas encore été vues avec de vrais chiffres : la limite quotidienne est épuisée pour l'adresse des essais, partagée avec d'autres machines. L'écran l'annonce et réessaie.
- `ELECTRICITE` demande jusqu'à sept minutes pour remplir ses treize zones la première fois : la source accepte deux demandes par minute.
- Pas de rendement quotidien pour la France, l'Italie ou l'Espagne : seulement la moyenne du mois.
- Pas d'attente du marché avant une publication de l'EIA ou de l'USDA : elle est payante.
- L'historique de `DECOUVERT` commence avec le premier fichier ajouté.

## Replay synchronisé et ordres cachés — 23 décembre 2026

Troisième et dernier bloc de la phase 3. Le menu compte **162 fonctions** : 102 utilisables et 60 qui attendent une source.

### Ce qui fonctionne

- **`REPLAY`** : transactions, carnet et options d'un jour enregistré, rejoués ensemble de 0,1 à 100 fois la vitesse réelle. Lecture, pause, pas à pas, saut à une heure, à une ouverture de place, à un fort mouvement ou à une alerte. Une dixième page prête, « Replay », réunit tout.
- **Même moteur que le direct** : carnet, footprint, heatmap, profil, signaux et compte simulé montrent le marché rejoué, avec la mention `REPLAY`.
- **Rien de l'avenir** : une barre n'apparaît qu'une fois close, une transaction d'option qu'une fois publiée.
- **Compte et journal séparés** de ceux du direct.
- **Exercice à l'aveugle** : marché, prix et date cachés jusqu'à ce qu'on demande la réponse.
- **Options rejouées** : la chaîne est notée toutes les cinq minutes pour BTC et ETH. « REPLAY BTC » dans un écran d'options suit l'instant rejoué.
- **`ICEBERG`** : niveaux qui se rechargent sans jamais disparaître, avec un score. Toujours `ESTIMÉ`, et tracés aussi sur `HEAT`.

### Défauts trouvés et corrigés

- Les transactions que la bourse rend après une coupure, ou à l'ouverture, n'étaient pas enregistrées. Elles le sont, une seule fois.
- Après une coupure, le compte simulé pouvait décider avant que toutes les barres soient revenues.
- Sur le vrai marché, taper `FLUX` ou `FLOW` ouvrait mal ces fonctions : deux cryptomonnaies portent ces noms.
- Les noms des paires n'étaient demandés qu'une fois. Sans liaison à l'ouverture, `NVDA` restait inconnu jusqu'au redémarrage.
- Un clic avec `Maj` pouvait tracer une zone si une barre s'ajoutait au même instant.
- Un panneau qui changeait de marché gardait un moment les ordres de l'ancien.
- Un stop posé sur une partie seulement d'une position semblait la couvrir toute. `TICKET` écrit maintenant la part couverte, et « Fermer » reste visible dans un panneau étroit.

### Tests

| Suite                         | Résultat                                                                                                                                                                |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rust                          | 252 réussis, clippy sans avertissement                                                                                                                                  |
| Unitaires TypeScript          | 318 réussis                                                                                                                                                             |
| Interface dans Chromium       | 112 réussis                                                                                                                                                             |
| Application de bureau         | réussi sous Linux : arrêt brutal, reprise, enregistrement, coupure du réseau                                                                                            |
| **Parité**, marché fabriqué   | réussi : minuit, coupure, transactions rendues et ordres simulés compris ; joué, puis rejoint d'un saut                                                                 |
| **Parité**, vrai marché       | 32 vues de BTC et d'ETH et 13 397 transactions d'options identiques entre direct et replay, plus de 310 000 nombres                                                     |
| Navigateur sur le vrai marché | réussi : enregistré, redémarré, rejoué, options comprises. `ENDETTEMENT` a été mis de côté : la Banque des règlements internationaux est toujours en panne (erreur 503) |
| Ouverture d'un replay         | 0,7 s hors ligne, 2,2 s avec l'historique de la bourse ; un saut : 0,6 à 1,5 s                                                                                          |
| Débit du moteur               | 635 000 événements par seconde, écriture comprise (objectif : 200 000). C'était 912 000 avant la détection des ordres cachés                                            |

### Limites

- Seuls BTC et ETH sont enregistrés, et seulement quand Orvane tourne. Les options ne sont notées que depuis ce bloc.
- Une période se parcourt sur deux jours UTC.
- À l'aveugle, les options restent en direct : leurs échéances trahiraient la date.
- Un ordre caché n'est jamais certain : le carnet public ne dit pas à qui sont les ordres. On en trouve une vingtaine par jour sur le bitcoin, la plupart très brefs.
- Dans un replay, les niveaux rechargés se comptent depuis son ouverture.

## Compte simulé, coût d'exécution et algorithmes — 23 décembre 2026

Deuxième bloc de la phase 3. Le menu compte **162 fonctions** : 100 utilisables et 62 qui attendent une source. **Aucun ordre réel ne peut partir.**

### Ce qui fonctionne

- **`TICKET`** : ordres marché, limite, stop, stop-limite, suiveur et OCO ; stop de protection, jusqu'à trois objectifs, passage au prix d'entrée. Taille en quantité, en montant ou en part du capital risquée. Positions, ordres, trades finis, journal d'audit et réglages.
- **Sur les graphiques** : clic droit pour acheter, vendre, sortir ou poser une alerte ; les ordres et la position sont tracés sur `GRAPH`, `FLOW`, `HEAT` et `DOM`, et se glissent.
- **Exécution contre le vrai carnet**, avec délai, file d'attente, exécutions partielles, frais et financement. Après une coupure, ce qui a été manqué est reconstitué d'après les barres, `ESTIMÉ`.
- **Limites vérifiées avant chaque envoi** : perte du jour, montant, exposition, cadence, blocage. Arrêt d'urgence.
- **`EXECUTION`** : ce que chaque ordre a coûté, et ce qu'il coûterait sur plusieurs plateformes avant de l'envoyer.
- **`ALGOS`** : TWAP, VWAP, part du volume et iceberg, avec pause et reprise.
- **`JOURNAL`** analyse aussi les trades du compte simulé.

### Défauts trouvés et corrigés

- La lecture des nombres sur le disque pouvait changer leur dernier chiffre : un compte relu n'était pas tout à fait celui enregistré.
- « Tout annuler » rattrapait un ordre au marché déjà parti, ce qu'aucune bourse ne permet.
- Un axe horaire écrivait « 09:59 » pour 10:00.

### Tests

| Suite                         | Résultat                                                                                                                                                                                 |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rust                          | 234 réussis, clippy sans avertissement, dont 34 pour le compte simulé                                                                                                                    |
| Unitaires TypeScript          | 308 réussis                                                                                                                                                                              |
| Interface dans Chromium       | 101 réussis                                                                                                                                                                              |
| Navigateur sur le vrai marché | réussi : alerte affichée en 1 s, achat simulé exécuté et retrouvé après redémarrage. `ENDETTEMENT` a été mis de côté : la Banque des règlements internationaux est en panne (erreur 503) |
| Débit du moteur               | 912 000 événements par seconde, écriture comprise (objectif : 200 000)                                                                                                                   |

### Limites

- Un gros ordre simulé ne fait pas bouger le marché.
- L'intérêt d'une vente à découvert au comptant est une hypothèse, réglable.
- Le carnet d'Hyperliquid n'a que vingt niveaux par côté.

## Alertes — 23 décembre 2026

Premier bloc de la phase 3. Le menu compte **162 fonctions** : 97 utilisables et 65 qui attendent une source.

### Ce qui fonctionne

- **`ALERTES`** : une à six conditions réunies par « et » ou par « ou », sur des marchés et des périodes différents. Quinze mesures : cours, variation, RSI, volume, delta, VWAP, extrêmes, gros ordres, carnet, écart, liquidations, financement, Fed.
- **Surveillance dans le moteur**, deux fois par seconde, même si aucun écran n'est ouvert. Répétition, fin, pause, historique, et barres gardées au moment du déclenchement.
- **Essai sur le passé** avant d'activer : nombre de déclenchements, et ce que le cours a fait une heure, quatre heures et un jour après.
- **Avis à l'écran, son et notification du système.** Mesuré sur le vrai marché : moins d'une seconde entre la création d'une alerte déjà vraie et l'avis.

### Défauts trouvés et corrigés

- Un organisme en panne cachait ce que les autres avaient publié : `PAYS` restait vide pendant une panne de la Banque des règlements internationaux. L'écran montre maintenant le reste, et l'étiquette dit la panne.

### Limites

- Orvane arrêté, rien n'est surveillé.
- Webhook et Telegram : pas encore, ils demandent le trousseau du système (décision 0015).
- Notifications dans un navigateur : seulement sur `localhost` ou en `https`.

## Réseaux, stablecoins, finance décentralisée et sentiment — 23 décembre 2026

Troisième bloc des sources gratuites, qui termine la crypto. Le menu compte **162 fonctions** : 96 utilisables et 66 qui attendent une source.

### Ce qui fonctionne

- **`ONCHAIN`** : Bitcoin depuis 2011 et Ethereum depuis 2015. Activité, avoirs et flux des plateformes, cours réalisé, MVRV, mineurs, frais et prochains blocs.
- **`STABLES`** : 217 stablecoins, leur offre, leurs réseaux, et ceux qui s'écartent du dollar.
- **`DEFI`** : 116 réseaux, 300 protocoles, frais, bourses décentralisées et plus de 700 placements.
- **`SENTIMENT`** : peur et avidité depuis 2018, ce que le bitcoin a fait ensuite, huit jauges replacées dans leur histoire, et les positions des fonds sur quatorze marchés.
- **Page « Crypto »** dans la barre du haut, avec les neuf écrans du domaine.

### Défauts trouvés et corrigés

- **254 000 bitcoins semblaient avoir quitté les plateformes en une semaine.** Les données brutes se contredisaient : c'était sans doute une plateforme qui change de portefeuille. Ces jours sont maintenant grisés et écartés du calcul ; le vrai flux est d'environ −10 000.
- `SENTIMENT` s'arrêtait si on l'ouvrait avant l'arrivée de ses données. Un test ouvre maintenant chaque onglet de sept écrans avant toute réponse.
- Un essai de la heatmap dépendait des chiffres affichés à l'heure du test. Il mesure maintenant le texte lui-même.

### Limites

- Les avoirs des plateformes sont une estimation de Coin Metrics, provisoire quelques jours.
- `DEFI` ne donne l'histoire que des neuf plus gros réseaux.
- `FLUXBTC` (fonds cotés) et `DEBLOCAGES` (calendrier des jetons) n'ont pas de source gratuite autorisée.
- VIX, put / call des actions et sondage AAII : pas encore de source.

## Contrats perpétuels et plusieurs plateformes — 23 décembre 2026

Deuxième bloc des sources gratuites. Le menu compte **162 fonctions** : 92 utilisables et 70 qui attendent une source.

### Ce qui fonctionne

- **Order flow de l'or, du pétrole, des indices et des devises, sans abonnement** : `GRAPH`, `DOM`, `TAPE`, `FLOW`, `HEAT`, `PROFIL`, `CVD` et `SIGFLUX` s'ouvrent sur près de 900 contrats perpétuels d'OKX et d'Hyperliquid. `OR FLOW` ou `SP500 HEAT` suffit.
- **`CRYPTO`** : positions ouvertes, financement et flux par plateforme ; tous les contrats ; liquidations probables, `ESTIMÉ`. **`BASE`** : futures datés et financement comparé.
- **`LIQUID`** : liquidations d'OKX, notées tant qu'Orvane est ouvert. **`ARBITRAGE`** : écarts entre quatre plateformes, frais réglables. **`AGREGE`** : flux et profondeur réunis.
- **`METAUX`**, **`ENERGIE`**, **`MATIERES`** : contrats en direct, ce qui porte l'or, marges, positions des fonds.
- **`MONDE`** et **`INDICES`** montrent maintenant le niveau des indices et trois devises en direct. Les listes, `ACTIFS`, `SCAN`, `CARTE`, `INFO`, `COMPARE` et `AMPLEUR` acceptent les trois plateformes.
- **En-tête** : S&P 500, or, Nasdaq 100, pétrole et euro à côté de BTC et ETH, selon la largeur.
- **Deux pages de plus** : « Perpétuels » et « Matières premières ».

### Défauts trouvés et corrigés

- **Le débit du moteur était tombé à 160 000 événements par seconde**, sous l'objectif de 200 000, depuis la phase 2 : je ne l'avais pas remesuré. L'image du carnet relisait une à une toutes les modifications des cinq dernières secondes. Elles sont maintenant réunies par dixième de seconde : 1,13 million d'événements par seconde, et une image en 1 ms au lieu de 24.
- Le contrat sur l'euro se coupait de temps en temps : Hyperliquid envoie parfois des sommes comme « 1104708.6000000001 ».
- La prime de Coinbase affichait un faux écart de 17 points de base : Coinbase publie l'heure en cours avec retard.
- Dans la recherche, « or » donnait Oracle d'abord et « pétrole » rien.
- Le S&P 500 n'avait pas de delta cumulé, faute de connaître le début du jour. Il part maintenant de la première transaction connue, et le titre le dit.
- Une plateforme muette vidait tout un écran. Les autres s'affichent maintenant sans l'attendre.

### Tests

| Suite                         | Résultat                                                                                  |
| ----------------------------- | ----------------------------------------------------------------------------------------- |
| Rust                          | 168 réussis, clippy sans avertissement                                                    |
| Unitaires TypeScript          | 280 réussis                                                                               |
| Interface dans Chromium       | 81 réussis, dont les huit pages prêtes à 1280 × 800                                       |
| Navigateur sur le vrai marché | réussi : or chez OKX, S&P 500 chez Hyperliquid, liquidations et quatorze sources          |
| Débit du moteur               | 1,13 million d'événements par seconde, écriture comprise, sans perte (objectif : 200 000) |
| Ouverture d'un contrat        | carnet affiché en 0,5 à 0,8 s pour l'or, le S&P 500, l'euro et le yen                     |

- Première lecture des clôtures : une minute pour les 558 contrats d'OKX, six minutes et demie pour 145 contrats d'Hyperliquid. Elles sont ensuite gardées, et les cours s'affichent sans les attendre.

### Limites

- **Ce sont des contrats perpétuels** : ils suivent le marché officiel, mais leurs volumes et leur carnet sont ceux d'OKX ou d'Hyperliquid, pas ceux du CME.
- Transactions passées : la journée pour l'or, environ une heure pour le bitcoin chez OKX, rien chez Hyperliquid. Le footprint et la heatmap commencent donc à l'ouverture du panneau.
- Binance Futures et Bybit refusent les adresses américaines, dont celle des essais : non branchés.
- Les liquidations n'existent que pendant qu'Orvane est ouvert, et OKX prévient qu'elles ne sont pas complètes.
- L'adresse européenne d'OKX est prévue mais n'a pas pu être essayée d'ici.
- Aucune source gratuite pour la courbe à terme du pétrole, ni pour les matières agricoles en direct.

## Toutes les paires de Binance — 23 décembre 2026

Premier bloc des sources gratuites, demandées par l'utilisateur. Le menu compte **162 fonctions** : 84 utilisables et 78 qui attendent une source.

### Ce qui fonctionne

- **N'importe quelle paire au comptant** dans `GRAPH`, `DOM`, `TAPE`, `FLOW`, `HEAT`, `PROFIL`, `CVD` et `SIGFLUX` : 410 cryptomonnaies, or compris, et 128 jetons d'actions et de fonds. Une recherche par code ou par nom remplace la liste de deux symboles.
- **`LISTE`** : listes de surveillance, en direct, qui pilotent les autres panneaux. **`INFO`** : fiche d'une paire.
- **`ACTIFS`**, **`CARTE`**, **`AMPLEUR`**, **`ROTATION`** : ce qui bouge, où, et avec quelle largeur.
- **`SCAN`** : recherche par règles, seize mesures et huit modèles. **`COMPARE`**, **`CORR`**, **`REGRESSION`**.
- **`MONDE`**, **`INDICES`** : fonds indiciels, cryptomonnaies, or, devises et taux sur une page.
- **Page « Marchés »**, ajoutée une fois à la barre du haut.
- **Un écran en panne n'arrête plus les autres** : il dit pourquoi et propose de réessayer.

### Défauts trouvés et corrigés

- `COMPARE` arrêtait toute l'interface au rechargement, avant l'arrivée des premières données. Corrigé, et un test recharge maintenant la page avec tous les écrans ouverts ; il échoue bien avec l'ancien code.
- Les paires peu échangées passaient pour coupées : le moteur attendait un échange pour se croire connecté.
- Trois jetons d'actions avaient une histoire coupée en deux par un fractionnement, que Binance ne corrige pas : SNDK, SNXX et CYPH. Orvane les repère et ajuste les cours d'avant.
- L'échelle de la heatmap répétait le même prix pour une paire à huit décimales.

### Tests

| Suite                   | Résultat                                                                                    |
| ----------------------- | ------------------------------------------------------------------------------------------- |
| Rust                    | 126 réussis, clippy sans avertissement                                                      |
| Unitaires TypeScript    | 261 réussis                                                                                 |
| Interface dans Chromium | 74 réussis, dont les six pages prêtes à 1280 × 800                                          |
| Mesures d'une fiche     | douze valeurs recalculées hors de l'application pour ETH, NVDA et PAXG : identiques         |
| Paires à la demande     | cinq paires ouvertes ensemble : toutes en direct en moins de 7 s, les plus calmes comprises |

- Cours de toutes les paires : première réponse en 2,1 s, puis une mise à jour par seconde.
- Page « Marchés » avec quatorze écrans, sans carte graphique : 17 % du fil principal, image médiane de 16,7 ms.

### Limites

- **Les actions sont des jetons de Binance**, pas les cours des bourses : volumes et carnet sont les leurs. L'Europe n'en a pas. Leur histoire commence à l'été 2026.
- La heatmap d'une paire autre que BTC et ETH commence à l'ouverture du panneau : le carnet passé n'existe nulle part.
- Huit paires à la demande au plus.
- CoinGecko limite les lectures sans clé et par adresse. S'il refuse, la carte prend le montant échangé à la place de la capitalisation, et le dit.
- Les secteurs sont un classement d'Orvane ; un code récent va dans « Autres cryptos ».

## Économie, devises et agenda — 22 décembre 2026

Seconde partie de la demande « plus comme Trade Sider, Bloomberg et Andra ». Le menu compte **162 fonctions** : 72 utilisables et 90 qui attendent une source.

### Ce qui fonctionne

- **`MACRO`** : tous les indicateurs d'un pays (42 pour les États-Unis), avec leur place sur dix ans ; un explorateur compare jusqu'à quatre courbes de pays et d'indicateurs différents, un graphique par unité.
- **`CAL`** : agenda de la Fed, décisions de taux et statistiques attendues, avec le dernier chiffre connu et l'avis des parieurs. **`DISCOURS`** : textes de la Fed.
- **`EMPLOI`**, **`INFLATION`** poste par poste : chiffres du BLS. **`RECESSION`** : six signaux, ce qu'ils ont annoncé depuis 1962 et leurs fausses alertes, et une probabilité calculée par Orvane.
- **`FX`**, `CROISES`, `FORCEFX`, `PORTAGE`, `PARITES` : 23 monnaies, force relative, corrélations, volatilité, cours à terme théoriques, juste valeur.
- **`COT`** : positions des fonds sur 42 contrats, extrêmes sur trois ans.
- **`LIQUIDITE`** : liquidité nette de la Fed, bilans des banques centrales, masse monétaire. **`ADJUDICATIONS`** : demande pour la dette américaine.
- **`ENDETTEMENT`**, `IMMOBILIER`, `COMMERCE` : comparaison des pays.
- **`PREVISIONS`** : marchés prédictifs, en lecture seule. **`SAISON`** : saisonnalité de 38 marchés.
- **`GLOBE`** : la fiche d'un pays ne propose que les fonctions qui ont des chiffres pour lui.
- **Pages prêtes** dans la barre du haut : Order flow, Options, Économie, Devises. Elles sont ajoutées une seule fois, se modifient et se suppriment comme les autres.

### Défauts trouvés et corrigés

- **« Zone euro » affichait les chiffres des pays à faible revenu** (chômage 4,9 % au lieu de 6,3 %) : la Banque mondiale et la BRI donnent un sens différent au code `XM`. Trouvé en comparant l'écran à la source, avant toute publication.
- La dette fédérale du tableau était un million de fois trop grande : la source la donne en dollars, pas en millions.
- La Fed date trois auditions de 1899 et en oublie parfois l'intervenant ; l'adresse du texte donne le vrai jour et le nom.
- Des réponses sans aucune offre s'affichaient à 50 % dans `PREVISIONS` : c'est la valeur par défaut de Polymarket, pas un avis. Elles sont écartées.
- Dans l'explorateur de `MACRO`, une courbe d'inflation américaine passée au Japon devenait un taux directeur. L'indicateur suit maintenant le pays.
- Des chiffres d'axe étaient à moitié cachés par les étiquettes de valeur.
- Le modèle de page « Macro » n'ouvrait que des écrans en attente d'une source.
- Dans un petit panneau, des graphiques étaient écrasés jusqu'à disparaître : 190 cas relevés à 1280 × 800 sur les cinq pages, aucun depuis. Le panneau défile.
- **L'intégration continue a échoué sur `237f601`** : une nouvelle version de Rust, sortie entre-temps, ajoutait une règle. La version est maintenant fixée dans `rust-toolchain.toml`.

### Tests

| Suite                         | Résultat                                                                           |
| ----------------------------- | ---------------------------------------------------------------------------------- |
| Rust                          | 115 réussis, clippy sans avertissement                                             |
| Unitaires TypeScript          | 242 réussis                                                                        |
| Interface dans Chromium       | 65 réussis, dont toutes les pages prêtes à 1280 × 800                              |
| Application installée, Linux  | trois essais réussis sur le marché réel ; premier affichage en 0,9 à 1,2 s         |
| `orvane-web`, Linux           | réussi sur le marché réel ; neuf écrans de ce bloc lus à leur source, avec la date |
| Modèle de récession           | recalculé hors de l'application sur les mêmes 756 mois : mêmes coefficients        |
| `pnpm audit` et `cargo audit` | aucune faille connue ; les 4 mêmes avertissements « non maintenu »                 |

Mesures sans carte graphique, à refaire sur la machine cible. Deux relevés par système :

| Mesure                | Objectif  | Linux                          | Windows (CI)                 |
| --------------------- | --------- | ------------------------------ | ---------------------------- |
| Reçu → affiché, p95   | < 50 ms   | 99 et 163 ms                   | 30 et 30 ms                  |
| Image, médiane et p99 | < 16,6 ms | 27 et 33 ms, p99 154 et 165 ms | 16 et 16 ms, p99 47 et 63 ms |
| Premier affichage     | < 3 s     | 0,9 et 1,2 s                   | 0,7 et 3,8 s                 |
| Mémoire du moteur     |           | 211 Mio                        | 66 Mio                       |

### Limites

- **Production industrielle, ventes de détail et consensus des économistes** ne sont pas connectés. L'agenda n'a pas les dates du BLS ; il donne le jour où se ferme la question des parieurs.
- Les devises paraissent le lundi pour la semaine écoulée. Ce ne sont pas des cours en direct.
- Le fichier des adjudications américaines s'arrête à la mi-octobre 2026, à la source.
- Le BLS limite les demandes à 25 par jour et par adresse. L'écran garde les derniers chiffres reçus.
- Le modèle de récession a peu d'exemples : huit récessions depuis 1962. Même réglé sur ces années-là, il ne dépasse pas 26 % avant celle de 2008 et 17 % au début de celle de 2020.
- Corrélations, saisonnalité et panier de portage décrivent le passé. Aucun n'est un signal testé.

## Taux, inflation et pays — 22 décembre 2026

Suite de la demande « plus comme Trade Sider, Bloomberg et Andra ». Le menu compte **161 fonctions** : 54 utilisables et 107 qui attendent une source.

### Ce qui fonctionne

- **`BANQUES`** : fourchette et taux effectif de la Fed, réunions passées et à venir, probabilités, taux directeurs et taux réels de 49 banques centrales, comparaison de quatre zones.
- **`TAUX`** : courbe du Trésor américain comparée à une semaine, un mois et un an ; histoire depuis 1962 ; écarts et inversions ; relief.
- **`REELS`** : taux réels et inflation attendue. **`MONETAIRE`** : SOFR, EFFR, volumes, tension, prises en pension.
- **`PROBAS`** : décisions attendues de 17 banques centrales, d'après Polymarket.
- **`INFLATION`** : 63 zones, mois par mois. **`PAYS`** : fiche, chiffres annuels, comparaison. `PAYS Japon` ouvre directement le pays.
- **`GLOBE`** : onze données teintent les pays ; la fiche d'un pays donne ses derniers chiffres et ouvre les fonctions sur ce pays.
- **Graphique historique** : zoom à la molette, glissement, périodes d'un mois à toute l'histoire, même jour visé sur toutes les courbes.

Sources, calculs et limites : décision 0011.

### Défauts trouvés et corrigés

- Une variation sur un an ou sur trois mois pouvait comparer à un mois trop ancien quand le mois est court (30 avril, 28 février). Trouvé par un test avant toute publication.
- Le taux réel affiché dans le tableau et celui de la courbe ne finissaient pas au même jour.

### Tests

| Suite                         | Résultat                                                                            |
| ----------------------------- | ----------------------------------------------------------------------------------- |
| Rust                          | 114 réussis, clippy sans avertissement                                              |
| Unitaires TypeScript          | 146 réussis                                                                         |
| Interface dans Chromium       | 54 réussis                                                                          |
| Application installée, Linux  | réussi sur le marché réel ; courbe des taux lue au Trésor et à la Fed               |
| `orvane-web` dans Chromium    | réussi sur le marché réel ; fiche de la France lue à la BRI et à la Banque mondiale |
| Rendements, Trésor contre Fed | 2 662 comparés, tous identiques                                                     |
| `pnpm audit` et `cargo audit` | aucune faille connue ; les 4 mêmes avertissements « non maintenu »                  |

Les 21 fichiers officiels se lisent en 6 secondes la première fois. Le BLS, lui, n'a pas répondu : son quota du jour était atteint pour cette adresse.

### Limites

- Les probabilités viennent de parieurs. Aucune source gratuite des contrats à terme sur les fed funds n'a été trouvée.
- La BRI donne le taux directeur avec quelques jours de retard ; seule la Fed est lue chaque matin.
- Les chiffres de la Banque mondiale sont annuels, et la dette publique y manque pour plusieurs pays ; celle de la BRI passe devant quand elle existe.

## Options, globe, heatmap et order flow — 22 décembre 2026

Demandes de l'utilisateur après la phase 2.

### Ce qui fonctionne

- **Options réelles de Deribit** (BTC et ETH) : `OPTIONS`, `VOL`, `GEX`, `FLUX`, `GRECS`, `SKEW`, `REALISE`, `DOULEUR`, `DISTRIB`, `OPTSCAN`. Le flux réunit les exécutions en ordres et reconnaît les stratégies (décision 0008).
- **`GLOBE`** : pays, heure, monnaie, banque centrale, bourses ouvertes, accès aux fonctions (décision 0009).
- **`HEAT` refaite** : quatre palettes, seuils, lissage, bulles, colonnes, cinq modèles, chandeliers et VWAP par-dessus (décision 0010).
- **Order flow** : profil des barres visibles et VWAP du jour dans `FLOW` ; murs, cumul et équilibre dans `DOM` ; filtre par côté dans `TAPE` ; nouvel écran **`SIGFLUX`**, la liste des signaux.

### Défauts trouvés et corrigés

- **Figement de la page** quand un autre onglet recouvrait la heatmap pendant un changement de réglage. Introduit avec la nouvelle heatmap, présent dans une seule version. Un test le reproduit.
- **L'intégration continue a échoué sur trois envois** (`aaac16c`, `fddde38`, `2c3f76e`) : l'essai de l'application attendait l'ancienne liste d'onglets, et trois essais de la heatmap dépassaient 15 s sur les machines de GitHub, sans carte graphique. Elle réussit de nouveau depuis `42ad803`, sans test retiré.
- **Deribit était interrogé en boucle**, contre l'avis de sa documentation. Transactions et prix de référence arrivent maintenant en flux.
- **Les positions ouvertes ont 8 heures de retard** chez Deribit, et rien ne le disait. Six écrans portent maintenant `DIFFÉRÉ`.

### Tests

| Suite                         | Résultat                                                                                                         |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Rust                          | 89 réussis, clippy sans avertissement                                                                            |
| Unitaires TypeScript          | 124 réussis                                                                                                      |
| Interface dans Chromium       | 48 réussis                                                                                                       |
| Application installée, Linux  | réussi sur le marché réel                                                                                        |
| `orvane-web` dans Chromium    | réussi sur le marché réel, options de Deribit comprises                                                          |
| `pnpm audit` et `cargo audit` | aucune faille connue ; 4 avertissements « non maintenu » (`chrono`, `zbus_names`, `zvariant`, `zvariant_derive`) |

Un essai du graphique échouait à certaines heures de la journée : la ligne du POC tombait entre deux rangées de pixels, donc floue. Elle est maintenant calée sur l'écran, comme les lignes du carnet dans la heatmap, et l'essai tourne à heure fixe.

### Mesures

- **Flux d'options comparé à la liste officielle**, sur 35 minutes : 327 transactions sur 327 pour BTC et 72 sur 72 pour ETH, sans perte ni double. Délai bourse → interface : 0,33 s en médiane, 0,59 s au p95.
- **Coupure provoquée** : signalée en 0,1 s, tout est relu en 2,6 à 3,2 s, sans trou dans la numérotation.
- **Heatmap sans carte graphique**, par image, en médiane : 17 ms sans lissage, 33 ms avec le lissage léger du modèle Standard, 67 ms avec un lissage fort.
- **Globe** : 16,7 ms par image en médiane pendant une rotation, 33 ms au p95, sans carte graphique.
- **Mémoire de la page**, 40 minutes : la mémoire totale passe de 287 à 308 Mio entre la 32e et la 40e minute. La hausse ralentit sans s'arrêter tout à fait.

### Limites

- Le flux d'options commence 24 heures avant l'ouverture de l'écran ; il n'est pas enregistré.
- `GEX` et `GRECS` reposent sur une hypothèse choisie par l'utilisateur, `DISTRIB` sur un lissage : ils sont `ESTIMÉ`.
- Aucune de ces mesures n'a été faite avec une carte graphique.

## Phase 2 : order flow — 22 décembre 2026

Critère : « calculs vérifiés à la main et heatmap fluide sur une journée ». Les calculs sont vérifiés. La heatmap d'une journée tient dans le temps d'une image pour ce qui dépend du code ; **sa fluidité à l'écran reste à confirmer sur une machine avec carte graphique**.

### Ce qui fonctionne

- **`FLOW` :** footprint, lignes automatiques ou fixes, déséquilibres et zones, POC et aire de valeur par barre, statistiques, gros ordres, divergences de delta, extrêmes fragiles, épuisements, absorptions.
- **`HEAT` :** liquidité du carnet enregistré, bulles, absorptions, profondeur en direct, bouton « 24 h ». Quand deux absorptions se recouvrent, seule la plus forte est dessinée et l'écran dit combien sont masquées.
- **`GRAPH` :** VWAP et écarts types, niveaux de la veille et de la semaine, POC du jour, POC vierges, profil d'une zone tracée avec `Maj` + glisser.
- **`PROFIL`** (volume et TPO), **`CVD`**, `DOM` et `TAPE` complétés.
- **Dans un navigateur :** `orvane-web` sert la même interface par un lien local qui contient une clé (décision 0007).

Les définitions sont dans la décision 0006.

### Tests

| Suite                             | Résultat                                                                                                  |
| --------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Rust                              | 81 réussis, clippy sans avertissement                                                                     |
| Unitaires TypeScript              | 71 réussis, dont les signaux calculés à la main                                                           |
| Interface dans Chromium           | 37 réussis, dont 5 propres à l'order flow                                                                 |
| Application installée, Linux      | réussi sur le marché réel                                                                                 |
| `orvane-web` dans Chromium        | réussi sur le marché réel : lien obligatoire, second lancement refusé, travail gardé                      |
| Journée réelle comparée à Binance | 893 minutes sur 893 identiques pour BTC et pour ETH (volumes, delta, nombre, o, h, l, c), VWAP égal       |
| `pnpm audit`                      | aucune faille connue                                                                                      |
| `cargo audit`                     | aucune faille ; 4 avertissements « non maintenu » (`chrono`, `zbus_names`, `zvariant`, `zvariant_derive`) |

### Mesures

- **Heatmap de 24 heures**, application installée, sans carte graphique : 2 h 20 de carnet réel répétées pour remplir la journée. Notre code prend 1 ms par image en médiane (p95 4, maximum 7), et 3 ms pendant un déplacement (p95 9, maximum 15), pour un budget de 16,6 ms. L'image complète prend pourtant 54 ms (p99 65) et 71 ms en déplacement (p99 85) : le reste est la composition de la fenêtre par le processeur.
- **Journée de footprint**, BTC : 316 ms pour 4 millions de cellules d'un tick, objectif d'une seconde. La suite, à chaque image : 0,2 ms.
- **Relire les transactions du jour** à l'ouverture : 2 min 31 pour ETH et 4 min 38 pour BTC à 14 h 50 UTC. D'ici là, `POC du jour` est en attente et les profils sont `ESTIMÉ`.

### Limites et défauts connus

- Les profils de la semaine et du mois restent `ESTIMÉ`.
- L'absorption est une estimation, tirée des transactions et non des ordres un par un.
- La heatmap ne montre que le carnet enregistré pendant qu'Orvane tourne : Binance ne donne pas l'historique du carnet.
- L'application de bureau et `orvane-web` ne partagent pas leurs espaces de travail.
- `orvane-web` ne chiffre pas la liaison : hors de la machine, il faut un tunnel SSH.

## Interface complète — 22 décembre 2026, en attente des retours de l'utilisateur

- **Menu toujours visible**, avec recherche et quinze rubriques repliables. Il compte **159 fonctions** : 35 utilisables (carré plein) et 124 qui attendent une source (carré vide).
- **124 écrans d'information** dessinés avec leurs onglets, tableaux, courbes, nuages de points, matrices, carte et surface. Sans source, ils n'affichent que « – » et le nom du fournisseur requis : un test ouvre chaque onglet de chaque écran pour le vérifier.
- **23 outils utilisables sans source**, sur les valeurs saisies : options, obligations, valorisation, risque, Kelly, pivots, couverture, échéances, horaires des bourses, notes, etc. Les formules des nouveaux outils sont vérifiées par des cas faits à la main. Les horaires des bourses ignorent les jours fériés, et l'écran le dit.
- **Densité compacte** par défaut, cours de Bitcoin et d'Ether dans l'en-tête, animations courtes que l'on peut couper, curseur partagé entre les panneaux (décision 0005).
- **Heatmap** : bulles de volume et doubles anneaux d'absorption, calculés par le moteur sur les transactions réelles. L'absorption est une estimation.
- **Six modèles d'espace de travail** dans `ESPACES`.
- **Order flow** : `FLOW`, `HEAT`, `PROFIL`, `CVD`, et `DOM` et `TAPE` complétés.

| Suite                        | Résultat                                                |
| ---------------------------- | ------------------------------------------------------- |
| Rust                         | tous réussis, clippy sans avertissement                 |
| Unitaires TypeScript         | 60 réussis                                              |
| Interface dans Chromium      | 32 réussis                                              |
| Application installée, Linux | réussi, avec un document retrouvé après un arrêt brutal |

Mesures de l'application installée sur le marché réel, sans carte graphique, espace d'origine plus `DIAG`, deux relevés de 9 secondes : temps d'image médian de 34 et 35 ms (p99 48 et 77 ms), reçu → affiché p95 de 70 et 116 ms. **Les objectifs (16,6 ms et 50 ms) ne sont donc pas atteints sur cette machine** ; ils restent à mesurer sur un PC avec carte graphique.

## Phase 0 : fondations — validée le 21 décembre 2026

Critère : « l'application s'installe, s'ouvre et restaure un espace de travail ». Vérifié sur l'application **installée**, sous Windows (machine GitHub, installeur NSIS) et Ubuntu 24.04 (paquet Debian), par `apps/desktop/e2e/app.mjs`. Le test tue le processus, le relance et compare les panneaux, l'espace actif et le thème.

### Ce qui fonctionne

Panneaux ancrables à la souris et au clavier, espaces de travail (créer, renommer, dupliquer, supprimer), barre de commande avec recherche floue, complétion et historique, raccourcis modifiables, thèmes sombre et clair, trois densités, français et anglais, fuseau et formats, panneau de diagnostic. Aucune donnée de marché.

### Tests

| Suite                                   | Résultat                                                                                        |
| --------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Stockage Rust                           | 8 réussis                                                                                       |
| Unitaires TypeScript                    | 16 réussis                                                                                      |
| Interface dans Chromium                 | 12 réussis                                                                                      |
| Application installée, Windows et Linux | réussi                                                                                          |
| `pnpm audit`                            | aucune faille connue                                                                            |
| `cargo audit`                           | aucune faille ; 3 avertissements « non maintenu » (`zbus_names`, `zvariant`, `zvariant_derive`) |

### Mesures

Machines virtuelles sans carte graphique : ces chiffres ne disent rien d'un vrai PC, et la fenêtre n'affiche encore aucun graphique.

| Mesure                                  | Windows (CI) | Linux (conteneur)          |
| --------------------------------------- | ------------ | -------------------------- |
| Entrée du programme → premier affichage | 550 ms       | 479 à 1 349 ms             |
| Images par seconde                      | 64,0         | 61,9 (38,3 en écran 2x)    |
| Temps d'image p99                       | 15,7 ms      | 17,0 ms (68,0 en écran 2x) |
| Canal binaire moteur → interface        | 45 Mio/s     | 60 à 152 Mio/s             |
| WebGPU                                  | indisponible | indisponible               |
| WebGL2 hors écran                       | disponible   | indisponible               |
| WebGL2 sur le fil principal             | disponible   | disponible                 |

### Limites et défauts connus

- WebGPU n'a été observé sur aucune machine de test. Il reste à vérifier sur un PC avec carte graphique, avec la commande `DIAG`.
- macOS n'a jamais été compilé ni lancé.
- L'installeur n'est pas signé.
- Le glisser-déposer des panneaux est testé dans Chromium, pas dans l'application installée.
- Après un arrêt brutal, la taille de la fenêtre peut dater de la session précédente.
- Les annonces vocales de Dockview sont désactivées, car elles n'existent qu'en anglais par défaut.

## Phase 1 : tranche verticale crypto

Critère : « carnet cohérent avec la bourse, une heure sans perte non signalée, budget d'affichage mesuré ». Les trois points sont remplis le 21 décembre 2026. Les objectifs de fluidité avec quatre graphiques restent à démontrer sur un vrai PC, et une hausse lente de la mémoire reste à expliquer (voir plus bas).

### Ce qui fonctionne

- **Source :** Binance au comptant, BTCUSDT et ETHUSDT, en direct, sans clé. Reconnexion automatique, contrôle des numéros de séquence, pertes comptées et affichées.
- **`GRAPH` :** chandeliers et volume acheteur/vendeur sur carte graphique, six périodes, 1 000 barres d'historique, zoom et déplacement à la souris et au clavier.
- **`DOM` :** carnet par prix, regroupement, volumes échangés depuis l'ouverture. Une quantité inconnue s'écrit « ? », jamais zéro.
- **`TAPE` :** transactions, filtre par montant, pause au défilement.
- **Enregistrement** Parquet local, avec limite de taille.
- `SOURCES` et `DIAG` avec des mesures réelles, groupes de liaison, symbole dans la barre de commande, palette pour daltoniens.

### Tests

| Suite                                   | Résultat                                                                        |
| --------------------------------------- | ------------------------------------------------------------------------------- |
| Rust                                    | 35 réussis, clippy sans avertissement                                           |
| Unitaires TypeScript                    | 27 réussis                                                                      |
| Interface dans Chromium                 | 19 réussis, dont la comparaison des pixels WebGPU et WebGL2                     |
| Application installée, Windows et Linux | réussi : direct, arrêt brutal, enregistrement écrit à la fermeture, sans réseau |

### Essais d'une heure sur le marché réel

| Essai                                                              | Durée  | Coupures | Pertes | Résultat                                                                                                       |
| ------------------------------------------------------------------ | ------ | -------- | ------ | -------------------------------------------------------------------------------------------------------------- |
| Moteur comparé à Binance toutes les 30 secondes                    | 63 min | 0        | 0      | 250 contrôles du carnet et 124 barres d'une minute, tous conformes ; 153 195 transactions relues à l'identique |
| Application installée (Linux), 4 graphiques étroits, `DOM`, `TAPE` | 60 min | 0        | 0      | 226 782 événements, aucun perdu à l'enregistrement ; 11,7 Mo écrits, soit environ 0,3 Go par jour à ce rythme  |

Le marché était calme. La mémoire totale est passée de 740 Mio (5 min) à 870 Mio (60 min), pour un objectif de moins de 2 Go.

### Mesures d'affichage

Aucune de ces machines n'a de carte graphique : le dessin est fait par le processeur.

| Mesure                          | Objectif  | Windows (CI), 1 graphique | Linux (CI), 1 graphique | Linux (conteneur), 4 graphiques |
| ------------------------------- | --------- | ------------------------- | ----------------------- | ------------------------------- |
| Temps d'image p99               | < 16,6 ms | 15,7 et 31,2 ms           | 40,0 ms                 | 30 à 61 ms                      |
| Reçu → affiché p95              | < 50 ms   | 29,7 et 29,2 ms           | 31,0 ms                 | 47,9 à 89,1 ms                  |
| Entrée du programme → affichage | < 3 s     | 521 et 674 ms             | 443 ms                  | non relevé                      |

- Windows : deux exécutions, relevées sur quelques secondes chacune.
- Le tout premier lancement sous Windows, préparation de WebView2 comprise, a pris 6 à 7,5 s sur les machines de GitHub.
- Débit du moteur : 1,2 million d'événements fabriqués par seconde pendant 3,3 s, écriture comprise, sans perte (objectif : 200 000).

### Limites et défauts connus

- **L'objectif de 16,6 ms par image avec quatre graphiques n'est pas démontré.** Il demande un PC avec carte graphique : `DIAG` y donnera la réponse.
- WebGPU n'a été vérifié que par comparaison de pixels sur une carte simulée. À l'écran, seul WebGL2 a été vu.
- Un arrêt brutal perd au plus la dernière minute d'enregistrement.
- Le délai bourse → Orvane inclut l'écart entre les deux horloges.
- La mémoire affichée par `DIAG` exclut la webview.
- **La mémoire de la webview grossit d'environ 1,9 Mio par minute (Linux), sans cause trouvée.** À ce rythme, les 2 Go seraient atteints après une dizaine d'heures. Ni le canal vers le moteur ni le dessin des textes, testés séparément en accéléré, ne l'expliquent. Le moteur, lui, est stable (239 Mio). Non mesuré sous Windows.
- Le flux du carnet arrive toutes les 100 ms : c'est le plus rapide que propose Binance au comptant.
