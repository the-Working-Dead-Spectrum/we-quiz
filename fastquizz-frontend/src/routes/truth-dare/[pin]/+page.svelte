<script lang="ts">
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { page } from '$app/stores';
  import {
    truthDareStore,
    tdPin,
    tdStatus,
    tdPlayers,
    tdSettings,
    tdIsHost,
    tdIsConnected,
    tdFatal,
    tdError,
    tdTurnIndex,
    tdTurnCount,
    tdActivePlayerId,
    tdTurnPhase,
    tdTimeRemaining,
    tdChallenge,
    tdResults,
    tdPlayerId,
  } from '$lib/stores';
  import { pageTitle } from '$lib/brand';
  import BrandLogo from '$lib/components/BrandLogo.svelte';

  const CATEGORY_LABELS: Record<string, string> = {
    HUMOUR: 'Humour', AMITIE: 'Amitié', COUPLE: 'Couple',
    CREATIVITE: 'Créativité', CONNAISSANCE: 'Connaissance de soi', GROUPE: 'Groupe',
  };

  let pin = '';
  let copied = false;

  onMount(() => {
    pin = $page.params.pin ?? '';
    if (!truthDareStore.isActiveFor(pin)) {
      const ok = truthDareStore.resume();
      if (!ok) goto('/truth-dare', { replaceState: true });
    }
  });

  $: if ($tdFatal) {
    truthDareStore.disconnect();
    goto('/truth-dare', { replaceState: true });
  }

  $: isMyTurn = !!$tdPlayerId && $tdActivePlayerId === $tdPlayerId;
  $: me = $tdPlayers.find((p) => p.id === $tdPlayerId);
  $: activeName = $tdPlayers.find((p) => p.id === $tdActivePlayerId)?.nickname ?? '…';

  function copyPin() {
    if (!pin) return;
    navigator.clipboard?.writeText(pin).then(() => { copied = true; setTimeout(() => copied = false, 1500); });
  }
  function handleStart() { truthDareStore.startGame(); }
  function handleStop() { truthDareStore.stopGame(); }
  function handleLeave() { truthDareStore.leave(); goto('/truth-dare', { replaceState: true }); }
  function choose(type: 'ACTION' | 'VERITE') { truthDareStore.choose(type); }
  function complete() { truthDareStore.complete(); }
  function pass() { truthDareStore.pass(); }
</script>

<svelte:head>
  <title>{pageTitle('Action ou Vérité')}</title>
</svelte:head>

