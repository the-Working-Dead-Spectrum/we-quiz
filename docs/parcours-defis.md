# FASTQUIZZ – PARCOURS DES DÉFIS
## Game Design Document & Cahier des charges technique

**Version :** 1.0  
**Statut :** Spécification V1  
**Type :** Mini-jeu de plateau 2D multijoueur  
**Plateforme :** Web / Mobile responsive  
**Backend :** NestJS  
**Frontend :** SvelteKit + Tailwind CSS  
**Temps réel :** WebSocket  
**Stockage temporaire :** Redis (Upstash)  
**Base de données :** PostgreSQL + Prisma

---

# 1. PRÉSENTATION DU JEU

## 1.1. Concept

Le Parcours des défis est un mini-jeu de plateau 2D multijoueur inspiré des jeux de l'oie.

Les joueurs incarnent des personnages représentés par des pions sur un parcours composé de 40 cases.

À tour de rôle, chaque joueur lance un dé virtuel et avance du nombre de cases correspondant au résultat obtenu.

Chaque case peut déclencher un événement particulier : question de culture générale, défi, duel, bonus, piège ou événement aléatoire.

Le but est d'être le premier joueur à atteindre la case d'arrivée.

Contrairement à un simple jeu de hasard, la progression dépend également des connaissances, des choix tactiques et de l'utilisation intelligente des pouvoirs.

## 1.2. Promesse du jeu

Avancer, réfléchir, prendre des risques, exploiter les opportunités et parfois ralentir ses adversaires pour atteindre la ligne d'arrivée avant eux.

Le jeu doit proposer :
- Des parties courtes et dynamiques.
- Une expérience multijoueur conviviale.
- Des événements imprévisibles.
- Des choix stratégiques accessibles.
- Des interactions entre les joueurs.
- Des retournements de situation sans déséquilibrer la partie.

## 1.3. Objectifs

Les objectifs du jeu sont :

1. Proposer une expérience différente du quiz classique.
2. Réutiliser les banques de questions existantes de FastQuizz.
3. Réutiliser les défis du mode Action ou Vérité.
4. Encourager les interactions entre joueurs.
5. Favoriser la rejouabilité.
6. Permettre l'ajout de nouveaux plateaux et événements dans les versions futures.

---

# 2. CARACTÉRISTIQUES GÉNÉRALES

| Paramètre | Valeur V1 |
|---|---|
| Nombre minimum de joueurs | 2 |
| Nombre maximum de joueurs | 4 |
| Nombre de cases | 40 |
| Case de départ | 1 |
| Case d'arrivée | 40 |
| Dé | 6 faces |
| Nombre de dés | 1 |
| Mode de jeu | Au tour par tour |
| Durée cible | 5 à 12 minutes |
| Durée maximale d'un tour | 45 secondes |
| Pouvoirs disponibles | 3 |
| Pouvoirs en réserve | 2 maximum |
| Questions | Banque FastQuizz |
| Défis | Banque Action ou Vérité |
| Victoire | Premier à atteindre la case 40 |

Ces valeurs doivent être configurables côté serveur afin de permettre des ajustements sans modifier les règles fondamentales du jeu.

---

# 3. ORGANISATION DU PLATEAU

## 3.1. Structure

Le plateau est constitué de 40 cases organisées en un parcours sinueux.

Les cases sont disposées de manière à permettre une navigation lisible sur ordinateur et mobile.

Chaque joueur possède :
- Un pion identifiable.
- Une position sur le plateau.
- Un nombre de points.
- Une réserve de pouvoirs.
- Un historique des événements rencontrés.

Le plateau est identique pour tous les participants d'une même partie.

Les cases spéciales ne sont pas générées aléatoirement pendant la partie. Leur emplacement est défini dans la configuration du plateau.

## 3.2. Répartition des cases

| Type de case | Nombre |
|---|---:|
| Départ | 1 |
| Quiz | 11 |
| Bonus | 5 |
| Piège | 5 |
| Duel | 4 |
| Défi | 6 |
| Mystère | 4 |
| Repos | 3 |
| Arrivée | 1 |
| **TOTAL** | **40** |

La répartition des 38 cases intermédiaires est donc :

- 29 % de cases Quiz.
- 13 % de cases Bonus.
- 13 % de cases Piège.
- 11 % de cases Duel.
- 16 % de cases Défi.
- 11 % de cases Mystère.
- 8 % de cases Repos.

Les pourcentages sont arrondis.

## 3.3. Identité visuelle des cases

Chaque type de case doit avoir une couleur et une icône distinctives.

| Type | Couleur indicative | Icône |
|---|---|---|
| Quiz | Bleu | Brain |
| Bonus | Vert | Gift |
| Piège | Rouge | AlertTriangle |
| Duel | Violet | Swords |
| Défi | Orange | Flame |
| Mystère | Turquoise | Dice |
| Repos | Gris | Coffee |
| Départ | Bleu foncé | Flag |
| Arrivée | Doré | Trophy |

Les couleurs ne doivent pas être le seul moyen d'identifier une case. Chaque case doit également posséder une icône et un libellé accessible.

## 3.4. Disposition des cases

La configuration du plateau doit être stockée sous forme de données.

Chaque case possède :

- Un identifiant.
- Un numéro.
- Un type.
- Une position graphique X/Y.
- Un éventuel effet.
- Un statut actif ou inactif.

Exemple de configuration :

```json
{
  "id": "cell_16",
  "number": 16,
  "type": "QUIZ",
  "position": {
    "x": 420,
    "y": 280
  },
  "effect": {
    "type": "ADVANCE",
    "value": 1
  }
}
```

Les coordonnées graphiques ne doivent pas être utilisées comme logique de déplacement. Le déplacement se fait toujours à partir du numéro de case.

---

# 4. DÉROULEMENT D'UNE PARTIE

## 4.1. Création de la salle

