<script lang="ts">
  import { APP_NAME, PUBLISHER, PUBLISHER_TAGLINE, pageTitle } from '$lib/brand';
  import BrandLogo from '$lib/components/BrandLogo.svelte';
  import InstallButton from '$lib/components/InstallButton.svelte';
  import { goto } from '$app/navigation';

  const year = new Date().getFullYear();

  const features = [
    {
      icon: "M10 20l4-16m4 4l4 4-4 4M6 16l-4-4 4-4",
      title: "Création intuitive",
      description: "Éditeur visuel drag-and-drop, import de questions, modèles prêts à l'emploi."
    },
    {
      icon: "M13 10V3L4 14h7v7l9-11h-7z",
      title: "Temps réel",
      description: "WebSocket natif, latence < 50ms, jusqu'à 500 joueurs par salle."
    },
    {
      icon: "M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z",
      title: "Analytics détaillées",
      description: "Classements en direct, exports CSV, rapports par question et par joueur."
    },
  ];

  const steps = [
    {
      number: 1,
      title: "Créez votre quiz",
      description: "Ajoutez questions, images, minuteurs et scores. Choisissez parmi 4 types de réponses."
    },
    {
      number: 2,
      title: "Lancez la partie",
      description: "Partagez le code PIN à 6 chiffres. Les joueurs rejoignent depuis leur mobile."
    },
    {
      number: 3,
      title: "Analysez les résultats",
      description: "Podium final, statistiques détaillées, export des réponses pour le suivi."
    },
  ];

  const games = [
    {
      id: 'quiz',
      title: 'Quiz Classique',
      icon: "M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z",
      color: 'from-primary-500 to-primary-700',
      tagline: 'Le quiz interactif',
      description: 'Répondez à des questions et accumulez des points. Idéal pour la formation et le divertissement.',
      players: '2-500',
      duration: '5-60 min',
      rounds: '1-100',
      available: true,
    },
    {
      id: 'survival',
      title: 'Mode Survie',
      icon: "M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16",
      color: 'from-answer-red to-red-700',
      tagline: 'Dernier survivant',
      description: 'Perdez des vies à chaque mauvaise réponse. Le dernier joueur en vie gagne!',
      players: '2-100',
      duration: '10-60 min',
      rounds: '5-50',
      available: true,
      badge: 'Nouveau',
    },
  ];

  function handlePlay(game: any) {
    goto('/admin');
  }

  function handleJoin(game: any) {
    goto('/player/join');
  }
</script>

<svelte:head>
  <title>{pageTitle()}</title>
</svelte:head>

