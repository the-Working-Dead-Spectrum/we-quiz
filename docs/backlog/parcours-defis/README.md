# Backlog — Parcours des défis (board game)

> GDD: `docs/parcours-defis.md`. Architecture: `docs/adr/0004-parcours-defis-integration.md` (v1, figé).
> Gateway dédié `/parcours`, Redis `pc:*`, Redis-only au MVP (pas de migration Prisma).

## Découpage (ordre de livraison)

| Phase | Contenu | Statut |
|---|---|---|
| 1 — Socle | Salle, lobby, `pc:start`, ordre aléatoire, plateau SVG statique, pions, `pc:state` | planned |
| 2 — Déplacement | Dé serveur (RNG), `pc:roll`/`pc:dice_result`, déplacement, case d'arrivée, victoire, timers | planned |
| 3 — Cases simples | Quiz (banque FastQuiz, +20/+1), Repos, puis Bonus, Piège | planned |
| 4 — Événements | Mystère (cartes compatibles), Défi (banque Action/Vérité, joker) | planned |
| 5 — Duel | `pc:choose_duel`, même question, 15 s, départage au temps, +30/+1 | planned |
| 6 — Stratégie & finition | Pouvoirs SHIELD/REROLL/TURBO (≤2 en réserve, 1/tour), animations, journal, responsive, tests | planned |

## Dette

- **D-035** : pas de persistance PostgreSQL ni purge 90 j au MVP (Redis-only, TTL 24 h).
- **D-003** : timers en mémoire (instance unique).
- Pas de réassignation d'hôte en V1 (la partie continue, contrôles hôte désactivés).
- Banque de questions réutilisée depuis FastQuiz ; défis depuis `truth-dare-content.ts`.