Un joueur crée une salle de jeu.

Il devient automatiquement l'hôte de la partie.

La salle dispose :
- D'un identifiant unique.
- D'un code d'invitation.
- D'une liste de participants.
- D'une configuration de partie.
- D'un statut.

Statuts possibles :

- WAITING : salle en attente.
- STARTING : initialisation.
- IN_PROGRESS : partie en cours.
- FINISHED : partie terminée.
- CANCELLED : partie annulée.

## 4.2. Rejoindre une partie

Les autres joueurs peuvent rejoindre la salle à l'aide de son code d'invitation.

Conditions :
- La salle doit être en statut WAITING.
- Le nombre maximum de joueurs ne doit pas être atteint.
- Le joueur ne doit pas déjà être présent.
- Chaque joueur doit disposer d'une identité unique dans la partie.

## 4.3. Démarrage

La partie peut commencer lorsque deux joueurs au minimum sont présents.

L'hôte peut lancer la partie si les conditions sont remplies.

Au démarrage :
1. Le serveur vérifie la configuration.
2. Les participants sont enregistrés.
3. Les positions initiales sont définies.
4. Les scores sont initialisés à zéro.
5. Les pouvoirs sont initialisés.
6. L'ordre des joueurs est déterminé.
7. Les événements et les défis disponibles sont préparés.
8. Le premier tour est lancé.

L'ordre des joueurs est déterminé aléatoirement au début de la partie.

Il reste fixe pendant toute la partie, sauf règle particulière ajoutée ultérieurement.

## 4.4. Séquence d'un tour

Chaque tour suit obligatoirement les étapes suivantes :

1. Désignation du joueur actif.
2. Affichage du panneau de tour.
3. Présentation des pouvoirs disponibles.
4. Possibilité d'utiliser un pouvoir autorisé avant le lancer.
5. Lancement du dé.
6. Validation du résultat par le serveur.
7. Déplacement du pion.
8. Activation de la case d'arrivée.
9. Résolution de l'événement.
10. Application des effets et des points.
11. Vérification des conditions de victoire.
12. Clôture du tour.
13. Désignation du joueur suivant.

Un joueur ne peut pas lancer le dé deux fois pendant le même tour, sauf utilisation explicite d'un pouvoir autorisé.

---

# 5. SYSTÈME DE DÉPLACEMENT

## 5.1. Dé virtuel

Le jeu utilise un dé classique à six faces.

Résultats possibles :

1, 2, 3, 4, 5 ou 6.

Le résultat doit être généré exclusivement côté serveur avec un générateur aléatoire sécurisé.

Le frontend ne doit jamais décider du résultat du dé.

## 5.2. Déplacement

La nouvelle position est calculée selon la formule :

```text
nouvelle_position = position_actuelle + résultat_du_dé
```

La position ne peut jamais dépasser la case 40.

## 5.3. Cases traversées

Seule la case d'arrivée déclenche un événement.

Les cases traversées pendant le déplacement ne déclenchent aucun effet.

## 5.4. Exemple

Un joueur se trouve sur la case 12.

Il lance le dé et obtient 4.

Il avance de la case 12 à la case 16.

La case 16 est une case Quiz.

Le serveur déclenche donc un événement Quiz.

## 5.5. Arrivée

Lorsqu'un joueur atteint ou dépasse la case 40, il remporte immédiatement la partie.

Exemple :

Position actuelle : 37.

Résultat du dé : 5.

Le joueur atteint la case 40 et remporte la partie.

Aucun événement de case intermédiaire ne doit être déclenché.

---

# 6. DESCRIPTION DES CASES

## 6.1. Case Quiz

Nombre : 11.

Objectif : tester les connaissances du joueur.

Lorsqu'un joueur arrive sur cette case, une question lui est présentée.

Les questions proviennent de la banque FastQuizz.

### Règles

- Une question est sélectionnée côté serveur.
- Le joueur dispose de 15 secondes pour répondre.
- Une seule réponse est autorisée.
- Une bonne réponse rapporte 20 points.
- Une bonne réponse permet également d'avancer d'une case supplémentaire.
- Une mauvaise réponse ne donne aucun point.
- Une absence de réponse est considérée comme une mauvaise réponse.
- La question ne doit pas être répétée dans la même partie.

### Exemple

Question :

Quel langage est principalement utilisé pour développer des applications Android natives modernes ?

Réponses :

- PHP
- Kotlin
- Python
- Ruby

Bonne réponse : Kotlin.

Résultat :
- +20 points.
- Avancement supplémentaire d'une case.

L'avancement supplémentaire ne déclenche pas un second événement de case.

## 6.2. Case Bonus

Nombre : 5.

Objectif : offrir un avantage au joueur.

Le serveur sélectionne un bonus prédéfini parmi les effets autorisés.

Bonus disponibles en V1 :

| Bonus | Effet |
|---|---|
| Avance rapide | Avancer de 2 cases |
| Petit bond | Avancer de 1 case |
| Bouclier | Obtenir un bouclier |
| Relance | Obtenir une relance du dé |
| Turbo | Obtenir un pouvoir Turbo |

Un bonus ne doit jamais provoquer une progression au-delà de la case 40 sans déclencher la victoire.

Les bonus de déplacement ne déclenchent pas les effets des cases traversées.

Si un bonus permet d'atteindre la case 40, la victoire est immédiatement déclenchée.

## 6.3. Case Piège

Nombre : 5.

Objectif : ralentir la progression du joueur.

Le serveur sélectionne un piège parmi les effets prédéfinis.

Pièges possibles :

| Piège | Effet |
|---|---|
| Recul | Reculer de 2 cases |
| Petite pénalité | Perdre 10 points |
| Tour perdu | Ne pas jouer au prochain tour |
| Perte de bonus | Perdre un pouvoir en réserve |

