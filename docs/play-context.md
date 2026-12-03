# FastQuiz — Contexte du MVP du jeu Petit Bac

> Document aligné le 2026-11-27 sur les décisions du propriétaire. Les choix d'architecture détaillés sont dans `docs/adr/0002-petit-bac-integration.md`.

## 1. Présentation du projet

FastQuiz est une plateforme de jeux de quiz permettant aux utilisateurs de participer à des activités ludiques et compétitives, individuellement ou en groupe.

Dans le cadre de son évolution, la plateforme souhaite intégrer un nouveau mode de jeu : **le Petit Bac**, également appelé Baccalauréat.

Le Petit Bac est un jeu de réflexion et de rapidité dans lequel les joueurs doivent trouver des mots correspondant à plusieurs catégories, tous commençant par une lettre imposée.

L'objectif est de proposer une version numérique, multijoueur et accessible depuis un navigateur web, aussi bien sur ordinateur que sur mobile.

Le jeu doit s'intégrer à l'écosystème existant de FastQuiz, sans constituer une application indépendante.

## 2. Objectif du MVP

Le MVP doit permettre à plusieurs joueurs de créer ou rejoindre une partie, de jouer simultanément à plusieurs manches du Petit Bac, de soumettre leurs réponses et de consulter les résultats de la partie.

La priorité est de développer une expérience de jeu :

- Simple à comprendre.
- Rapide à lancer.
- Adaptée aux écrans mobiles et desktop.
- Stable en conditions multijoueurs.
- Compatible avec les infrastructures techniques existantes.
- Suffisamment complète pour être testée auprès de vrais utilisateurs.

Le MVP doit démontrer que le Petit Bac peut devenir un mode de jeu viable au sein de FastQuiz.

## 3. Public cible

Le jeu s'adresse principalement :

- Aux amis souhaitant jouer ensemble à distance.
- Aux familles.
- Aux groupes d'étudiants.
- Aux communautés et groupes de discussion.
- Aux utilisateurs recherchant un jeu de culture générale rapide.

Une attention particulière sera portée à l'accessibilité du jeu dans le contexte africain francophone, notamment en Côte d'Ivoire.

Le jeu doit fonctionner sur des appareils mobiles courants et avec une connexion Internet raisonnable, sans nécessiter l'installation d'une application native.

## 4. Fonctionnalités incluses dans le MVP

### 4.1. Accueil du mode Petit Bac

L'utilisateur doit pouvoir accéder au mode Petit Bac depuis l'interface principale de FastQuiz.

L'écran d'accueil du mode doit proposer :

- La création d'une partie.
- La possibilité de rejoindre une partie existante à l'aide d'un code.

Le mode solo est hors périmètre du MVP.

### 4.2. Création et gestion d'une salle

Un utilisateur peut créer une salle de jeu.

Lors de la création, il peut définir les paramètres essentiels de la partie :

- Nombre de manches.
- Durée d'une manche.
- Nombre de joueurs autorisés.
- Catégories utilisées.

La salle possède un code unique permettant aux autres joueurs de la rejoindre.

Le créateur de la salle est considéré comme l'hôte de la partie.

L'hôte peut démarrer la partie lorsque les conditions minimales sont réunies.

### 4.3. Lobby multijoueur

Avant le début de la partie, les joueurs sont réunis dans un lobby.

Le lobby doit afficher :

- Le code de la salle.
- La liste des joueurs connectés.
- Le statut des joueurs.
- Les paramètres de la partie.
- Un bouton permettant à l'hôte de démarrer la partie.

Les changements de présence doivent être synchronisés en temps réel.

### 4.4. Déroulement d'une manche

Chaque manche commence par la sélection d'une lettre.

Les joueurs disposent ensuite d'un ensemble de catégories et d'un chronomètre.

Pour chaque catégorie, le joueur doit proposer un mot commençant par la lettre imposée.

Exemple avec la lettre A :

| Catégorie | Exemple de réponse |
|---|---|
| Prénom | Aïcha |
| Pays | Angola |
| Ville | Abidjan |
| Animal | Antilope |
| Plat | Attiéké |
| Métier | Architecte |

Les joueurs peuvent remplir les catégories dans l'ordre de leur choix.

Les réponses sont saisies dans une interface adaptée aux écrans mobiles.

### 4.5. Fin de manche

Une manche se termine **uniquement lorsque le chronomètre atteint zéro**. La fin de manche est décidée par le serveur ; aucun joueur ne peut l'écourter.

Le mécanisme « le joueur qui finit en premier peut annoncer STOP » est reporté après le MVP.

Une fois la manche terminée, les réponses ne peuvent plus être modifiées.

Le système passe alors à la phase de validation et de calcul des scores.

### 4.6. Validation des réponses

La validation est **effectuée entre joueurs**, sans intervention du serveur :

- À la fin de la manche, chaque joueur reçoit la copie **anonymisée** d'un autre joueur (jamais la sienne).
- Il marque chaque réponse comme valide ou incorrecte, dans un délai de 20 secondes.
- Passé ce délai sans correction, les réponses non corrigées sont réputées **valides**.
- En cas de contestation, les joueurs s'accordent ; l'hôte tranche verbalement. Aucun mécanisme d'arbitrage dédié n'est livré dans l'application au MVP.

Les réponses doivent être associées à leur catégorie et à la lettre de la manche.

Le système doit également prendre en compte les réponses identiques entre plusieurs joueurs.

La validation doit rester simple afin de ne pas ralentir excessivement le déroulement du jeu.

Un joueur qui ne se reconnecte pas dans les 60 secondes suivant la fin de la manche voit sa copie **invalidée** : il marque 0 point sur la manche. Si moins de deux joueurs sont éligibles à la validation, la manche est **nulle** et personne ne marque de point.

