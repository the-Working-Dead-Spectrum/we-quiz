# Runbook — Déployer le frontend sur Vercel

Le frontend SvelteKit est construit avec `@sveltejs/adapter-vercel` (`svelte.config.js`) :
les assets statiques partent sur le CDN Vercel et une fonction serverless sert le shell de
la SPA (`ssr = false` dans `src/routes/+layout.ts`, aucune route serveur). Il parle au
backend en cross-origin via `PUBLIC_BACKEND_URL` (REST `<backend>/api`, socket
`wss://<backend>/game`) — voir `fastquizz-frontend/src/lib/utils/backend-url.ts`.

Ce déploiement remplace celui du frontend sur Render (`render-frontend.md`) : l'adapter-node
et le script `start` (`node build`) ont été retirés, ce code ne se déploie donc plus tel quel
sur Render. Retour arrière = restaurer l'adapter-node (voir l'historique git).

## Prérequis

- Le backend est déployé et reachable en HTTPS (ex. `https://we-quiz-api.onrender.com`).
  Sans lui, le frontend s'affiche mais chaque appel API et le socket de jeu échouent.
- La variable `FRONTEND_URL` du backend vaut l'origine exacte du frontend Vercel en
  production (ex. `https://we-quiz.vercel.app`, sans slash final) : elle pilote le CORS REST
  (`fastquizz-backend/src/main.ts`) et le contrôle d'`Origin` des 4 gateways WebSocket
  (un mismatch ferme `/game` avec le code 1008).

## Créer le projet Vercel

Vercel dashboard → **Add New** → **Project** → importer le dépôt `we-quiz`, puis :

| Réglage | Valeur |
|---|---|
| Root Directory | `fastquizz-frontend` (le dépôt est un monorepo : le backend ne doit pas être déployé par ce projet) |
| Framework Preset | SvelteKit (déjà fixé par `fastquizz-frontend/vercel.json`) |
| Install Command | `npm ci` (fixé par `vercel.json`, reproductible depuis `package-lock.json`) |
| Build Command | `npm run build` (fixé par `vercel.json`) |
| Output Directory | `.vercel/output`, fixé explicitement par `vercel.json` (écrase le défaut `public` du preset « Other ») |
| Node.js Version | 20, 22 ou 24 — plage `engines` de `package.json`, versions mappées par l'adapter-vercel v6 sur les runtimes `nodejs20.x`/`22.x`/`24.x` |

> **Erreur `[STATIC_BUILD_NO_OUT_DIR] No Output Directory named "public" found`** : Vercel a
> tourné avec le preset « Other » (sortie `public` par défaut) au lieu de SvelteKit. Causes
> possibles : Root Directory resté à la racine du dépôt, ou Output Directory `public` enregistré
> dans le dashboard lors de l'import. Les deux `vercel.json` (racine du dépôt et
> `fastquizz-frontend/`) fixent désormais `framework` + `outputDirectory` explicitement :
> redéployer après push suffit. Si le Root Directory reste la racine du dépôt, c'est le
> `vercel.json` racine qui s'applique (build dans `fastquizz-frontend/`, puis copie de la
> sortie adapter vers `.vercel/output` à la racine, `outputDirectory` canonique) — la configuration recommandée reste
> Root Directory = `fastquizz-frontend`.
>
> **Branche de production** : les déploiements Production suivent la Production Branch du projet
> (`main` par défaut). La configuration Vercel est arrivée sur `parcours-defis` : tant que cette
> branche n'est pas mergée dans `main`, vérifier en Preview sur `parcours-defis`.

Variables d'environnement (**Settings → Environment Variables**, Production + Preview) :

| Variable | Valeur |
|---|---|
| `PUBLIC_BACKEND_URL` | origine du backend déployé, `https://…`, sans chemin ni slash final |

`PUBLIC_BACKEND_URL` est lu au runtime (`$env/dynamic/public`) : après l'avoir modifiée,
redéployer le projet (Deployments → Redeploy) suffit, sans rebuild des assets.

Déploiement CLI possible depuis `fastquizz-frontend/` : `npx vercel --prod`
(les artefacts locaux sont exclus par `.vercelignore`).

## Vérifier

1. Ouvrir l'URL Vercel : la page d'accueil se charge, et un rafraîchissement sur
   `/auth/login`, `/quiz/<token>` ou `/player/join` renvoie bien la SPA (pas de 404 Vercel).
2. DevTools → Network : le login appelle `https://<backend>/api/auth/login` (pas l'hôte Vercel).
3. Lancer une partie : le socket se connecte à `wss://<backend>/game` (statut 101).
   Si la connexion est fermée avec le code 1008, `FRONTEND_URL` côté backend ne correspond
   pas à l'origine Vercel ouverte.

## Limites connues

- **Déploiements Preview** (`https://we-quiz-<hash>-…vercel.app`) : le frontend se charge,
  mais le backend refuse les appels (CORS) et le socket (1008) car il n'accepte qu'une seule
  origine exacte (`FRONTEND_URL`). Pour tester une preview contre le backend réel, il faudrait
  étendre l'autorisation côté backend aux domaines `*.vercel.app` du projet — non fait ici.
- Le backend doit rester ailleurs (Render, inchangé) : Vercel ne déploie ici que le frontend.
  Si le backend Render dort (free plan), la preview/production Vercel subit le même cold start.