Le système doit éviter les pénalités excessives.

Un joueur ne peut pas descendre en dessous de la case 1.

Les points ne peuvent jamais devenir négatifs.

Le bouclier peut annuler un piège compatible avec son effet.

## 6.4. Case Duel

Nombre : 4.

Objectif : introduire une interaction directe entre deux joueurs.

Le joueur actif choisit un adversaire parmi les participants encore en jeu.

Les deux joueurs reçoivent la même question.

### Déroulement

1. Le joueur actif choisit un adversaire.
2. Le serveur sélectionne une question.
3. Les deux joueurs reçoivent la question simultanément.
4. Ils disposent de 15 secondes pour répondre.
5. Les réponses sont enregistrées côté serveur.
6. Le serveur détermine le vainqueur.

### Détermination du résultat

- Une seule bonne réponse : son auteur gagne.
- Deux bonnes réponses : le temps de réponse le plus court gagne.
- Deux mauvaises réponses : égalité.
- Une seule réponse reçue : le joueur ayant répondu correctement gagne.
- Aucune réponse correcte : égalité.

### Récompense

Le gagnant obtient :

- 30 points.
- Une case supplémentaire.

En cas d'égalité, aucun joueur ne reçoit de récompense.

Le joueur défié ne perd pas de points en cas de défaite.

Les deux réponses doivent être validées côté serveur.

## 6.5. Case Défi

Nombre : 6.

Objectif : intégrer le mode Action ou Vérité dans le parcours.

Les défis sont issus de la banque existante du mode Action ou Vérité.

Ils doivent être prédéfinis et modérés.

### Types de défis

- ACTION
- VERITE

### Catégories possibles

- Humour.
- Amitié.
- Créativité.
- Culture générale.
- Défis de groupe.
- Connaissance de soi.

### Intensité

| Niveau | Description |
|---|---|
| 1 | Facile et amusant |
| 2 | Plus impliquant |
| 3 | Plus audacieux, dans les limites autorisées |

### Règles

- Le joueur reçoit un défi aléatoire.
- Le défi ne peut pas être choisi dans une liste.
- Les défis déjà utilisés dans la partie ne doivent pas être reproposés.
- Le joueur dispose de 30 secondes pour effectuer le défi ou répondre.
- Le joueur peut utiliser son joker s'il en possède encore un.
- Un défi réussi rapporte 20 points.
- Un défi passé ne rapporte aucun point.
- Le joueur ne reçoit pas de pénalité automatique en cas de refus.

### Validation

Pour les questions Vérité, le joueur valide sa réponse.

Pour les actions, le joueur peut déclarer avoir terminé.

Un vote des autres participants peut être ajouté dans une version ultérieure.

Le système ne doit pas prétendre vérifier automatiquement l'exécution réelle d'une action physique.

## 6.6. Case Mystère

Nombre : 4.

Objectif : introduire un événement imprévisible.

Le serveur tire une carte parmi les événements disponibles.

Cartes Mystère proposées :

| Carte | Effet |
|---|---|
| Coup de pouce | Avancer de 2 cases |
| Chance | Obtenir un bouclier |
| Relance | Obtenir une relance |
| Petit malheur | Reculer de 2 cases |
| Vol de points | Prendre 20 points à un adversaire |
| Échange | Échanger sa position avec un adversaire |
| Turbo | Obtenir un pouvoir Turbo |

### Règles

- Le tirage est effectué exclusivement côté serveur.
- Les cartes sont définies à l'avance.
- Le joueur ne connaît pas le contenu avant le tirage.
- Les événements incompatibles avec la situation actuelle sont exclus.
- Un événement ne peut être appliqué qu'une seule fois.
- Une carte Mystère ne peut pas provoquer une boucle infinie d'événements.

Exemple :

Si le joueur obtient une carte Échange, mais qu'aucun adversaire n'est dans une position valide, le serveur doit sélectionner un autre événement compatible.

## 6.7. Case Repos

Nombre : 3.

Objectif : introduire des moments sans pénalité ni récompense.

Aucun événement n'est déclenché.

Le tour se termine normalement.

---

# 7. SYSTÈME DE POUVOIRS

## 7.1. Principe

Les pouvoirs permettent aux joueurs de prendre des décisions stratégiques.

Un joueur peut posséder deux pouvoirs maximum en réserve.

Les pouvoirs sont obtenus grâce aux cases Bonus ou Mystère.

Un pouvoir ne peut être utilisé que dans les conditions prévues.

## 7.2. Pouvoirs de la V1

### Bouclier

Effet :

Annule une pénalité de type Piège compatible.

Règles :
- Utilisation avant l'application de la pénalité.
- Consommation immédiate.
- Ne protège pas contre les défaites en Duel.
- Ne peut pas annuler une pénalité déjà appliquée.

### Relance

Effet :

Permet de relancer le dé une fois.

Règles :
- Utilisation avant le déplacement.
- Le résultat initial est définitivement annulé.
- Le nouveau résultat remplace le premier.
- Un seul résultat final est conservé.

### Turbo

Effet :

Ajoute 2 cases au déplacement.

Règles :
- Utilisation avant le déplacement.
- Le pouvoir est consommé immédiatement.
- Le déplacement total est calculé côté serveur.
- Les cases traversées ne déclenchent pas leurs effets.

## 7.3. Limites

- Maximum de deux pouvoirs en réserve.
- Un seul pouvoir utilisé par tour.
- Un pouvoir ne peut être utilisé qu'une fois.
- Un pouvoir consommé ne peut pas être récupéré automatiquement.
- Un pouvoir ne peut pas être utilisé après son expiration.
- Les pouvoirs ne doivent pas permettre de contourner les conditions de victoire.

Les pouvoirs Vol et Échange sont reportés à la V2 afin de limiter la complexité de la première version.

---

# 8. SYSTÈME DE POINTS

