# 0001. Socle technique

**État :** accepté, phase 0.

## Décision

- **Tauri 2.13**, pas la 3 : la version 3 est encore en alpha.
- **React 19, TypeScript 6.0 strict, Vite.** TypeScript 7 existe, mais `typescript-eslint` 8 n'accepte que les versions inférieures à 6.1.
- **Dockview 8** (licence MIT) pour les panneaux ancrables : disposition sérialisable, navigation entre groupes, agrandissement.
- **Zustand** pour l'état d'interface. Aucun tick n'y entrera ; les données de marché iront du canal binaire au moteur de rendu.
- **pnpm et Cargo** en espaces de travail. Seuls les paquets utilisés existent ; les autres dossiers de la section 16 seront créés avec leur premier code.

## Glisser-déposer

Tauri intercepte par défaut le glisser-déposer du système, ce qui bloque celui du HTML5 sous Windows. `dragDropEnabled` est donc à `false`, et Dockview utilise sa stratégie `pointer`, identique dans les trois webviews.

## Conséquence

L'application dépend de la webview du système. Les tests tournent donc sur l'application installée, sous Windows et Linux, et pas seulement dans Chromium.
