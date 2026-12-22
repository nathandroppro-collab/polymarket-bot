# 0002. Espaces de travail et réglages

**État :** accepté, phase 0.

## Décision

SQLite, en journal WAL avec `synchronous=FULL`. La disposition est enregistrée 200 ms après chaque changement, et aussitôt à la fermeture. Un arrêt brutal perd au plus ces 200 ms.

- Une base illisible est renommée, jamais supprimée, et l'utilisateur voit son nouveau chemin.
- Une base écrite par une version plus récente est refusée sans être modifiée.
- Une disposition que l'interface ne sait pas relire est copiée dans `rejected_layout` avant d'être remplacée.
- Des pages prêtes (Order flow, Options, Économie, Devises) sont ajoutées une seule fois, y compris dans une base existante. Une page jamais ouverte ne garde que le nom de son modèle : ses panneaux se placent à la première visite, à la taille de l'écran. Supprimée, elle ne revient pas.
- Une seule instance peut tourner : la seconde rend la main à la première.
- La taille et la position de la fenêtre passent par `tauri-plugin-window-state`, qui n'écrit qu'à la fermeture. Après un arrêt brutal, elles peuvent donc dater de la session précédente. La taille est gardée en pixels physiques : elle paraît différente si l'échelle de l'écran a changé entre-temps.

## Alternative écartée

`localStorage` : pas de transaction, effaçable avec le cache de la webview, illisible depuis le moteur. Il ne sert qu'à `pnpm dev`.