Les points permettent de valoriser les performances.

Ils ne remplacent pas la progression sur le plateau.

| Événement | Points |
|---|---:|
| Bonne réponse Quiz | +20 |
| Victoire en Duel | +30 |
| Défi réussi | +20 |
| Mauvaise réponse | 0 |
| Défi passé | 0 |
| Piège | -10 |
| Égalité en Duel | 0 |

Le score minimum est zéro.

Les points sont attribués exclusivement côté serveur.

Ils sont conservés pendant toute la partie.

Les points ne peuvent pas être transférés directement entre joueurs en dehors des événements explicitement autorisés.

## 8.1. Utilisation des points

En V1, les points servent à :
- Établir le classement secondaire.
- Départager les joueurs en cas d'égalité de position.
- Afficher les performances individuelles.

Ils ne peuvent pas être utilisés pour acheter des pouvoirs.

---

# 9. RÈGLES DE VICTOIRE

## 9.1. Condition principale

Le premier joueur qui atteint ou dépasse la case 40 remporte la partie.

## 9.2. Fin immédiate

La victoire est validée immédiatement côté serveur.

Le serveur :
1. Vérifie la position.
2. Enregistre le vainqueur.
3. Modifie le statut de la partie.
4. Bloque les nouvelles commandes de jeu.
5. Envoie le résultat à tous les participants.

## 9.3. Classement final

Le classement suit cet ordre :

1. Ordre d'arrivée.
2. Position sur le plateau si aucun joueur n'a encore atteint l'arrivée.
3. Nombre de points.
4. Nombre de bonnes réponses.

Le premier joueur à atteindre l'arrivée est toujours le vainqueur.

Le nombre de points ne peut pas annuler une victoire déjà validée.

---

# 10. EXPÉRIENCE UTILISATEUR

## 10.1. Écran d'attente

L'écran d'attente doit afficher :

- Nom du jeu.
- Code de la salle.
- Liste des joueurs.
- Avatars.
- Statut de connexion.
- Nombre de joueurs présents.
- Paramètres de la partie.
- Bouton de démarrage pour l'hôte.

## 10.2. Écran principal

L'écran principal est composé de quatre zones.

### Plateau central

Affiche :
- Les 40 cases.
- Les différents types de cases.
- Les pions.
- Les positions.
- Les animations de déplacement.
- Les effets visuels.

### Panneau des joueurs

Affiche :
- Avatar.
- Nom.
- Position actuelle.
- Nombre de points.
- Pouvoirs disponibles.
- Indicateur du joueur actif.

### Zone d'action

Affiche :
- Bouton de lancer du dé.
- Résultat du dé.
- Boutons des pouvoirs.
- Questions.
- Défis.
- Résultats des événements.

### Journal de partie

Affiche les dernières actions :

- Hugho a obtenu 4 au dé.
- Hugho avance à la case 16.
- Hugho répond correctement.
- Hugho gagne 20 points.
- Le prochain joueur est désigné.

## 10.3. Animations

Les animations suivantes sont nécessaires :

- Animation de lancer du dé.
- Déplacement progressif du pion.
- Mise en évidence de la case active.
- Apparition d'une carte Quiz.
- Animation de bonus.
- Animation de piège.
- Animation de duel.
- Animation de victoire.

Les animations ne doivent jamais modifier la logique du jeu.

Le serveur valide d'abord les changements. Le frontend les anime ensuite.

## 10.4. Responsive design

Le plateau doit être adapté aux écrans mobiles.

Sur mobile :
- Le plateau occupe la majeure partie de l'écran.
- Les informations des joueurs restent accessibles.
- La zone d'action doit être facilement utilisable au toucher.
- Les questions et les défis apparaissent dans une carte lisible.
- Les animations ne doivent pas bloquer les interactions.

Le jeu doit rester jouable sur les navigateurs mobiles sans installation supplémentaire.

---

# 11. ARCHITECTURE TECHNIQUE

## 11.1. Technologies

| Couche | Technologie |
|---|---|
| Frontend | SvelteKit |
| UI | Tailwind CSS |
| Plateau | SVG |
| Animations | CSS / JavaScript |
| Backend | NestJS |
| Temps réel | WebSocket |
| Cache | Redis / Upstash |
| Base de données | PostgreSQL |
| ORM | Prisma |

Aucun moteur 3D n'est nécessaire.

Le plateau est un environnement 2D. SVG est recommandé pour les cases, les chemins et les pions.

## 11.2. Organisation backend

Structure proposée :

```text
src/
├── game-modes/
│   └── challenge-path/
│       ├── challenge-path.module.ts
│       ├── challenge-path.gateway.ts
│       ├── challenge-path.service.ts
│       ├── challenge-path.repository.ts
│       ├── challenge-path.engine.ts
│       ├── challenge-path.dice.ts
│       ├── challenge-path.effects.ts
│       ├── challenge-path.scoring.ts
│       ├── challenge-path.validation.ts
│       ├── challenge-path.constants.ts
│       ├── challenge-path.types.ts
│       └── dto/
│           ├── create-game.dto.ts
│           ├── join-game.dto.ts
│           ├── roll-dice.dto.ts
│           ├── use-power.dto.ts
│           ├── answer-question.dto.ts
│           ├── complete-challenge.dto.ts
│           └── resolve-duel.dto.ts
```

## 11.3. Responsabilités

### Gateway

Responsable de :
- Réceptionner les événements WebSocket.
- Vérifier l'identité du joueur.
- Vérifier son appartenance à la salle.
- Transmettre les commandes au service.
- Diffuser les changements validés.

### Service

Responsable de :
- Gérer le cycle de vie de la partie.
- Déterminer le joueur actif.
- Valider les actions.
- Gérer les tours.
- Déclencher les effets.

### Engine

Responsable de :
- Calculer les déplacements.
- Déterminer les événements des cases.
- Appliquer les règles.
- Vérifier les conditions de victoire.

