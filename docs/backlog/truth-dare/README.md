# Backlog — Mode Action ou Vérité (Truth or Dare)

> Spec: `docs/truth-dare.md`. Architecture: `docs/adr/0003-truth-dare-integration.md` (v1, figé).

## Statut

| Tâche | Description | Statut |
|---|---|---|
| T-039 | Banque de contenu + règles pures (shuffle, deck, tirage sans catégorie consécutive, joueur suivant) | done |
| T-040 | Service Redis `td:*` (état, joueurs, tokens, deck, jokers, CAS) | done |
| T-041 | Moteur de tours (machine à états, tirage serveur, chrono, déconnexion) | done |
| T-042 | Gateway `/truth-dare` + module + enregistrement app.module | done |
| T-043 | Frontend : store `truth-dare` + écrans création/rejoindre + jeu | done |
| T-044 | Tests backend (rules / engine / redis) | done |
| T-045 | Persistance durable (Prisma) + purge 90 jours | deferred (D-034) |

## Dette

- **D-034** : pas de persistance PostgreSQL ni de purge 90 jours au MVP (Redis-only, TTL 24 h).
- **D-003** : timers en mémoire (instance unique).
- Contenu figé dans le code (`truth-dare-content.ts`) : ajouter des défis = changement de code.