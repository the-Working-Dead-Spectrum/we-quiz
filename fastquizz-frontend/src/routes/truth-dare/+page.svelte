<script lang="ts">
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import {
    truthDareStore,
    tdPin,
    tdIsConnected,
    tdFatal,
  } from '$lib/stores';
  import { pageTitle } from '$lib/brand';
  import BrandLogo from '$lib/components/BrandLogo.svelte';
  import InstallButton from '$lib/components/InstallButton.svelte';

  const CATEGORIES: { id: string; label: string }[] = [
    { id: 'HUMOUR', label: 'Humour' },
    { id: 'AMITIE', label: 'Amitié' },
    { id: 'COUPLE', label: 'Couple' },
    { id: 'CREATIVITE', label: 'Créativité' },
    { id: 'CONNAISSANCE', label: 'Connaissance de soi' },
    { id: 'GROUPE', label: 'Défis de groupe' },
  ];

  let mode: 'create' | 'join' = 'create';
  let nickname = '';
  let minPlayers = 2;
  let maxPlayers = 8;
  let turnCount = 10;
  let turnDurationSec = 60;
  let maxIntensity = 1;
  let jokersPerPlayer = 1;
  let selectedCategories: string[] = CATEGORIES.map((c) => c.id);
  let joinPin = '';
  let formError: string | null = null;
  let submitting = false;

  $: canCreate =
    nickname.trim().length > 0 &&
    minPlayers >= 2 && maxPlayers <= 8 && minPlayers <= maxPlayers &&
    selectedCategories.length >= 1 && !submitting;
  $: canJoin = nickname.trim().length > 0 && /^[A-Z0-9]{6,8}$/.test(joinPin.trim().toUpperCase()) && !submitting;

  $: if ($tdPin && $tdIsConnected) {
    goto(`/truth-dare/${$tdPin}`, { replaceState: true });
  }
  $: if ($tdFatal) {
    formError = $tdFatal.message;
    submitting = false;
  }

  onMount(() => { formError = null; });

  function toggleCategory(id: string) {
    selectedCategories = selectedCategories.includes(id)
      ? selectedCategories.filter((c) => c !== id)
      : [...selectedCategories, id];
  }

  function handleCreate() {
    if (!canCreate) return;
    formError = null;
    submitting = true;
    truthDareStore.createGame({
      nickname: nickname.trim(), minPlayers, maxPlayers, turnCount, turnDurationSec,
      maxIntensity, categories: selectedCategories, jokersPerPlayer,
    });
  }

  function handleJoin() {
    if (!canJoin) return;
    formError = null;
    submitting = true;
    truthDareStore.joinGame(joinPin.trim().toUpperCase(), nickname.trim());
  }

  function handleResume() {
    const ok = truthDareStore.resume();
    if (!ok) formError = 'Aucune session à reprendre';
  }
</script>

<svelte:head>
  <title>{pageTitle('Action ou Vérité')}</title>
</svelte:head>