### Dice

Responsable de :
- Générer les résultats aléatoires côté serveur.
- Gérer les relances.
- Garantir un résultat final unique par tour.

### Effects

Responsable de :
- Appliquer les bonus.
- Appliquer les pièges.
- Appliquer les événements Mystère.
- Gérer les effets des pouvoirs.

### Scoring

Responsable de :
- Calculer les points.
- Appliquer les pénalités.
- Maintenir les scores.
- Préparer le classement.

---

# 12. ÉVÉNEMENTS WEBSOCKET

Tous les événements doivent être authentifiés et associés à une partie.

## 12.1. Événements entrants

| Événement | Description |
|---|---|
| board:create | Création d'une partie |
| board:join | Rejoindre une partie |
| board:start | Démarrer la partie |
| board:roll-dice | Demander le lancer du dé |
| board:use-power | Utiliser un pouvoir |
| board:answer | Soumettre une réponse |
| board:complete-challenge | Valider un défi |
| board:choose-duel | Choisir un adversaire |
| board:submit-duel-answer | Répondre à un duel |
| board:leave | Quitter la partie |
| board:reconnect | Reconnexion |

## 12.2. Événements sortants

| Événement | Description |
|---|---|
| board:created | Partie créée |
| board:player-joined | Joueur ajouté |
| board:player-left | Joueur parti |
| board:started | Partie démarrée |
| board:turn-start | Nouveau tour |
| board:dice-result | Résultat du dé |
| board:player-moved | Déplacement du pion |
| board:cell-activated | Activation d'une case |
| board:question | Question affichée au joueur concerné |
| board:challenge | Défi affiché au joueur concerné |
| board:duel-started | Duel commencé |
| board:duel-result | Résultat du duel |
| board:power-used | Pouvoir utilisé |
| board:score-updated | Score actualisé |
| board:turn-end | Tour terminé |
| board:game-state | État synchronisé |
| board:game-finished | Partie terminée |

## 12.3. Format commun des événements

Chaque commande doit contenir au minimum :

```json
{
  "gameId": "game_123",
  "turnId": "turn_456",
  "commandId": "cmd_789",
  "payload": {}
}
```

Le serveur doit vérifier :
- L'identité du joueur.
- La validité de la partie.
- Le statut de la partie.
- L'identifiant du tour.
- L'ordre des actions.
- La validité de la commande.
- L'absence de répétition.

Les événements sensibles ne doivent jamais être acceptés uniquement parce qu'ils proviennent d'un client connecté à la salle.

---

# 13. MACHINE À ÉTATS

## 13.1. États de la partie

```text
WAITING
STARTING
IN_PROGRESS
FINISHED
CANCELLED
```

## 13.2. États d'un tour

```text
TURN_START
POWER_SELECTION
DICE_ROLL
MOVING
RESOLVING
WAITING_FOR_ANSWER
WAITING_FOR_CHALLENGE
WAITING_FOR_DUEL
TURN_END
```

## 13.3. Transitions

```mermaid
stateDiagram-v2
    [*] --> WAITING
    WAITING --> STARTING: Démarrage
    STARTING --> IN_PROGRESS: Initialisation terminée
    IN_PROGRESS --> TURN_START
    TURN_START --> POWER_SELECTION
    POWER_SELECTION --> DICE_ROLL
    DICE_ROLL --> MOVING
    MOVING --> RESOLVING
    RESOLVING --> WAITING_FOR_ANSWER: Quiz
    RESOLVING --> WAITING_FOR_DUEL: Duel
    RESOLVING --> WAITING_FOR_CHALLENGE: Défi
    RESOLVING --> TURN_END: Autre case
    WAITING_FOR_ANSWER --> TURN_END
    WAITING_FOR_DUEL --> TURN_END
    WAITING_FOR_CHALLENGE --> TURN_END
    TURN_END --> FINISHED: Victoire
    TURN_END --> TURN_START: Joueur suivant
    IN_PROGRESS --> CANCELLED: Annulation autorisée
```

Une commande invalide ne doit jamais provoquer une transition d'état.

---

# 14. MODÈLE DE DONNÉES

Les modèles suivants constituent une proposition d'intégration.

Les entités existantes de FastQuizz doivent être réutilisées lorsqu'elles couvrent déjà le besoin. Il ne faut pas créer de doublons pour les utilisateurs, les salles, les joueurs ou les questions.

## 14.1. Partie

```prisma
enum BoardGameStatus {
  WAITING
  STARTING
  IN_PROGRESS
  FINISHED
  CANCELLED
}

model ChallengePathGame {
  id             String           @id @default(cuid())
  roomId         String           @unique
  status         BoardGameStatus  @default(WAITING)
  currentTurnId  String?
  currentPlayerId String?
  winnerId       String?
  boardConfig    Json
  settings       Json
  startedAt      DateTime?
  finishedAt     DateTime?
  createdAt      DateTime         @default(now())
  updatedAt      DateTime         @updatedAt

  players        ChallengePathPlayer[]
  turns          ChallengePathTurn[]
}
```

## 14.2. Joueurs

```prisma
model ChallengePathPlayer {
  id          String   @id @default(cuid())
  gameId      String
  userId      String
  position    Int      @default(1)
  score       Int      @default(0)
  turnOrder   Int
  isActive    Boolean  @default(true)
  powers      Json
  jokerUsed   Boolean  @default(false)
  joinedAt    DateTime @default(now())

  game        ChallengePathGame @relation(
    fields: [gameId],
    references: [id],
    onDelete: Cascade
  )

  @@unique([gameId, userId])
  @@index([gameId, turnOrder])
}
```

## 14.3. Tours