### 4.7. Calcul des scores

Le barème initial proposé est le suivant :

| Situation | Score |
|---|---:|
| Réponse correcte et unique | 10 points |
| Réponse correcte identique à celle d'un autre joueur (doublon) | 5 points |
| Réponse incorrecte | 0 point |
| Catégorie vide | 0 point |

Un doublon est une **bonne réponse** identique chez plusieurs joueurs. Deux réponses identiques mais incorrectes ne constituent pas un doublon : elles valent 0 point pour chacun.

Le système calcule automatiquement le score de chaque joueur à la fin de chaque manche.

Les scores sont cumulés sur l'ensemble de la partie.

### 4.8. Résultats et classement

À la fin de la partie, les joueurs accèdent à un écran de résultats.

Cet écran doit présenter :

- Le classement final.
- Le score total de chaque joueur.
- Les scores obtenus par manche.
- Les réponses proposées.
- Les réponses acceptées ou rejetées.
- Les manches éventuellement invalidées (joueur déconnecté).

Le joueur ayant obtenu le plus grand nombre de points est déclaré vainqueur.

En cas d'égalité, le système affiche les joueurs concernés comme ex æquo.

## 5. Règles de jeu initiales

Les paramètres suivants constituent une base de configuration pour le MVP :

- Nombre de joueurs : 2 à 8.
- Nombre de manches : Toutes les lettres de l'alphabet.
- Durée d'une manche : 60 à 90 secondes.
- Nombre de catégories : 6 ou 8.
- Lettre : tirée au hasard à chaque manche, sans répétition dans une même partie.
- Score : calculé à la fin de chaque manche.

Ces paramètres doivent être configurables dans la salle avant le démarrage de la partie.

Les règles doivent être affichées ou accessibles aux joueurs avant leur première partie.

## 6. Architecture technique et intégration

Le Petit Bac doit s'intégrer à l'architecture existante de FastQuiz.

### Backend

Technologies existantes :

- NestJS.
- Prisma.
- PostgreSQL.
- Redis Upstash.
- WebSocket natif `ws`.

Le backend sera responsable de :

- La création et la gestion des salles.
- La gestion des joueurs.
- La synchronisation des manches.
- La gestion du chronomètre.
- La réception des réponses.
- La validation des réponses.
- Le calcul des scores.
- La gestion des résultats.
- La reconnexion des joueurs.

Le serveur doit rester l'autorité principale sur l'état de la partie.

### Frontend

Technologies existantes :

- SvelteKit.
- Tailwind CSS.

L'interface doit être responsive et adaptée à une utilisation sur smartphone, tablette et ordinateur.

Les écrans doivent privilégier une navigation simple, des zones de saisie confortables et une bonne lisibilité.

### Gestion des données

Redis sera utilisé pour les données temporaires nécessaires au fonctionnement en temps réel, notamment les salles actives et l'état des manches.

PostgreSQL sera utilisé pour conserver les données durables, notamment les parties terminées, les résultats et les statistiques.

## 7. Contraintes techniques

Le développement doit respecter les principes suivants :

- Ne pas créer une architecture indépendante de FastQuiz.
- Réutiliser autant que possible les mécanismes existants de gestion des joueurs et des salles.
- Garantir la synchronisation des états entre les joueurs.
- Empêcher les modifications de réponses après la fin d'une manche.
- Éviter les doubles soumissions et les calculs de scores multiples.
- Gérer les déconnexions et reconnexions.
- Éviter qu'un joueur puisse manipuler le chronomètre ou les scores depuis son navigateur.
- Limiter les échanges réseau aux données réellement nécessaires.
- Purger automatiquement les données du mode (profils, parties, réponses) au bout de 90 jours.

Le fonctionnement du Petit Bac ne doit pas perturber les autres modes de jeu de FastQuiz.

## 8. Fonctionnalités exclues du MVP

Les fonctionnalités suivantes ne sont pas prioritaires pour la première version :

- Matchmaking public avancé.
- Classement mondial.
- Système de ligues et de saisons.
- Chat vocal.
- Chat textuel complet.
- Monétisation et achats intégrés.
- Intelligence artificielle pour corriger les réponses (piste envisagée pour après le MVP).
- Système de récompenses complexes.
- Tournois organisés.
- Application mobile native.

Ces fonctionnalités pourront être étudiées après validation du MVP.

## 9. Critères de réussite

Le MVP sera considéré comme fonctionnel lorsque :

- Un utilisateur peut créer une salle.
- Plusieurs joueurs peuvent rejoindre la même salle.
- Les joueurs voient les mêmes informations de partie.
- Une manche peut démarrer et se terminer correctement.
- Les réponses sont enregistrées et validées.
- Les scores sont calculés sans incohérence.
- Le classement final est correct.
- Un joueur peut se reconnecter après une interruption réseau.
- Le jeu fonctionne correctement sur mobile et navigateur desktop.
- Une partie complète peut être jouée sans blocage.

## 10. Vision après le MVP

Une fois le MVP validé, FastQuiz pourra faire évoluer le Petit Bac avec :

- Des catégories thématiques.
- Des catégories spécifiques à la Côte d'Ivoire et à l'Afrique.
- Des parties publiques.
- Des défis quotidiens.
- Des classements.
- Des statistiques personnelles.
- Des variantes de règles.
- Des événements communautaires.
- La règle du STOP (le joueur qui finit en premier peut écourter la manche).
- La correction des réponses assistée par intelligence artificielle.

La priorité reste cependant de livrer une première version stable, jouable et compréhensible avant d'ajouter des fonctionnalités avancées.