<div class="min-h-dvh bg-gray-50">
  <nav class="fixed top-0 inset-x-0 z-50 bg-white/90 backdrop-blur border-b border-gray-100 pt-safe">
    <div class="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8">
      <div class="flex items-center justify-between gap-2 h-16">
        <div class="flex items-center gap-3 min-w-0">
          <BrandLogo size="md" href="/truth-dare" />
          <span class="hidden md:block text-gray-300">/</span>
          <h1 class="hidden md:block font-display font-semibold text-lg text-gray-900 truncate">Action ou Vérité · {pin}</h1>
        </div>
        <div class="flex items-center gap-1.5 sm:gap-3 shrink-0">
          <button on:click={handleLeave} class="btn-ghost text-sm px-2.5 sm:px-4">Quitter</button>
        </div>
      </div>
    </div>
  </nav>

  <main class="px-3 sm:px-6 lg:px-8" style="padding-top: calc(5.5rem + env(safe-area-inset-top)); padding-bottom: calc(3rem + env(safe-area-inset-bottom));">
    <div class="max-w-4xl mx-auto">
      {#if !$tdIsConnected}
        <div class="card p-8 text-center text-gray-500">Connexion…</div>
      {:else if $tdStatus === 'LOBBY'}
        <div class="card mb-4">
          <div class="p-4 sm:p-6">
            <div class="flex items-center justify-between gap-3 mb-4">
              <div>
                <p class="text-xs text-gray-400 mb-1">Code de la partie</p>
                <p class="font-display font-bold text-3xl tracking-widest text-gray-900">{pin}</p>
              </div>
              <button on:click={copyPin} class="btn-secondary text-sm px-3 py-2">{copied ? 'Copié !' : 'Copier'}</button>
            </div>
            {#if $tdSettings}
              <div class="grid grid-cols-2 sm:grid-cols-3 gap-2 text-center text-xs">
                <div class="rounded-xl bg-gray-50 p-2"><p class="text-gray-400">Tours</p><p class="font-semibold">{$tdSettings.turnCount}</p></div>
                <div class="rounded-xl bg-gray-50 p-2"><p class="text-gray-400">Durée/tour</p><p class="font-semibold">{$tdSettings.turnDurationSec}s</p></div>
                <div class="rounded-xl bg-gray-50 p-2"><p class="text-gray-400">Intensité max</p><p class="font-semibold">{$tdSettings.maxIntensity}</p></div>
                <div class="rounded-xl bg-gray-50 p-2"><p class="text-gray-400">Jokers/joueur</p><p class="font-semibold">{$tdSettings.jokersPerPlayer}</p></div>
                <div class="rounded-xl bg-gray-50 p-2"><p class="text-gray-400">Joueurs</p><p class="font-semibold">{$tdSettings.minPlayers}–{$tdSettings.maxPlayers}</p></div>
              </div>
              <div class="mt-3">
                <p class="text-xs text-gray-400 mb-1">Catégories</p>
                <div class="flex flex-wrap gap-1.5">
                  {#each $tdSettings.categories as c}
                    <span class="px-2 py-1 text-xs rounded-full bg-rose-100 text-rose-800 font-medium">{CATEGORY_LABELS[c] ?? c}</span>
                  {/each}
                </div>
              </div>
            {/if}
          </div>
        </div>

        <div class="card mb-4">
          <div class="p-4 sm:p-6">
            <h2 class="font-semibold text-gray-900 mb-3">Joueurs ({$tdPlayers.length})</h2>
            <ul class="space-y-2">
              {#each $tdPlayers as p (p.id)}
                <li class="flex items-center justify-between px-3 py-2 rounded-xl {p.id === $tdPlayerId ? 'bg-rose-50 border border-rose-200' : 'bg-gray-50'}">
                  <span class="font-medium text-gray-800">{p.nickname} {p.id === $tdPlayerId ? '(vous)' : ''}</span>
                  <span class="text-xs {p.connected ? 'text-green-600' : 'text-gray-400'}">{p.connected ? '●' : '○'}</span>
                </li>
              {/each}
            </ul>
          </div>
        </div>

        {#if $tdIsHost}
          <button on:click={handleStart} class="btn-primary w-full py-3">Démarrer</button>
        {:else}
          <p class="text-center text-gray-500 text-sm">En attente du démarrage par l'hôte…</p>
        {/if}

      {:else if $tdStatus === 'PLAYING'}
        <div class="card mb-4">
          <div class="p-4 sm:p-6">
            <div class="flex items-center justify-between mb-4">
              <div>
                <p class="text-xs text-gray-400">Tour {$tdTurnIndex + 1} / {$tdTurnCount}</p>
                <p class="font-display font-bold text-2xl text-gray-900">{activeName}</p>
              </div>
              <div class="text-right">
                <p class="text-xs text-gray-400">Temps</p>
                <p class="font-display font-bold text-2xl tabular-nums">{Math.ceil($tdTimeRemaining / 1000)}s</p>
              </div>
            </div>

            {#if isMyTurn}
              {#if $tdTurnPhase === 'CHOOSING'}
                <p class="text-center text-gray-600 mb-4">À vous de choisir :</p>
                <div class="grid grid-cols-2 gap-3">
                  <button on:click={() => choose('VERITE')} class="btn-primary py-4 text-lg">Vérité</button>
                  <button on:click={() => choose('ACTION')} class="btn-secondary py-4 text-lg">Action</button>
                </div>
              {:else if $tdChallenge}
                <div class="rounded-2xl bg-rose-50 border border-rose-200 p-5 text-center mb-4">
                  <span class="inline-block px-2 py-0.5 text-xs rounded-full bg-rose-500 text-white font-semibold mb-2">{$tdChallenge.type === 'ACTION' ? 'Action' : 'Vérité'} · {CATEGORY_LABELS[$tdChallenge.category] ?? $tdChallenge.category}</span>
                  <p class="text-lg font-medium text-gray-900">{$tdChallenge.content}</p>
                </div>
                <div class="flex gap-2">
                  <button on:click={complete} class="btn-primary flex-1 py-3">C'est fait</button>
                  <button on:click={pass} disabled={!me || me.jokers <= 0} class="btn-secondary px-4 py-3 disabled:opacity-50">Passer ({me?.jokers ?? 0})</button>
                </div>
              {/if}
            {:else}
              <p class="text-center text-gray-500 text-sm">
                {$tdTurnPhase === 'CHOOSING' ? `${activeName} choisit…` : `${activeName} relève son défi…`}
              </p>
            {/if}
          </div>
        </div>
        {#if $tdIsHost}
          <button on:click={handleStop} class="btn-ghost w-full py-2 text-sm text-red-600">Arrêter la partie</button>
        {/if}

      {:else if $tdStatus === 'FINISHED'}
        <div class="card mb-4">
          <div class="p-4 sm:p-6">
            <h2 class="font-display font-bold text-xl mb-4">Partie terminée</h2>
            {#if $tdResults}
              <ul class="space-y-2">
                {#each $tdResults.players as p}
                  <li class="flex items-center justify-between px-3 py-2 rounded-xl bg-gray-50">
                    <span class="font-medium text-gray-800">{p.nickname}</span>
                    <span class="text-xs text-gray-500">{p.jokers} joker(s) restant(s)</span>
                  </li>
                {/each}
              </ul>
            {:else}
              <p class="text-center text-gray-500 text-sm">Chargement…</p>
            {/if}
          </div>
        </div>
      {/if}

      {#if $tdError}
        <p class="text-center text-sm text-red-600 mt-2" role="alert">{$tdError}</p>
      {/if}
    </div>
  </main>
</div>