```prisma
enum BoardTurnStatus {
  TURN_START
  POWER_SELECTION
  DICE_ROLL
  MOVING
  RESOLVING
  WAITING_FOR_ANSWER
  WAITING_FOR_DUEL
  WAITING_FOR_CHALLENGE
  TURN_END
  COMPLETED
  EXPIRED
}

model ChallengePathTurn {
  id          String          @id @default(cuid())
  gameId      String
  playerId    String
  turnNumber  Int
  status      BoardTurnStatus
  diceResult  Int?
  startPosition Int
  endPosition Int?
  startedAt   DateTime        @default(now())
  completedAt DateTime?

  game        ChallengePathGame @relation(
    fields: [gameId],
    references: [id],
    onDelete: Cascade
  )

  @@unique([gameId, turnNumber])
  @@index([gameId, playerId])
}
```

## 14.4. Événements de partie

```prisma
model ChallengePathEvent {
  id          String   @id @default(cuid())
  gameId      String
  turnId      String?
  playerId    String?
  eventType   String
  payload     Json
  createdAt   DateTime @default(now())

  @@index([gameId, createdAt])
}
```

## 14.5. Pouvoirs

Les pouvoirs doivent être identifiés par leur type.

Exemple de structure JSON :

```json
{
  "SHIELD": 1,
  "REROLL": 0,
  "TURBO": 1
}
```

Le serveur doit vérifier les quantités avant chaque utilisation.

Les changements doivent être réalisés de manière atomique.

## 14.6. Événements et historique

Les événements importants doivent être enregistrés afin de permettre :
- La reprise d'une partie.
- L'analyse des performances.
- Le débogage.
- La consultation de l'historique.
- La détection des commandes répétées.

Les événements doivent être enregistrés dans un ordre cohérent.

---

# 15. REDIS ET PERSISTANCE

Redis peut être utilisé pour stocker l'état courant de la partie.

Exemple de clé :

```text
challenge-path:game:{gameId}:state
```

Contenu possible :

```json
{
  "gameId": "game_123",
  "status": "IN_PROGRESS",
  "currentPlayerId": "player_1",
  "currentTurnId": "turn_12",
  "players": [
    {
      "id": "player_1",
      "position": 16,
      "score": 120,
      "powers": {
        "SHIELD": 1,
        "REROLL": 0,
        "TURBO": 1
      }
    }
  ]
}
```

Redis doit être utilisé pour les lectures et les mises à jour rapides.

PostgreSQL reste la source durable de l'historique et des données importantes.

Les transitions sensibles doivent être protégées contre les mises à jour concurrentes.

Une stratégie de persistance périodique ou événementielle doit permettre de restaurer une partie après un redémarrage.

La simple présence d'une donnée dans Redis ne doit pas être considérée comme une sauvegarde durable.

---

# 16. SÉCURITÉ ET ANTI-TRICHE

Le serveur est l'unique source de vérité.

Le frontend ne décide jamais :
- Du résultat du dé.
- De la position finale d'un pion.
- Du joueur suivant.
- De l'effet d'une case.
- Du résultat d'un duel.
- Du score final.
- De la victoire.

## 16.1. Tirage du dé

Utiliser un générateur aléatoire sécurisé côté backend.

Ne jamais accepter une valeur de dé fournie par le client.

## 16.2. Questions

Les réponses correctes ne doivent pas être envoyées aux joueurs avant validation de leur réponse.

Une question doit posséder un identifiant unique et une réponse correcte connue du serveur.

## 16.3. Défis

Les défis futurs ne doivent pas être transmis au frontend.

Seul le défi actif est envoyé au joueur concerné.

## 16.4. Pouvoirs

Chaque pouvoir doit être vérifié côté serveur.

Un pouvoir consommé ne peut pas être réutilisé.

## 16.5. Idempotence

Chaque commande sensible doit posséder un identifiant unique.

Si une commande est reçue plusieurs fois, elle ne doit être appliquée qu'une seule fois.

## 16.6. Concurrence

Les opérations suivantes doivent être protégées :

- Lancer du dé.
- Déplacement.
- Activation d'une case.
- Utilisation d'un pouvoir.
- Attribution de points.
- Validation de réponse.
- Détermination du vainqueur.

Une transaction ou un mécanisme de verrouillage adapté doit empêcher deux commandes concurrentes de modifier le même tour.

---

# 17. GESTION DES DÉCONNEXIONS

La déconnexion d'un joueur ne doit pas bloquer toute la partie.

## 17.1. Déconnexion temporaire

Lorsqu'un joueur se déconnecte :

1. Le serveur conserve son état.
2. Son pion reste sur le plateau.
3. Son tour est suspendu pendant une durée maximale de 20 secondes si le tour est actif.
4. Le joueur peut se reconnecter.
5. La partie reprend si la reconnexion intervient dans le délai autorisé.

## 17.2. Expiration

Si le joueur ne revient pas :

- Son tour est automatiquement terminé.
- Aucun lancer supplémentaire n'est autorisé.
- Le serveur désigne le joueur suivant.

## 17.3. Reconnexion

Lorsqu'un joueur revient :

- Son identité est vérifiée.
- Son état est rechargé.
- La position du pion est synchronisée.
- Les scores sont synchronisés.
- Le tour courant est transmis s'il est toujours actif.

## 17.4. Déconnexion de l'hôte

L'hôte ne doit pas être un point de défaillance de la partie.

Si l'hôte quitte :
- La partie continue si les conditions sont réunies.
- Un autre joueur peut devenir hôte.
- Le changement est communiqué à tous les participants.

---

# 18. GESTION DU TEMPS

| Action | Durée |
|---|---:|
| Lancer le dé | 10 secondes |
| Répondre à un Quiz | 15 secondes |
| Répondre à un Duel | 15 secondes |
| Réaliser un Défi | 30 secondes |
| Choisir un adversaire | 10 secondes |
| Durée maximale indicative d'un tour | 45 secondes |

