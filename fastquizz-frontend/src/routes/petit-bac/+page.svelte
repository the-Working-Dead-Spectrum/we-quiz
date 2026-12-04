<script lang="ts">
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import {
    petitBacStore,
    pbPin,
    pbIsConnected,
    pbFatal,
    pbError,
    pbIsHost,
  } from '$lib/stores';
  import { pageTitle } from '$lib/brand';
  import BrandLogo from '$lib/components/BrandLogo.svelte';
  import InstallButton from '$lib/components/InstallButton.svelte';

  const CATEGORIES: { id: string; label: string }[] = [
    { id: 'firstName', label: 'Prénom' },
    { id: 'country', label: 'Pays' },
    { id: 'city', label: 'Ville' },
    { id: 'animal', label: 'Animal' },
    { id: 'fruit', label: 'Fruits ou Légumes' },
    { id: 'job', label: 'Métier' },
    { id: 'object', label: 'Objet' },
    { id: 'brand', label: 'Marque' },
  ];

  let mode: 'create' | 'join' = 'create';
  let nickname = '';
  let roundCount = 26;
  let roundDurationSec = 90;
  let maxPlayers = 8;
  let selectedCategories: string[] = ['firstName', 'country', 'city', 'animal', 'dish', 'job'];
  let joinPin = '';
  let formError: string | null = null;
  let submitting = false;

  $: canCreate = nickname.trim().length > 0 && selectedCategories.length >= 6 && selectedCategories.length <= 8 && !submitting;
  $: canJoin = nickname.trim().length > 0 && /^[A-Z0-9]{6,8}$/.test(joinPin.trim().toUpperCase()) && !submitting;

  // Navigate once a game is created/joined
  $: if ($pbPin && $pbIsConnected) {
    goto(`/petit-bac/${$pbPin}`, { replaceState: true });
  }

  $: if ($pbFatal) {
    formError = $pbFatal.message;
    submitting = false;
  }

  onMount(() => {
    formError = null;
  });

  function toggleCategory(id: string) {
    if (selectedCategories.includes(id)) {
      selectedCategories = selectedCategories.filter(c => c !== id);
    } else if (selectedCategories.length < 8) {
      selectedCategories = [...selectedCategories, id];
    }
  }

  function handleCreate() {
    if (!canCreate) return;
    formError = null;
    submitting = true;
    petitBacStore.createGame(nickname.trim(), roundCount, roundDurationSec, maxPlayers, selectedCategories);
  }

  function handleJoin() {
    if (!canJoin) return;
    formError = null;
    submitting = true;
    petitBacStore.joinGame(joinPin.trim().toUpperCase(), nickname.trim());
  }

  function handleResume() {
    const ok = petitBacStore.resume();
    if (!ok) formError = 'Aucune session à reprendre';
  }
</script>

<svelte:head>
  <title>{pageTitle('Petit Bac')}</title>
</svelte:head>

<div class="min-h-dvh bg-gradient-to-b from-amber-50 via-white to-white">
  <nav class="fixed top-0 inset-x-0 z-50 bg-white/85 backdrop-blur-sm border-b border-gray-100 pt-safe">
    <div class="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8">
      <div class="flex items-center justify-between gap-2 h-16">
        <a href="/" class="flex items-center gap-2 min-w-0">
          <BrandLogo size="md" />
        </a>
        <div class="flex items-center gap-1 sm:gap-3">
          <a href="/" class="btn-ghost text-sm">Accueil</a>
        </div>
      </div>
    </div>
  </nav>

  <main class="px-4 sm:px-6 lg:px-8" style="padding-top: calc(6rem + env(safe-area-inset-top)); padding-bottom: calc(3rem + env(safe-area-inset-bottom));">
    <div class="max-w-2xl mx-auto">
      <div class="text-center mb-8 animate-fade-in">
        <h1 class="font-display font-bold text-[2rem] sm:text-3xl text-gray-950 tracking-tight mb-2">
          Petit Bac
        </h1>
        <p class="text-gray-600">Trouvez des mots pour chaque catégorie, tous commençant par la même lettre.</p>
      </div>

      {#if formError}
        <div class="mb-4 p-3 bg-red-50 border border-red-200 rounded-xl text-red-700 text-sm" role="alert">{formError}</div>
      {/if}

      <div class="flex gap-2 mb-6">
        <button class="flex-1 py-2.5 rounded-xl font-semibold text-sm {mode === 'create' ? 'bg-amber-500 text-white' : 'bg-gray-100 text-gray-700'}" on:click={() => mode = 'create'}>Créer une partie</button>
        <button class="flex-1 py-2.5 rounded-xl font-semibold text-sm {mode === 'join' ? 'bg-amber-500 text-white' : 'bg-gray-100 text-gray-700'}" on:click={() => mode = 'join'}>Rejoindre</button>
      </div>

      {#if mode === 'create'}
        <div class="card p-5 sm:p-6 space-y-4">
          <div>
            <label class="block text-sm font-medium text-gray-700 mb-1" for="nick">Pseudo</label>
            <input id="nick" type="text" bind:value={nickname} maxlength="20" class="w-full px-3 py-2 border border-gray-300 rounded-xl" placeholder="Votre pseudo" />
          </div>
          <div>
            <label class="block text-sm font-medium text-gray-700 mb-1" for="rounds">Nombre de manches ({roundCount})</label>
            <input id="rounds" type="range" min="1" max="26" bind:value={roundCount} class="w-full" />
          </div>
          <div>
            <label class="block text-sm font-medium text-gray-700 mb-1" for="dur">Durée ({roundDurationSec}s)</label>
            <input id="dur" type="range" min="60" max="90" bind:value={roundDurationSec} class="w-full" />
          </div>
          <div>
            <label class="block text-sm font-medium text-gray-700 mb-1" for="players">Joueurs max ({maxPlayers})</label>
            <input id="players" type="range" min="2" max="8" bind:value={maxPlayers} class="w-full" />
          </div>
          <div>
            <span class="block text-sm font-medium text-gray-700 mb-2">Catégories ({selectedCategories.length}/8, min 6)</span>
            <div class="grid grid-cols-2 gap-2">
              {#each CATEGORIES as c}
                <button type="button" on:click={() => toggleCategory(c.id)}
                  class="px-3 py-2 rounded-xl text-sm font-medium border {selectedCategories.includes(c.id) ? 'bg-amber-100 border-amber-400 text-amber-800' : 'bg-white border-gray-200 text-gray-700'}">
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
