<script lang="ts">
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { page } from '$app/stores';
  import {
    petitBacStore,
    pbPin,
    pbStatus,
    pbPlayers,
    pbSettings,
    pbIsHost,
    pbIsConnected,
    pbFatal,
    pbError,
    pbLetter,
    pbCategories,
    pbTimeRemaining,
    pbAnswers,
    pbSubmitted,
    pbRoundResult,
    pbValidationCopy,
    pbResults,
    pbRoundIndex,
    pbPlayerId,
  } from '$lib/stores';
  import { pageTitle } from '$lib/brand';
  import BrandLogo from '$lib/components/BrandLogo.svelte';

  const CATEGORY_LABELS: Record<string, string> = {
    firstName: 'Prénom', country: 'Pays', city: 'Ville', animal: 'Animal',
    dish: 'Plat', job: 'Métier', object: 'Objet', brand: 'Marque',
  };

  let pin = '';
  let copied = false;
  let localAnswers: Record<string, string> = {};
  let correctionMap: Record<string, boolean> = {};
  let validationFocusIdx = 0;
  let inputRefs: HTMLInputElement[] = [];

  function focusNextEmpty(currentIdx: number) {
    // focus the next empty input after current
    const cats = $pbCategories;
    for (let j = currentIdx + 1; j < cats.length; j++) {
      if (!localAnswers[cats[j]]) {
        const el = document.getElementById(`cat-${cats[j]}`) as HTMLInputElement | null;
        el?.focus();
        return;
      }
    }
  }

  function handleStop() {
    // Client-side feedback only; server ends round at timer expiry.
    // Submit whatever is filled so far.
    submitAnswers();
  }

  onMount(() => {
    pin = $page.params.pin;
    // Resume session if needed
    if (!petitBacStore.isActiveFor(pin)) {
      const ok = petitBacStore.resume();
      if (!ok) {
        // try join? no — redirect to entry
        goto('/petit-bac', { replaceState: true });
      }
    }
  });

  $: if ($pbFatal) {
    petitBacStore.disconnect();
    goto('/petit-bac', { replaceState: true });
  }

  // Sync local answers when round starts
  $: if ($pbStatus === 'ROUND_ACTIVE' && Object.keys(localAnswers).length === 0) {
    localAnswers = {};
  }

  function copyPin() {
    if (!pin) return;
    navigator.clipboard?.writeText(pin).then(() => { copied = true; setTimeout(() => copied = false, 1500); });
  }

  function handleStart() {
    notEnoughPlayers = false;
    petitBacStore.startGame();
  }

  // Listen for NOT_ENOUGH_PLAYERS via error store
  $: if ($pbError && $pbError.includes('At least')) {
    notEnoughPlayers = true;
  }

  function submitAnswers() {
    petitBacStore.submitAnswers($pbRoundIndex, localAnswers);
  }

  function submitCorrection() {
    const copy = $pbValidationCopy;
    if (!copy) return;
    const corrections = (copy.copy || []).map((item: any) => ({ categoryId: item.categoryId, isCorrect: correctionMap[item.categoryId] ?? true }));
    petitBacStore.submitCorrection(copy.roundIndex ?? 0, corrections);
  }

  function handleLeave() {
    petitBacStore.leave();
    goto('/petit-bac', { replaceState: true });
  }

  function handleNextRound() {
    petitBacStore.nextRound();
  }
</script>

<svelte:head>
  <title>{pageTitle('Petit Bac')}</title>
</svelte:head>