Les délais sont gérés par le serveur.

Le client peut afficher un chronomètre, mais ne doit jamais décider seul de l'expiration.

Lorsqu'un délai expire :
- Une réponse absente est considérée comme incorrecte.
- Un duel est résolu selon les règles d'absence de réponse.
- Un défi non validé est considéré comme passé.
- Le tour se termine automatiquement.

---

# 19. GESTION DES TIRAGES ALÉATOIRES

Les questions, défis et cartes Mystère sont prédéfinis.

Le système doit mélanger les contenus côté serveur.

## 19.1. Questions

- Les questions sont sélectionnées dans la banque FastQuizz.
- Les questions incompatibles avec la configuration sont exclues.
- Une question utilisée ne doit pas être répétée dans la même partie.
- Les questions des duels doivent être identiques pour les deux joueurs.
- Le serveur ne transmet pas les réponses correctes avant validation.

## 19.2. Défis

- Les défis proviennent de la banque Action ou Vérité.
- Le joueur ne choisit pas le défi précis.
- Le tirage dépend du type, de la catégorie et de l'intensité autorisés.
- Un défi utilisé ne doit pas être reproposé dans la même partie.
- Les défis incompatibles sont exclus.

## 19.3. Cartes Mystère

Les cartes sont prédéfinies.

Le serveur effectue un tirage aléatoire parmi les cartes compatibles avec la situation.

Il faut éviter les effets impossibles ou incohérents.

Exemple :

Un joueur ne peut pas échanger sa position avec un adversaire si aucun autre joueur actif n'est disponible.

## 19.4. Épuisement des banques

Si toutes les questions ou tous les défis compatibles ont été utilisés :

1. Le serveur vérifie les contenus encore disponibles.
2. Il prépare un nouvel ensemble.
3. Il mélange les éléments.
4. Il évite de reprendre immédiatement les derniers éléments utilisés.

L'épuisement d'une banque ne doit jamais bloquer la partie.

---

# 20. ÉQUILIBRAGE DU GAMEPLAY

Le jeu doit équilibrer trois facteurs :

- Le hasard : résultat du dé et événements Mystère.
- Les connaissances : questions Quiz et Duels.
- La stratégie : pouvoirs, choix d'adversaires et gestion des avantages.

## 20.1. Principes

- Les joueurs en tête ne doivent pas accumuler indéfiniment des avantages.
- Les joueurs en retard doivent conserver une possibilité de revenir.
- Les pénalités doivent rester modérées.
- Les pouvoirs doivent avoir des limites.
- Les questions ne doivent pas être excessivement difficiles.
- Les défis doivent rester réalisables.
- Le hasard ne doit pas être le seul facteur déterminant.

## 20.2. Tests d'équilibrage

Avant le lancement public, réaliser des simulations de parties avec plusieurs profils :

- Joueur répondant correctement à la majorité des questions.
- Joueur obtenant des résultats moyens.
- Joueur utilisant efficacement ses pouvoirs.
- Joueur subissant plusieurs événements négatifs.
- Joueur bénéficiant de nombreux événements positifs.

Mesurer :
- Durée moyenne d'une partie.
- Nombre moyen de tours.
- Nombre de cases parcourues.
- Nombre de questions par joueur.
- Nombre de défis par joueur.
- Fréquence des pouvoirs utilisés.
- Fréquence des événements Mystère.
- Taux de victoire selon l'ordre de jeu.

Les paramètres doivent être ajustés à partir des résultats observés.

---

# 21. TESTS ET CRITÈRES D'ACCEPTATION

## 21.1. Salle

- [ ] Un joueur peut créer une partie.
- [ ] Un joueur peut rejoindre avec un code.
- [ ] Une salle ne dépasse jamais quatre participants.
- [ ] Un joueur ne peut pas rejoindre une partie déjà commencée.
- [ ] Le démarrage est impossible avec moins de deux joueurs.

## 21.2. Déroulement

- [ ] L'ordre des joueurs est correctement défini.
- [ ] Un seul joueur est actif à la fois.
- [ ] Un joueur ne peut pas jouer hors de son tour.
- [ ] Le dé est généré côté serveur.
- [ ] Un double clic ne génère pas deux lancers.
- [ ] Le déplacement est correctement calculé.
- [ ] Seule la case d'arrivée déclenche un événement.

## 21.3. Cases

- [ ] Une case Quiz affiche une question valide.
- [ ] Une bonne réponse ajoute 20 points.
- [ ] Une bonne réponse permet une progression supplémentaire.
- [ ] Une case Bonus applique un bonus valide.
- [ ] Une case Piège applique une pénalité valide.
- [ ] Un Duel fonctionne avec deux joueurs.
- [ ] Une case Défi sélectionne un défi prédéfini.
- [ ] Une case Mystère sélectionne un événement compatible.
- [ ] Une case Repos ne déclenche aucun effet.

## 21.4. Pouvoirs

- [ ] Le Bouclier annule une pénalité compatible.
- [ ] La Relance remplace le résultat initial.
- [ ] Le Turbo ajoute deux cases.
- [ ] Un pouvoir ne peut pas être utilisé sans possession.
- [ ] Un pouvoir consommé ne peut pas être réutilisé.
- [ ] Le joueur ne possède jamais plus de deux pouvoirs.

## 21.5. Temps réel

- [ ] Tous les joueurs voient le même plateau.
- [ ] Tous les joueurs voient les mêmes positions.
- [ ] Le joueur actif est correctement identifié.
- [ ] Les scores sont synchronisés.
- [ ] Les réponses sont validées côté serveur.
- [ ] Les commandes répétées ne créent pas de doublons.
- [ ] Les déconnexions sont correctement gérées.
- [ ] Une reconnexion restaure le bon état.

## 21.6. Fin de partie