<div class="min-h-dvh bg-gradient-to-b from-rose-50 via-white to-white">
  <nav class="fixed top-0 inset-x-0 z-50 bg-white/85 backdrop-blur-sm border-b border-gray-100 pt-safe">
    <div class="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8">
      <div class="flex items-center justify-between gap-2 h-16">
        <a href="/" class="flex items-center gap-2 min-w-0"><BrandLogo size="md" /></a>
        <div class="flex items-center gap-1 sm:gap-3"><a href="/" class="btn-ghost text-sm">Accueil</a></div>
      </div>
    </div>
  </nav>

  <main class="px-4 sm:px-6 lg:px-8" style="padding-top: calc(6rem + env(safe-area-inset-top)); padding-bottom: calc(3rem + env(safe-area-inset-bottom));">
    <div class="max-w-2xl mx-auto">
      <div class="text-center mb-8 animate-fade-in">
        <h1 class="font-display font-bold text-[2rem] sm:text-3xl text-gray-950 tracking-tight mb-2">Action ou Vérité</h1>
        <p class="text-gray-600">Choisissez un défi, accomplissez-le, et passez au joueur suivant.</p>
      </div>

      {#if formError}
        <div class="mb-4 p-3 bg-red-50 border border-red-200 rounded-xl text-red-700 text-sm" role="alert">{formError}</div>
      {/if}

      <div class="flex gap-2 mb-6">
        <button class="flex-1 py-2.5 rounded-xl font-semibold text-sm {mode === 'create' ? 'bg-rose-500 text-white' : 'bg-gray-100 text-gray-700'}" on:click={() => mode = 'create'}>Créer une partie</button>
        <button class="flex-1 py-2.5 rounded-xl font-semibold text-sm {mode === 'join' ? 'bg-rose-500 text-white' : 'bg-gray-100 text-gray-700'}" on:click={() => mode = 'join'}>Rejoindre</button>
      </div>

      {#if mode === 'create'}
        <div class="card p-5 sm:p-6 space-y-4">
          <div>
            <label class="block text-sm font-medium text-gray-700 mb-1" for="nick">Pseudo</label>
            <input id="nick" type="text" bind:value={nickname} maxlength="20" class="w-full px-3 py-2 border border-gray-300 rounded-xl" placeholder="Votre pseudo" />
          </div>
          <div class="grid grid-cols-2 gap-3">
            <div>
              <label class="block text-sm font-medium text-gray-700 mb-1" for="minp">Joueurs min ({minPlayers})</label>
              <input id="minp" type="range" min="2" max="8" bind:value={minPlayers} class="w-full" />
            </div>
            <div>
              <label class="block text-sm font-medium text-gray-700 mb-1" for="maxp">Joueurs max ({maxPlayers})</label>
              <input id="maxp" type="range" min="2" max="8" bind:value={maxPlayers} class="w-full" />
            </div>
            <div>
              <label class="block text-sm font-medium text-gray-700 mb-1" for="turns">Tours ({turnCount})</label>
              <input id="turns" type="range" min="1" max="50" bind:value={turnCount} class="w-full" />
            </div>
            <div>
              <label class="block text-sm font-medium text-gray-700 mb-1" for="dur">Durée/tour ({turnDurationSec}s)</label>
              <input id="dur" type="range" min="30" max="180" step="15" bind:value={turnDurationSec} class="w-full" />
            </div>
            <div>
              <label class="block text-sm font-medium text-gray-700 mb-1" for="int">Intensité max ({maxIntensity})</label>
              <input id="int" type="range" min="1" max="3" bind:value={maxIntensity} class="w-full" />
            </div>
            <div>
              <label class="block text-sm font-medium text-gray-700 mb-1" for="jok">Jokers/joueur ({jokersPerPlayer})</label>
              <input id="jok" type="range" min="0" max="3" bind:value={jokersPerPlayer} class="w-full" />
            </div>
          </div>
          <div>
            <span class="block text-sm font-medium text-gray-700 mb-2">Catégories ({selectedCategories.length}/6)</span>
            <div class="grid grid-cols-2 gap-2">
              {#each CATEGORIES as c}
                <button type="button" on:click={() => toggleCategory(c.id)}
                  class="px-3 py-2 rounded-xl text-sm font-medium border {selectedCategories.includes(c.id) ? 'bg-rose-100 border-rose-400 text-rose-800' : 'bg-white border-gray-200 text-gray-700'}">
                  {c.label}
                </button>
              {/each}
            </div>
          </div>
          <button on:click={handleCreate} disabled={!canCreate} class="btn-primary w-full py-3 disabled:opacity-50">Créer</button>
        </div>
      {:else}
        <div class="card p-5 sm:p-6 space-y-4">
          <div>
            <label class="block text-sm font-medium text-gray-700 mb-1" for="joinpin">Code de partie</label>
            <input id="joinpin" type="text" bind:value={joinPin} maxlength="8" class="w-full px-3 py-2 border border-gray-300 rounded-xl uppercase" placeholder="ABC123" />
          </div>
          <div>
            <label class="block text-sm font-medium text-gray-700 mb-1" for="joinnick">Pseudo</label>
            <input id="joinnick" type="text" bind:value={nickname} maxlength="20" class="w-full px-3 py-2 border border-gray-300 rounded-xl" placeholder="Votre pseudo" />
          </div>
          <button on:click={handleJoin} disabled={!canJoin} class="btn-primary w-full py-3 disabled:opacity-50">Rejoindre</button>
        </div>
      {/if}

      <div class="mt-6 text-center">
        <button on:click={handleResume} class="btn-ghost text-sm">Reprendre une session existante</button>
      </div>
      <div class="mt-6 flex justify-center">
        <InstallButton class="btn-ghost text-primary-700 hover:bg-primary-50 text-sm" />
      </div>
    </div>
  </main>
</div>