<div class="min-h-dvh bg-gray-50">
  <nav class="fixed top-0 inset-x-0 z-50 bg-white/90 backdrop-blur border-b border-gray-100 pt-safe">
    <div class="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8">
      <div class="flex items-center justify-between gap-2 h-16">
        <div class="flex items-center gap-3 min-w-0">
          <BrandLogo size="md" href="/petit-bac" />
          <span class="hidden md:block text-gray-300">/</span>
          <h1 class="hidden md:block font-display font-semibold text-lg text-gray-900 truncate">Petit Bac · {pin}</h1>
        </div>
        <div class="flex items-center gap-1.5 sm:gap-3 shrink-0">
          <button on:click={handleLeave} class="btn-ghost text-sm px-2.5 sm:px-4">Quitter</button>
        </div>
      </div>
    </div>
  </nav>

  <main class="px-3 sm:px-6 lg:px-8" style="padding-top: calc(5.5rem + env(safe-area-inset-top)); padding-bottom: calc(3rem + env(safe-area-inset-bottom));">
    <div class="max-w-4xl mx-auto">
      {#if !$pbIsConnected}
        <div class="card p-8 text-center text-gray-500">Connexion…</div>
      {:else if $pbStatus === 'LOBBY'}
        <!-- Lobby -->
        <div class="card mb-4">
          <div class="p-4 sm:p-6">
            <div class="flex items-center justify-between gap-3 mb-4">
              <div>
                <p class="text-xs text-gray-400 mb-1">Code de partie</p>
                <p class="font-display font-bold text-3xl tracking-widest text-gray-900">{pin}</p>
              </div>
              <button on:click={copyPin} class="btn-secondary text-sm px-3 py-2">{copied ? 'Copié !' : 'Copier'}</button>
            </div>
            {#if $pbSettings}
              <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center text-xs">
                <div class="rounded-xl bg-gray-50 p-2"><p class="text-gray-400">Manches</p><p class="font-semibold">{ $pbSettings.roundCount}</p></div>
                <div class="rounded-xl bg-gray-50 p-2"><p class="text-gray-400">Durée</p><p class="font-semibold">{ $pbSettings.roundDurationSec}s</p></div>
                <div class="rounded-xl bg-gray-50 p-2"><p class="text-gray-400">Joueurs max</p><p class="font-semibold">{ $pbSettings.maxPlayers}</p></div>
                <div class="rounded-xl bg-gray-50 p-2"><p class="text-gray-400">Catégories</p><p class="font-semibold">{ $pbSettings.categories.length}</p></div>
              </div>
              <div class="mt-3">
                <p class="text-xs text-gray-400 mb-1">Catégories</p>
                <div class="flex flex-wrap gap-1.5">
                  {#each $pbSettings.categories as c}
                    <span class="px-2 py-1 text-xs rounded-full bg-amber-100 text-amber-800 font-medium">{CATEGORY_LABELS[c] ?? c}</span>
                  {/each}
                </div>
              </div>
              <p class="text-xs text-gray-400 mt-3">Durée estimée : ~{Math.round($pbSettings.roundCount * $pbSettings.roundDurationSec / 60)} min</p>
            {/if}
          </div>
        </div>

        <div class="card mb-4">
          <div class="p-4 sm:p-6">
            <h2 class="font-semibold text-gray-900 mb-3">Joueurs ({ $pbPlayers.length})</h2>
            <ul class="space-y-2">
              {#each $pbPlayers as p (p.id)}
                <li class="flex items-center justify-between px-3 py-2 rounded-xl {p.id === $pbPlayerId ? 'bg-amber-50 border border-amber-200' : 'bg-gray-50'}">
                  <span class="font-medium text-gray-800">{p.nickname} {p.id === $pbPlayerId ? '(vous)' : ''}</span>
                  <span class="text-xs {p.connected ? 'text-green-600' : 'text-gray-400'}">{p.connected ? '●' : '○'}</span>
                </li>
              {/each}
            </ul>
          </div>
        </div>

        {#if $pbIsHost}
          <div class="space-y-2">
            <button on:click={handleStart} class="btn-primary w-full py-3">Démarrer</button>
          </div>
        {:else}
          <p class="text-center text-gray-500 text-sm">En attente du démarrage par l'hôte…</p>
        {/if}

      {:else if $pbStatus === 'ROUND_ACTIVE'}
        <!-- Round -->
        <div class="card mb-4">
          <div class="p-4 sm:p-6">
            <div class="flex items-center justify-between mb-4">
              <div class="text-center flex-1">
                <p class="text-xs text-gray-400 mb-1">Lettre</p>
                <p class="font-display font-bold text-6xl sm:text-7xl text-amber-600 leading-none">{ $pbLetter}</p>
              </div>
              <div class="text-right">
                <p class="text-xs text-gray-400">Temps restant</p>
                <p class="font-display font-bold text-2xl tabular-nums">{Math.ceil($pbTimeRemaining / 1000)}s</p>
              </div>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {#each $pbCategories as cat, i}
                <div>
                  <label class="block text-sm font-medium text-gray-700 mb-1" for={`cat-${cat}`}>{CATEGORY_LABELS[cat] ?? cat}</label>
                  <input id={`cat-${cat}`} type="text" bind:value={localAnswers[cat]} disabled={$pbSubmitted}
                    on:input={() => focusNextEmpty(i)}
                    class="w-full px-3 py-2 border border-gray-300 rounded-xl" placeholder="Mot en « { $pbLetter} »" />
                </div>
              {/each}
            </div>
            {#if !$pbSubmitted}
              <div class="flex gap-2 mt-4">
                <button on:click={submitAnswers} class="btn-primary flex-1 py-3">Valider mes réponses</button>
                <button on:click={handleStop} class="btn-secondary px-4 py-3" title="STOP (fin de manche côté serveur à la fin du temps)">STOP</button>
              </div>
            {:else}
              <p class="text-center text-gray-500 text-sm mt-4">Réponses envoyées. En attente de la fin de la manche…</p>
            {/if}
          </div>
        </div>

      {:else if $pbStatus === 'ROUND_RESULT'}
        <!-- Round result -->
        <div class="card mb-4">
          <div class="p-4 sm:p-6">
            <h2 class="font-display font-bold text-xl mb-4">Résultats de la manche</h2>
            {#if $pbRoundResult}
              <p class="text-sm text-gray-500 mb-3">Lettre : <span class="font-bold">{ $pbRoundResult.letter}</span></p>
              <details open class="mb-4">
                <summary class="cursor-pointer font-semibold text-gray-900 mb-2">Détail par joueur</summary>
                <div class="space-y-3">
                  {#each $pbRoundResult.lines as line}
                    <div class="rounded-xl border border-gray-200 p-3">
                      <div class="flex items-center justify-between mb-2">
                        <span class="font-semibold {line.playerId === $pbPlayerId ? 'text-amber-700' : 'text-gray-800'}">{line.nickname}</span>
                        <span class="font-bold text-amber-600">+{line.points} pts (total {line.total})</span>
                      </div>
                      {#if line.invalidated}
                        <p class="text-xs text-red-600 mb-2">Copie invalidée (déconnexion)</p>
                      {/if}
                      <ul class="text-sm space-y-1">
                        {#each line.answers as a}
                          <li class="flex items-center justify-between">
                            <span class="text-gray-600">{CATEGORY_LABELS[a.categoryId] ?? a.categoryId}</span>
                            <span class="font-medium {a.isCorrect === true && a.points === 5 ? 'text-amber-600' : ''}">
                              {a.text || '—'} {a.isCorrect === true ? '✓' : a.isCorrect === false ? '✗' : ''}
                              ({a.points}pts{a.isCorrect === true && a.points === 5 ? ' · doublon = 5 pts' : ''})
                            </span>
                          </li>
                        {/each}
                      </ul>
                    </div>
                  {/each}
                </div>
              </details>
              <div class="mt-4">
                <h3 class="font-semibold text-gray-900 mb-2">Classement</h3>
                <ol class="space-y-1">
                  {#each $pbRoundResult.leaderboard as e}
                    <li class="flex items-center justify-between text-sm">
                      <span>{e.rank}. {e.playerId === $pbPlayerId ? 'Vous' : e.playerId}</span>
                      <span class="font-bold">{e.score} pts</span>
                    </li>
                  {/each}
                </ol>
              </div>
            {/if}
            {#if $pbIsHost}
              <button on:click={handleNextRound} class="btn-primary w-full py-3 mt-4">Manche suivante</button>
            {:else}
              <p class="text-center text-gray-500 text-sm mt-4">En attente de l'hôte…</p>
            {/if}
          </div>
        </div>

      {:else if $pbStatus === 'VALIDATION'}
        <!-- Validation -->
        <div class="card mb-4">
          <div class="p-4 sm:p-6">
            <div class="flex items-center justify-between mb-2">
              <h2 class="font-display font-bold text-xl">Validation</h2>
              <div class="text-right">
                <p class="text-xs text-gray-400">Lettre</p>
                <p class="font-display font-bold text-2xl text-amber-600">{ $pbLetter}</p>
              </div>
            </div>
            <p class="text-sm text-gray-500 mb-4">Copie anonyme à vérifier. ← incorrect · → correct.</p>
            {#if $pbValidationCopy}
              <div class="space-y-3">
                {#each $pbValidationCopy.copy as item}
                  <div class="flex items-center justify-between gap-3 p-3 rounded-xl bg-gray-50">
                    <div class="min-w-0">
                      <p class="text-xs text-gray-400">{CATEGORY_LABELS[item.categoryId] ?? item.categoryId}</p>
                      <p class="font-medium text-gray-800 truncate">{item.answer || '—'}</p>
                    </div>
                    <div class="flex gap-2 shrink-0">
                      <button on:click={() => correctionMap[item.categoryId] = false}
                        class="px-3 py-1.5 rounded-lg text-sm font-semibold {correctionMap[item.categoryId] === false ? 'bg-red-500 text-white' : 'bg-gray-200 text-gray-700'}" aria-label="Incorrect">✗</button>
                      <button on:click={() => correctionMap[item.categoryId] = true}
                        class="px-3 py-1.5 rounded-lg text-sm font-semibold {correctionMap[item.categoryId] === true ? 'bg-green-500 text-white' : 'bg-gray-200 text-gray-700'}" aria-label="Correct">✓</button>
                    </div>
                  </div>
                {/each}
              </div>
              <button on:click={submitCorrection} class="btn-primary w-full py-3 mt-4">Envoyer la validation</button>
            {:else}
              <p class="text-center text-gray-500 text-sm">En attente d'une copie à valider…</p>
            {/if}
          </div>
        </div>

      {:else if $pbStatus === 'FINISHED'}
        <!-- Finished / results -->
        <div class="card mb-4">
          <div class="p-4 sm:p-6">
            <h2 class="font-display font-bold text-xl mb-4">Résultats finaux</h2>
            {#if $pbResults}
              <div class="mb-4">
                <h3 class="font-semibold text-gray-900 mb-2">Podium</h3>
                <ol class="space-y-1">
                  {#each $pbResults.podium as e, i}
                    <li class="flex items-center justify-between text-sm font-medium">
                      <span>{i + 1}. {e.nickname ?? e.playerId}</span>
                      <span class="font-bold text-amber-600">{e.score} pts</span>
                    </li>
                  {/each}
                </ol>
              </div>
              <div>
                <h3 class="font-semibold text-gray-900 mb-2">Classement</h3>
                <ol class="space-y-1">
                  {#each $pbResults.leaderboard as e}
                    <li class="flex items-center justify-between text-sm">
                      <span>{e.rank}. {e.nickname ?? e.playerId}</span>
                      <span class="font-bold">{e.score} pts</span>
                    </li>
                  {/each}
                </ol>
              </div>
            {:else}
              <p class="text-center text-gray-500 text-sm">Chargement des résultats…</p>
            {/if}
          </div>
        </div>
      {/if}
    </div>
  </main>
</div>