- [ ] Le premier joueur qui atteint la case 40 gagne.
- [ ] Le serveur détermine le vainqueur.
- [ ] Les nouvelles commandes sont bloquées après la victoire.
- [ ] Le résultat final est envoyé à tous les joueurs.
- [ ] L'historique de la partie est conservé.

---

# 22. DÉCOUPAGE DU DÉVELOPPEMENT

## Phase 1 – Socle du jeu

Objectif : disposer d'une partie multijoueur fonctionnelle.

- [ ] Création d'une salle.
- [ ] Rejoindre une salle.
- [ ] Gestion des participants.
- [ ] Démarrage.
- [ ] Détermination de l'ordre des joueurs.
- [ ] Plateau 2D statique.
- [ ] Affichage des pions.
- [ ] Synchronisation WebSocket.

## Phase 2 – Moteur de déplacement

- [ ] Lancer du dé.
- [ ] Génération aléatoire côté serveur.
- [ ] Calcul des positions.
- [ ] Déplacement des pions.
- [ ] Validation des tours.
- [ ] Gestion des délais.
- [ ] Détection de l'arrivée.

## Phase 3 – Effets des cases

- [ ] Case Quiz.
- [ ] Case Bonus.
- [ ] Case Piège.
- [ ] Case Duel.
- [ ] Case Défi.
- [ ] Case Mystère.
- [ ] Case Repos.

## Phase 4 – Stratégie

- [ ] Bouclier.
- [ ] Relance.
- [ ] Turbo.
- [ ] Gestion des pouvoirs.
- [ ] Limitation des pouvoirs en réserve.
- [ ] Gestion des événements compatibles.

## Phase 5 – Expérience utilisateur

- [ ] Animation du dé.
- [ ] Animation des déplacements.
- [ ] Animation des événements.
- [ ] Panneau des joueurs.
- [ ] Journal de partie.
- [ ] Écran de victoire.
- [ ] Responsive mobile.

## Phase 6 – Qualité et stabilisation

- [ ] Tests unitaires.
- [ ] Tests d'intégration.
- [ ] Tests WebSocket.
- [ ] Tests de concurrence.
- [ ] Tests de reconnexion.
- [ ] Tests d'équilibrage.
- [ ] Tests de charge.
- [ ] Validation de bout en bout.

---

# 23. PÉRIMÈTRE EXCLU DE LA V1

Pour éviter une complexité excessive, les fonctionnalités suivantes ne sont pas incluses dans la première version :

- Plusieurs plateaux thématiques.
- Personnages personnalisables.
- Boutique de pouvoirs.
- Système d'achat de points.
- Récompenses financières.
- Récompenses numériques payantes.
- Tournois.
- Classement mondial.
- Mode solo contre intelligence artificielle.
- Génération de défis par IA.
- Échange de positions par pouvoir dédié.
- Vol de points par pouvoir dédié.
- Déplacement sur plusieurs chemins.
- Sauvegarde et reprise volontaire de parties terminées.

Ces fonctionnalités pourront être étudiées après validation du gameplay initial.

---

# 24. ÉVOLUTIONS FUTURES

## V2 – Enrichissement

- Nouveaux pouvoirs.
- Nouveaux événements Mystère.
- Plusieurs plateaux.
- Parcours avec embranchements.
- Personnalisation des pions.
- Historique individuel.
- Défis quotidiens.
- Nouvelles catégories de questions.
- Nouveaux types de cases.

## V3 – Compétition

- Classements globaux.
- Tournois.
- Saisons.
- Parties classées.
- Récompenses numériques authentifiables.
- Badges de progression.
- Statistiques avancées.

Les récompenses ne devront être introduites qu'après définition d'un financement et d'un mécanisme d'authentification fiable.

---

# 25. PRINCIPES NON NÉGOCIABLES

Les principes suivants doivent être respectés pendant tout le développement :

1. Le serveur est l'unique source de vérité.
2. Le frontend ne décide jamais des résultats du jeu.
3. Les tirages sont réalisés côté serveur.
4. Les questions et les défis sont prédéfinis.
5. Les joueurs ne peuvent pas consulter les contenus à venir.
6. Les commandes sensibles doivent être idempotentes.
7. Un tour ne peut être validé qu'une seule fois.
8. Les animations ne modifient jamais la logique du jeu.
9. Les données importantes doivent pouvoir être restaurées.
10. Les règles doivent être testables indépendamment de l'interface graphique.

---

# 26. DÉFINITION OF DONE

Le Parcours des défis V1 est considéré comme terminé lorsque :

- Les fonctionnalités définies dans ce document sont implémentées.
- Les règles sont appliquées exclusivement côté serveur.
- Les événements WebSocket sont sécurisés.
- Les transitions d'état sont cohérentes.
- Les tests unitaires et d'intégration passent.
- Les tests de concurrence sont validés.
- Les tests de reconnexion sont validés.
- Le frontend est utilisable sur mobile et ordinateur.
- Le build frontend est réussi.
- Le build backend est réussi.
- Les migrations Prisma sont validées.
- Une démonstration complète avec quatre joueurs est réussie.
- Aucun bug bloquant n'est identifié.
- Les résultats d'une partie sont correctement persistés.

---

# 27. RÉSUMÉ DU GAMEPLAY

Le Parcours des défis est un jeu de plateau multijoueur dans lequel les joueurs avancent à l'aide d'un dé et rencontrent des événements variés.

La progression est influencée par :

- Le hasard des dés.
- Les connaissances des joueurs.
- Les défis à réaliser.
- Les interactions entre adversaires.
- Les pouvoirs disponibles.
- Les décisions stratégiques.

Le jeu doit rester accessible, rapide et divertissant.

**Règle fondamentale : le hasard donne les opportunités, mais les décisions et les compétences des joueurs influencent la victoire.**

**FIN DU CAHIER DES CHARGES – FASTQUIZZ PARCOURS DES DÉFIS V1**