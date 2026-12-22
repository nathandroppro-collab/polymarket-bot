# 0003. Chaîne de données de marché et affichage

Date : 21 décembre 2026. Phase 1.

## Source : Binance au comptant, hôtes « données seules »

`data-api.binance.vision` et `data-stream.binance.vision` sont publics, sans clé ni compte, et décrits dans la documentation officielle (`faqs/market_data_only.md`). Aucun ordre ne peut y être passé.

- Le carnet suit la procédure officielle : garder les mises à jour, demander un instantané de 5 000 niveaux par côté, écarter ce qu'il contient déjà, vérifier que chaque numéro suit le précédent. Un trou relance la procédure et compte comme une perte.
- Les transactions portent des numéros qui se suivent. Un trou est compté, y compris après une reconnexion.
- **Au-delà des prix extrêmes de l'instantané, la quantité est inconnue.** Le `DOM` y écrit « ? », jamais zéro. Un nouvel instantané est demandé quand il reste moins d'un quart de la profondeur.
- Une réponse 429 ou 418 fait attendre la durée demandée par la bourse, sans couper le flux en direct. Le premier essai coupait la liaison à chaque refus et aggravait la limite.

## Barres : la bourse fait foi, les transactions complètent

L'historique et la barre en cours viennent de Binance ; chaque barre porte le numéro de sa dernière transaction. Le moteur y ajoute seulement les transactions suivantes, une par une et sans trou. S'il en manque une, la barre passe à `INTERROMPU` jusqu'à la prochaine barre de la bourse.

D'anciens volumes journaliers sont plus fins que le pas de quantité actuel. Ils sont arrondis au pas le plus proche, dans l'historique seulement.

## L'interface demande, le moteur répond

Le cahier des charges prévoit un canal binaire. Orvane utilise une réponse binaire par image : l'interface demande une image d'état quand elle est prête à dessiner, une seule à la fois. C'est un tableau de nombres de 64 bits, sans JSON.

Un canal où le moteur pousse aurait demandé un contrôle de débit : une fenêtre masquée ou lente aurait accumulé des messages. Ici, elle ne demande rien, et les calculs voient quand même tous les événements.

## Rendu sur le fil principal

Le cahier des charges prévoit un worker avec `OffscreenCanvas`. WebKitGTK n'offre pas WebGL2 hors écran (mesuré en phase 0), et le dessin mesuré reste très en dessous d'une image. Un seul chemin de code est donc utilisé partout. Réexaminé et confirmé en phase 2 avec la heatmap (décision 0006).

- `packages/renderer` ne dessine que des rectangles, en WebGPU, ou en WebGL2 à défaut. Un test compare les pixels des deux.
- Le texte, le `TAPE` et le `DOM` utilisent un canevas 2D.

## Enregistrement

- Transactions, instantanés, mises à jour du carnet et état de la liaison sont écrits en Parquet (entiers, `DELTA_BINARY_PACKED`, zstd), dans `source=…/symbol=…/date=…/`. Le pas de prix et de quantité est dans les métadonnées de chaque fichier.
- Un fichier par minute, écrit sous un nom provisoire puis renommé. **Un arrêt brutal perd au plus la dernière minute** ; une fermeture normale ne perd rien.
- Les barres ne sont pas enregistrées : elles se recalculent.
- À la limite choisie (50 Go par défaut), les fichiers les plus anciens sont effacés.
