# 0007. Orvane dans un navigateur

Date : 22 décembre 2026. Demande de l'utilisateur : un lien pour ouvrir le terminal dans le navigateur. Il prévoit aussi d'installer Orvane sur un VPS.

## Un second programme, le même moteur

`orvane-web` contient l'interface et le moteur de l'application de bureau. Il répond aux mêmes commandes par HTTP au lieu de Tauri ; l'interface choisit l'un ou l'autre au démarrage. Rien n'est réécrit, et les écrans sont identiques.

Une page web sans serveur n'aurait ni enregistrement continu, ni historique de heatmap, ni base locale.

## Accès

- Le programme n'écoute que sur `127.0.0.1`. **Il ne chiffre pas la liaison** : à distance, il faut un tunnel SSH, ou un serveur HTTPS installé devant lui.
- Le lien affiché au démarrage contient une clé aléatoire de 256 bits. Elle devient un cookie réservé à la page, puis quitte l'adresse. Sans elle, toute demande est refusée, y compris pour un fichier de l'interface.
- La clé est gardée dans le dossier de données, lisible par l'utilisateur seul sous Linux et macOS. Effacer le fichier `cle` puis redémarrer annule tous les anciens liens.

## Dossier séparé

`orvane-web` a son propre dossier de données et refuse de démarrer deux fois sur le même. L'application de bureau et lui ne partagent donc pas encore leurs espaces de travail.

## Page de démonstration

`vite build --mode demo` produit une page sans serveur, toujours avec des données fabriquées et le bandeau « DONNÉES DE TEST ». Elle sert à montrer l'interface.
