# 0015. Alertes

Date : 23 décembre 2026. Phase 3, premier bloc.

## Où elles vivent

- Dans le moteur, qui les relit deux fois par seconde, même si aucun écran ne les montre. Elles lisent les mêmes marchés que les écrans : aucune donnée n'est tenue en double.
- Orvane arrêté, rien n'est surveillé. L'écran le dit en toutes lettres.
- Définitions et 200 derniers déclenchements sont gardés dans deux fichiers du dossier `alertes`, écrits sous un nom provisoire puis renommés.

## Règles

- Une condition : un marché, une mesure, une période, une comparaison, un seuil. Une alerte en réunit une à six, sur des marchés et des périodes différents, par « et » ou par « ou ».
- **Une alerte se déclenche quand elle devient vraie**, pas tant qu'elle le reste. Déjà vraie à son enregistrement, elle se déclenche tout de suite.
- « Franchit » demande d'avoir vu les deux côtés du seuil. Un franchissement fait pendant une coupure se voit au retour.
- Après un déclenchement, l'alerte s'arrête, ou se tait pendant la durée choisie. Modifiée ou relancée, elle repart de zéro.
- **Une source muette ne donne aucune valeur** : la condition n'est alors pas remplie. Une alerte ne se déclenche jamais sur un cours périmé.
- Sur BTC et ETH, dont toutes les transactions sont lues, une pointe entre deux lectures compte. Ailleurs, le cours est celui que la plateforme publie, toutes les une à cinq secondes.

## Mesures

Cours, variation sur 24 heures ou sur la barre, RSI, volume contre l'habitude, delta, écart au VWAP du jour et aux extrêmes des vingt barres d'avant, plus gros ordre en une minute, part des achats dans le carnet, écart entre achat et vente, liquidations d'OKX, financement, minutes avant la Fed.

## Essai sur le passé

- Les fonctions du direct sont réutilisées telles quelles sur les barres closes. Le plus haut et le plus bas d'une barre comptent pour un cours.
- L'essai donne la suite de chaque déclenchement : une heure, quatre heures et un jour après.
- Carnet, gros ordres, liquidations, financement et agenda n'ont pas de passé ici : l'essai nomme les conditions qu'il ne peut pas juger, au lieu de les supposer.

## Comment elles préviennent

- **À l'écran** : un avis en haut de la fenêtre, quel que soit l'écran ouvert, avec un bouton vers `ALERTES`.
- **Par un son** : deux notes fabriquées par l'interface. Un navigateur ne joue rien avant un premier clic dans la page.
- **Par le système** : l'application de bureau l'envoie elle-même, fenêtre réduite ou non, avec le module officiel de Tauri. Dans un navigateur, il faut l'accord de l'utilisateur, et `localhost` ou une adresse en `https`.
- L'interface attend la réponse du moteur au lieu de le relire à heure fixe : un navigateur ralentit les minuteries d'un onglet caché, pas les réponses.

**Webhook et Telegram ne sont pas proposés.** Leur adresse ou leur jeton est un secret, à garder dans le trousseau du système, prévu en phase 4 ; et les serveurs de Telegram ne sont pas joignables depuis l'environnement d'essai.

## Limite

Quatre marchés au plus peuvent rester ouverts pour les alertes, en plus de BTC et d'ETH : le moteur en ouvre seize à la demande, et les écrans et le compte simulé gardent le reste. Surveiller un cours, une variation, un financement ou des liquidations n'en ouvre aucun.
