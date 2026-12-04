# Mode Action ou Vérité

## 1. Présentation

Le mode **Action ou Vérité** est un mode multijoueur dans lequel les participants doivent répondre à des questions personnelles ou réaliser des défis amusants.

À chaque tour, un joueur est désigné et doit choisir entre :

- **Vérité** : répondre honnêtement à une question.
- **Action** : réaliser un gage proposé par le jeu.

Les questions et les gages sont prédéfinis dans une banque de contenu validée. Cependant, leur ordre de présentation est aléatoire afin de rendre chaque partie imprévisible.

## 2. Objectif du mode

L'objectif est de divertir les joueurs, de favoriser les interactions entre participants et de créer une expérience différente des modes de quiz classiques.

Le mode ne repose pas principalement sur les connaissances ou les bonnes réponses, mais sur la participation, l'humour et les interactions entre joueurs.

## 3. Déroulement d'une partie

1. Un joueur crée une salle et invite les autres participants.
2. L'hôte configure les paramètres de la partie.
3. La partie commence lorsque le nombre minimum de joueurs est atteint.
4. Le système désigne automatiquement le joueur qui doit jouer.
5. Le joueur choisit entre Action et Vérité.
6. Le serveur sélectionne un défi correspondant au choix du joueur.
7. Le défi est affiché uniquement lorsque le tirage est effectué.
8. Le joueur répond à la question ou réalise le gage.
9. Le tour est validé et le système désigne le joueur suivant.
10. La partie continue jusqu'à ce que le nombre de tours prévu soit atteint ou que l'hôte décide de l'arrêter.

## 4. Banque de défis

Les questions et les gages doivent être définis et validés avant leur utilisation dans une partie.

Aucun défi ne doit être généré librement par une intelligence artificielle pendant une partie.

Chaque défi doit posséder les informations suivantes :

- Identifiant unique
- Type : ACTION ou VERITE
- Contenu du défi
- Catégorie
- Niveau d'intensité
- Durée estimée
- Nombre de joueurs concernés
- Statut actif ou inactif

### Exemple de défi Action

```json
{
  "type": "ACTION",
  "category": "HUMOUR",
  "intensity": 1,
  "content": "Imite un personnage de dessin animé pendant 15 secondes."
}
```

### Exemple de défi Vérité

```json
{
  "type": "VERITE",
  "category": "AMITIE",
  "intensity": 1,
  "content": "Quel est ton meilleur souvenir avec un ami ?"
}
```

## 5. Système de tirage aléatoire

Les défis doivent être prédéfinis, mais leur ordre de présentation ne doit pas être prévisible.

Au début de la partie, le serveur prépare deux ensembles de défis :

- Une liste de défis Action.
- Une liste de questions Vérité.

Les défis sont mélangés côté serveur.

Lorsqu'un joueur choisit un type, le serveur sélectionne un défi disponible correspondant à ce type.

Le défi sélectionné est ensuite marqué comme utilisé pour la partie en cours.

### Règles de tirage

- Le joueur ne peut pas consulter les défis à venir.
- Le frontend ne reçoit que le défi actuellement sélectionné.
- Un défi déjà utilisé ne doit pas être proposé une seconde fois dans la même partie, sauf si la banque est épuisée.
- Le système doit éviter autant que possible les défis similaires consécutifs.
- Le tirage doit être effectué exclusivement côté serveur.
- Le joueur ne peut pas relancer le tirage pour obtenir un défi différent.

## 6. Gestion des catégories et de l'intensité

Les défis peuvent être répartis dans plusieurs catégories :

- Humour
- Amitié
- Couple
- Créativité
- Connaissance de soi
- Défis de groupe

Chaque défi possède un niveau d'intensité.

| Niveau | Description |
|---|---|
| 1 | Défis simples et amusants |
| 2 | Défis plus impliquants |
| 3 | Défis plus audacieux, dans les limites autorisées |

L'hôte peut choisir le niveau d'intensité autorisé avant le démarrage de la partie.

Le serveur ne doit sélectionner que des défis correspondant aux paramètres de la salle.

## 7. Gestion des tours

Chaque tour possède un état :

- CHOOSING : le joueur doit choisir Action ou Vérité.
- CHALLENGE : le défi est affiché.
- COMPLETED : le joueur a terminé le défi.
- PASSED : le joueur a utilisé son joker.
- NEXT_TURN : le système prépare le joueur suivant.

Un tour ne peut être validé qu'une seule fois.

Le serveur doit vérifier que le joueur est bien celui désigné et que le tour est toujours actif avant d'accepter une action.

## 8. Gestion des refus

Chaque joueur dispose d'un joker lui permettant de passer un défi.

Le joker peut être utilisé une seule fois par partie.

Lorsqu'un joueur utilise son joker :

1. Le défi est marqué comme passé.
2. Le joker du joueur est consommé.
3. Le tour est clôturé.
4. Le système désigne le joueur suivant.

Le joueur ne doit pas être pénalisé automatiquement pour avoir refusé un défi.

## 9. Paramètres de la partie

Les paramètres configurables par l'hôte sont :

- Nombre minimum et maximum de joueurs.
- Nombre de tours.
- Durée maximale d'un tour.
- Niveau d'intensité autorisé.
- Catégories de défis disponibles.
- Nombre de jokers par joueur.

Les paramètres doivent être verrouillés lorsque la partie commence.

## 10. Sécurité et synchronisation

Le serveur constitue la source de vérité de la partie.

Les règles suivantes doivent être respectées :

- Le frontend ne décide jamais du joueur suivant.
- Le frontend ne réalise jamais le tirage des défis.
- Le frontend ne reçoit jamais la liste complète des défis.
- Les défis doivent être validés et modérés avant leur activation.
- Les événements WebSocket doivent être vérifiés côté serveur.
- Les doubles validations doivent être empêchées.
- Les joueurs déconnectés doivent être gérés sans bloquer la partie.

## 11. Critères de validation

Le mode est considéré comme fonctionnel lorsque :

- Un joueur peut créer une salle et inviter des participants.
- Chaque joueur joue à tour de rôle.
- Le joueur peut choisir Action ou Vérité.
- Le serveur sélectionne un défi prédéfini de manière aléatoire.
- Les défis utilisés ne sont pas répétés dans une même partie.
- Les joueurs ne peuvent pas connaître les défis à venir.
- Le joker fonctionne correctement.
- Les déconnexions et les délais d'attente ne bloquent pas la partie.
- L'état de la partie est synchronisé entre tous les participants.

## 12. Principe fondamental

**Les défis sont définis à l'avance, mais leur ordre de présentation doit rester imprévisible.**

Le contenu est maîtrisé et modéré par FastQuizz, tandis que le système de tirage garantit la variété et la surprise à chaque partie.