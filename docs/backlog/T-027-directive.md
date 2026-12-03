# Directive - Implémentation du cœur Mode Survie

## Contexte
Fondation déjà en place : types (mode, survivalLives, lives), constantes, événement `mancheTerminée`, mode sélectionnable par l'hôte (WS/REST), frontend propagation.

## Objectif
Implémenter dans le gateway la logique survie : décrément de vies, élimination en fin de manche, émission `mancheTerminée`, podium si ≤3 survivants, conditions de victoire.

## Points d'entrée
- `game.gateway.ts` : flow question-end (`QUESTION_RESULT` → next step)
- `game.service.ts` / redis : lecture du mode et des vies
- `game-events.dto.ts` : `MancheTermineePayload` déjà défini

## Règles à respecter
- Éliminations uniquement en fin de manche, jamais pendant
- Toutes les questions jouées même si joueurs éliminés virtuellement
- ≤3 survivants en fin de manche → podium direct
- >3 survivants → éliminations basées sur score/erreurs
- Fin : 1 survivant = victoire ; aucun = meilleur score ; plusieurs = continuation

## Tests
- Mettre à jour les mocks si de nouveaux champs
- Ajouter tests d'intégration gateway pour survie
""" filePath">
C:\Users\Aristide Adouko\Downloads\fastQuiz\docs\backlog\T-027-directive.md