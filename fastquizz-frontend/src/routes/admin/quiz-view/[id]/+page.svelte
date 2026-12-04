<script lang="ts">
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { api } from '$lib/utils/api';
  import { authStore } from '$lib/stores';
  import { pageTitle } from '$lib/brand';
  import BrandLogo from '$lib/components/BrandLogo.svelte';
  import { getColorConfig, getShapeSvg } from '$lib/types';

  let quiz: any = null;
  let isLoading = true;
  let error: string | null = null;

  onMount(async () => {
    const params = new URLSearchParams(window.location.search);
    // id comes from route param; read from page store instead
  });

  // SvelteKit route param
  import { page } from '$app/stores';
  $: quizId = $page.params.id;

  async function loadQuiz() {
    if (!quizId) return;
    isLoading = true;
    error = null;
    try {
      quiz = await api.quizzes.get(quizId);
    } catch (err: any) {
      error = err.message || 'Quiz introuvable';
    } finally {
      isLoading = false;
    }
  }

  $: if (quizId) loadQuiz();

  function handleBack() {
    goto('/admin');
  }

  function handleLogout() {
    authStore.logout();
    goto('/');
  }
</script>

<svelte:head>
  <title>{pageTitle('Voir le quiz')}</title>
</svelte:head>

<div class="min-h-dvh bg-gray-50">
  <nav class="fixed top-0 inset-x-0 z-50 bg-white/90 backdrop-blur border-b border-gray-100 pt-safe">
    <div class="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8">
      <div class="flex items-center justify-between gap-2 h-16">
        <div class="flex items-center gap-3 min-w-0">
          <BrandLogo size="md" href="/admin" />
          <span class="hidden md:block text-gray-300">/</span>
          <h1 class="hidden md:block font-display font-semibold text-lg text-gray-900 truncate">Aperçu du quiz</h1>
        </div>
        <div class="flex items-center gap-1.5 sm:gap-3 shrink-0">
          <button on:click={handleBack} class="btn-ghost text-sm px-2.5 sm:px-4">Retour</button>
          <button on:click={handleLogout} class="hidden sm:inline-flex btn-ghost text-sm">Déconnexion</button>
        </div>
      </div>
    </div>
  </nav>

  <main class="px-3 sm:px-6 lg:px-8" style="padding-top: calc(5.5rem + env(safe-area-inset-top)); padding-bottom: calc(3rem + env(safe-area-inset-bottom));">
    <div class="max-w-4xl mx-auto">
      {#if error}
        <div class="mb-6 p-4 bg-red-50 border border-red-200 rounded-xl text-red-700" role="alert">{error}</div>
      {/if}

      {#if isLoading}
        <div class="card p-8 text-center text-gray-500">Chargement…</div>
      {:else if quiz}
        <div class="card mb-4 sm:mb-6">
          <div class="p-4 sm:p-6">
            <h2 class="font-display font-bold text-2xl text-gray-900 mb-2">{quiz.title}</h2>
            {#if quiz.description}
              <p class="text-gray-600 mb-2">{quiz.description}</p>
            {/if}
            {#if quiz.author?.name}
              <p class="text-xs text-gray-400">Par <span class="font-medium text-gray-600">{quiz.author.name}</span></p>
            {/if}
          </div>
        </div>

        <div class="space-y-4">
          {#each quiz.questions as question, qi (question.id)}
            <div class="card">
              <div class="p-4 sm:p-6">
                <div class="flex items-start gap-3 mb-4">
                  <span class="shrink-0 w-8 h-8 rounded-full bg-primary-100 text-primary-700 font-bold flex items-center justify-center text-sm">
                    {qi + 1}
                  </span>
                  <h3 class="font-semibold text-gray-900 text-base sm:text-lg leading-snug">{question.text}</h3>
                </div>
                {#if question.imageUrl}
                  <img src={question.imageUrl} alt="" class="rounded-xl max-h-48 mx-auto mb-4 object-contain" />
                {/if}
                <p class="text-xs text-gray-400 mb-3">
                  Temps : {question.timeLimit}s · Multiplicateur : {question.pointsMultiplier}x
                </p>
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {#each question.options as option (option.id)}
                    <div class="p-3 rounded-xl border-l-4 {getColorConfig(option.colorIndex).border} bg-gray-50 flex items-center gap-3">
                      <div class="w-9 h-9 shrink-0 rounded-lg {getColorConfig(option.colorIndex).bg} {getColorConfig(option.colorIndex).text} flex items-center justify-center">
                        {@html getShapeSvg(option.colorIndex)}
                      </div>
                      <span class="flex-1 min-w-0 font-medium text-gray-800">{option.text}</span>
                    </div>
                  {/each}
                </div>
              </div>
            </div>
          {/each}
        </div>
      {/if}
    </div>
  </main>
</div>