<div class="min-h-dvh bg-surface">
  <nav class="fixed top-0 inset-x-0 z-50 bg-surface-white border-b-2 border-ink pt-safe">
    <div class="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8">
      <div class="flex items-center justify-between gap-2 h-16">
        <BrandLogo size="md" />

        <div class="flex items-center gap-1 sm:gap-3">
          <a href="/public" class="btn-ghost text-sm hidden md:inline-flex">Quiz publics</a>
          <a href="/admin" class="btn-ghost text-sm hidden sm:inline-flex">Tableau de bord</a>
          <a href="/player/join" class="btn-primary text-sm px-3 sm:px-5">
            <span class="sm:hidden">Rejoindre</span>
            <span class="hidden sm:inline">Rejoindre une partie</span>
          </a>
        </div>
      </div>
    </div>
  </nav>

  <main class="px-4 sm:px-6 lg:px-8" style="padding-top: calc(6rem + env(safe-area-inset-top)); padding-bottom: calc(3rem + env(safe-area-inset-bottom));">
    <div class="max-w-5xl mx-auto">
      <div class="text-center mb-10 sm:mb-14 animate-fade-in">
        <div class="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-surface-white text-primary-700 text-xs sm:text-sm font-medium border-2 border-ink shadow-arcade-sm mb-5">
          <span class="relative flex h-2 w-2">
            <span class="animate-ping absolute inline-flex h-full w-full rounded-full bg-primary-400 opacity-75"></span>
            <span class="relative inline-flex rounded-full h-2 w-2 bg-primary-500"></span>
          </span>
          Choisissez votre jeu
        </div>
        <h1 class="font-display font-bold text-[2rem] leading-tight sm:text-4xl lg:text-5xl text-gray-950 tracking-tight mb-4 text-balance">
          À quoi voulez-vous <span class="text-primary-500">jouer</span> ?
        </h1>
        <p class="text-base sm:text-lg text-gray-600 max-w-2xl mx-auto">
          Sélectionnez un mode de jeu pour créer une partie ou rejoindre vos amis.
        </p>
      </div>

      <div class="grid grid-cols-1 md:grid-cols-2 gap-5 sm:gap-6">
        {#each games as game (game.id)}
          <article class="card-hover relative overflow-hidden flex flex-col {game.available ? '' : 'opacity-90'}" aria-labelledby={`game-${game.id}-title`}>
            <div class="h-1.5 bg-gradient-to-r {game.color}"></div>
            <div class="p-5 sm:p-6 flex flex-col flex-1">
              <div class="flex items-start justify-between gap-3 mb-4">
                <div class="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-gradient-to-br {game.color} text-white flex items-center justify-center border-2 border-ink shadow-arcade-sm shrink-0">
                  <svg class="w-7 h-7 sm:w-8 sm:h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d={game.icon} />
                  </svg>
                </div>
                {#if game.badge}
                  <span class="shrink-0 px-2.5 py-1 text-xs font-semibold rounded-full bg-amber-100 text-amber-700 border border-amber-200">
                    {game.badge}
                  </span>
                {/if}
              </div>

              <h2 id={`game-${game.id}-title`} class="font-display font-bold text-xl sm:text-2xl text-gray-900 mb-1">
                {game.title}
              </h2>
              <p class="text-sm font-medium text-primary-600 mb-3">{game.tagline}</p>
              <p class="text-gray-600 text-sm sm:text-base leading-relaxed mb-5 flex-1">
                {game.description}
              </p>

              <div class="grid grid-cols-3 gap-2 mb-5 text-center">
                <div class="rounded-xl bg-surface border-2 border-ink px-2 py-2.5">
                  <p class="text-xs text-gray-400 mb-0.5">Joueurs</p>
                  <p class="text-sm font-semibold text-gray-800 tabular-nums">{game.players}</p>
                </div>
                <div class="rounded-xl bg-surface border-2 border-ink px-2 py-2.5">
                  <p class="text-xs text-gray-400 mb-0.5">Durée</p>
                  <p class="text-sm font-semibold text-gray-800 tabular-nums">{game.duration}</p>
                </div>
                <div class="rounded-xl bg-surface border-2 border-ink px-2 py-2.5">
                  <p class="text-xs text-gray-400 mb-0.5">Manches</p>
                  <p class="text-sm font-semibold text-gray-800 tabular-nums">{game.rounds}</p>
                </div>
              </div>

              <div class="flex flex-col sm:flex-row gap-2.5">
                {#if game.id !== 'quiz'}
                  <button
                    type="button"
                    on:click={() => handlePlay(game)}
                    disabled={!game.available}
                    class="btn-primary flex-1 py-3 text-base disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                      <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z" />
                      <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                    {game.available ? 'Créer une partie' : 'Bientôt disponible'}
                  </button>
                {/if}
                <button
                  type="button"
                  on:click={() => handleJoin(game)}
                  disabled={!game.available}
                  class="btn-primary flex-1 py-3 text-base disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M18 9v3m0 0v3m0-3h3m-3 0h-3m-2-5a4 4 0 11-8 0 4 4 0 018 0zM3 20a6 6 0 0112 0v1H3v-1z" />
                  </svg>
                  Rejoindre
                </button>
              </div>
            </div>
          </article>
        {/each}
      </div>

      <p class="text-center text-gray-400 text-sm mt-10">
        D'autres modes de jeu arriveront prochainement. Restez connecté !
      </p>

      <div class="flex flex-col sm:flex-row items-center justify-center gap-4 animate-slide-up" style="animation-delay: 200ms;">
        <a href="/admin" class="btn-primary w-full sm:w-auto text-lg px-8 py-4">
          Créer mon premier quiz
          <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 7l5 5m0 0l-5 5m5-5H6" />
          </svg>
        </a>
        <a href="/player/join" class="btn-secondary w-full sm:w-auto text-lg px-8 py-4">
          Rejoindre une partie
        </a>
      </div>
      <div class="mt-4 flex justify-center animate-fade-in">
        <InstallButton class="btn-ghost text-primary-700 hover:bg-primary-50" />
      </div>
    </div>
  </main>
</div>
