# Zémi — consignes pour les agents

Application Expo (iPhone, Android) d'envoi de colis par voyageur, avec Supabase et Stripe. Textes et commentaires en français, code en anglais. Mise en service : `README.md`.

## Expo change à chaque version

Avant d'utiliser une API Expo, EAS ou React Native, lire la version de `expo` dans `package.json`, puis `https://docs.expo.dev/versions/v<majeure>.0.0/` ou l'index `https://docs.expo.dev/llms.txt`. Ne pas répondre de mémoire.

- Ajouter un paquet : `npx expo install <paquet>`, jamais `npm install`.
- Ne jamais créer `ios/` ni `android/` à la main : tout passe par `app.json`.
- Écrans dans `src/app/` seulement ; le reste dans `src/features`, `src/ui`, `src/lib`.

## Règles du projet

- **L'argent est décidé par le serveur.** Prix, frais et étapes viennent des fonctions SQL. Le téléphone n'écrit jamais dans les tables : il appelle une fonction (`rpc`).
- Montants en centimes entiers. Tout virement ou remboursement passe par `money_jobs`, avec une clé d'idempotence.
- Une migration déjà déployée ne se modifie pas : en ajouter une nouvelle.
- `src/api/live.ts` et `src/api/demo.ts` suivent la même interface (`types.ts`) : changer les deux.
- Une nouvelle erreur SQL (`raise exception 'code'`) a son message dans `src/domain/errors.ts`.
- `stripe-webhook`, `worker` et `return` sont appelées sans compte (`verify_jwt: false`) et vérifient elles-mêmes l'appelant.

## Avant de dire que c'est fini

`npm run typecheck`, `npm run lint`, `npm test`, `npm run functions:check`. Si la base, les fonctions ou `src/api` changent : `npm run test:e2e` (Docker).
