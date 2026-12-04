<script lang="ts">
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { parcoursStore, pcPin, pcIsConnected, pcFatal } from '$lib/stores';
  import { pageTitle } from '$lib/brand';
  import BrandLogo from '$lib/components/BrandLogo.svelte';
  import InstallButton from '$lib/components/InstallButton.svelte';

  let mode: 'create' | 'join' = 'create';
  let nickname = '';
  let maxPlayers = 4;
  let turnDurationSec = 45;
  let joinPin = '';
  let formError: string | null = null;
  let submitting = false;

  const AVATARS: Array<{ id: string; emoji: string; label: string }> = [
    { id: 'fox', emoji: '🦊', label: 'Renard' },
    { id: 'panda', emoji: '🐼', label: 'Panda' },
    { id: 'frog', emoji: '🐸', label: 'Grenouille' },
    { id: 'lion', emoji: '🦁', label: 'Lion' },
    { id: 'cat', emoji: '🐱', label: 'Chat' },
    { id: 'dog', emoji: '🐶', label: 'Chien' },
    { id: 'owl', emoji: '🦉', label: 'Hibou' },
    { id: 'penguin', emoji: '🐧', label: 'Pingouin' },
  ];
  let avatar = 'fox';

  $: canCreate = nickname.trim().length > 0 && maxPlayers >= 2 && maxPlayers <= 4 && !submitting;
  $: canJoin = nickname.trim().length > 0 && /^[A-Z0-9]{6,8}$/.test(joinPin.trim().toUpperCase()) && !submitting;

  $: if ($pcPin && $pcIsConnected) goto(`/parcours/${$pcPin}`, { replaceState: true });
  $: if ($pcFatal) { formError = $pcFatal.message; submitting = false; }

  onMount(() => { formError = null; });

  function handleCreate() {
    if (!canCreate) return;
    formError = null; submitting = true;
    parcoursStore.createGame({ nickname: nickname.trim(), maxPlayers, turnDurationSec, avatar });
  }
  function handleJoin() {
    if (!canJoin) return;
    formError = null; submitting = true;
    parcoursStore.joinGame(joinPin.trim().toUpperCase(), nickname.trim(), avatar);
  }
  function handleResume() {
    if (!parcoursStore.resume()) formError = 'Aucune session à reprendre';
  }
</script>

<svelte:head>
  <title>{pageTitle('Parcours des défis')}</title>
</svelte:head>

<div class="min-h-dvh bg-gradient-to-b from-sky-50 via-white to-white">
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
        <h1 class="font-display font-bold text-[2rem] sm:text-3xl text-gray-950 tracking-tight mb-2">Parcours des défis</h1>
        <p class="text-gray-600">Avancez sur le plateau, relevez les défis et atteignez la case 40 en premier.</p>
      </div>

      {#if formError}
        <div class="mb-4 p-3 bg-red-50 border border-red-200 rounded-xl text-red-700 text-sm" role="alert">{formError}</div>
      {/if}

      <div class="flex gap-2 mb-6">
        <button class="flex-1 py-2.5 rounded-xl font-semibold text-sm {mode === 'create' ? 'bg-sky-500 text-white' : 'bg-gray-100 text-gray-700'}" on:click={() => mode = 'create'}>Créer une partie</button>
        <button class="flex-1 py-2.5 rounded-xl font-semibold text-sm {mode === 'join' ? 'bg-sky-500 text-white' : 'bg-gray-100 text-gray-700'}" on:click={() => mode = 'join'}>Rejoindre</button>
      </div>

      {#if mode === 'create'}
        <div class="card p-5 sm:p-6 space-y-4">
          <div>
            <label class="block text-sm font-medium text-gray-700 mb-1" for="nick">Pseudo</label>
            <input id="nick" type="text" bind:value={nickname} maxlength="20" class="w-full px-3 py-2 border border-gray-300 rounded-xl" placeholder="Votre pseudo" />
          </div>
          <div>
            <p class="block text-sm font-medium text-gray-700 mb-1">Choisissez votre figurine</p>
            <div class="grid grid-cols-4 sm:grid-cols-8 gap-2">
              {#each AVATARS as a}
                <button type="button" on:click={() => avatar = a.id} title={a.label} aria-label={a.label} aria-pressed={avatar === a.id}
                  class="flex flex-col items-center justify-center py-2 rounded-xl border text-2xl transition {avatar === a.id ? 'border-sky-500 bg-sky-50 ring-2 ring-sky-300' : 'border-gray-200 bg-white hover:bg-gray-50'}">
                  <span>{a.emoji}</span>
                </button>
              {/each}
            </div>
          </div>
          <div class="grid grid-cols-2 gap-3">
            <div>
              <label class="block text-sm font-medium text-gray-700 mb-1" for="maxp">Joueurs max ({maxPlayers})</label>
              <input id="maxp" type="range" min="2" max="4" bind:value={maxPlayers} class="w-full" />
            </div>
            <div>
              <label class="block text-sm font-medium text-gray-700 mb-1" for="dur">Durée/tour ({turnDurationSec}s)</label>
              <input id="dur" type="range" min="30" max="180" step="15" bind:value={turnDurationSec} class="w-full" />
            </div>
          </div>
          <button on:click={handleCreate} disabled={!canCreate} class="btn-primary w-full py-3 disabled:opacity-50">Créer</button>
        </div>
      {:else}
        <div class="card p-5 sm:p-6 space-y-4">
          <div>
            <label class="block text-sm font-medium text-gray-700 mb-1" for="joinpin">Code de la partie</label>
            <input id="joinpin" type="text" bind:value={joinPin} maxlength="8" class="w-full px-3 py-2 border border-gray-300 rounded-xl uppercase" placeholder="ABC123" />
          </div>
          <div>
            <label class="block text-sm font-medium text-gray-700 mb-1" for="joinnick">Pseudo</label>
            <input id="joinnick" type="text" bind:value={nickname} maxlength="20" class="w-full px-3 py-2 border border-gray-300 rounded-xl" placeholder="Votre pseudo" />
          </div>
          <div>
            <p class="block text-sm font-medium text-gray-700 mb-1">Choisissez votre figurine</p>
            <div class="grid grid-cols-4 sm:grid-cols-8 gap-2">
              {#each AVATARS as a}
                <button type="button" on:click={() => avatar = a.id} title={a.label} aria-label={a.label} aria-pressed={avatar === a.id}
                  class="flex flex-col items-center justify-center py-2 rounded-xl border text-2xl transition {avatar === a.id ? 'border-sky-500 bg-sky-50 ring-2 ring-sky-300' : 'border-gray-200 bg-white hover:bg-gray-50'}">
                  <span>{a.emoji}</span>
                </button>
              {/each}
            </div>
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