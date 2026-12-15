<script lang="ts">
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { page } from '$app/stores';
  import {
    parcoursStore,
    pcPin,
    pcStatus,
    pcPlayers,
    pcBoard,
    pcSettings,
    pcIsHost,
    pcIsConnected,
    pcFatal,
    pcError,
    pcCurrentPlayerId,
    pcPlayerId,
    pcTurnIndex,
    pcTimeRemaining,
    pcTurnPhase,
    pcLastDice,
    pcWinnerId,
    pcCurrentQuestion,
    pcMeInPrison,
  } from '$lib/stores';
  import { pageTitle } from '$lib/brand';
  import BrandLogo from '$lib/components/BrandLogo.svelte';
  import Dice3D from '$lib/components/Dice3D.svelte';

  const CELL_STYLE: Record<string, { fill: string; label: string; icon: string }> = {
    DEPART: { fill: '#1e3a8a', label: 'Départ', icon: '⚑' },
    QUIZ: { fill: '#2563eb', label: 'Quiz', icon: '🧠' },
    BONUS: { fill: '#16a34a', label: 'Bonus', icon: '🎁' },
    PIEGE: { fill: '#dc2626', label: 'Piège', icon: '⚠' },
    DUEL: { fill: '#7c3aed', label: 'Duel', icon: '⚔' },
    DEFI: { fill: '#ea580c', label: 'Défi', icon: '🔥' },
    MYSTERE: { fill: '#0d9488', label: 'Mystère', icon: '🎲' },
    REPOS: { fill: '#6b7280', label: 'Repos', icon: '☕' },
    BUG: { fill: '#111827', label: 'Bug', icon: '👾' },
    ARRIVEE: { fill: '#d97706', label: 'Arrivée', icon: '🏆' },
  };
  const LEGEND = ['QUIZ', 'BONUS', 'PIEGE', 'DUEL', 'DEFI', 'MYSTERE', 'REPOS'];
  const PION_COLORS = ['#ef4444', '#3b82f6', '#22c55e', '#f59e0b'];
  const AVATAR_EMOJI: Record<string, string> = {
    fox: '🦊', panda: '🐼', frog: '🐸', lion: '🦁', cat: '🐱', dog: '🐶', owl: '🦉', penguin: '🐧',
  };
  const FALLBACK_FIGURINES = ['🦊', '🐼', '🐸', '🦁'];
  function figurineFor(player: { avatar?: string } | undefined, index: number) {
    return (player?.avatar && AVATAR_EMOJI[player.avatar]) || FALLBACK_FIGURINES[index % FALLBACK_FIGURINES.length];
  }

  let pin = '';
  let copied = false;

  // Dice 3D animation state
  let dice: any;
  let rolling = false;
  let handledDice: unknown = null;
  let rollGuard: ReturnType<typeof setTimeout> | null = null;

  onMount(() => {
    pin = $page.params.pin ?? '';
    if (!parcoursStore.isActiveFor(pin)) {
      if (!parcoursStore.resume()) goto('/parcours', { replaceState: true });
    }
  });

  $: if ($pcFatal) { parcoursStore.disconnect(); goto('/parcours', { replaceState: true }); }

  // When the server result arrives, animate the cube to that face (server is authoritative).
  $: if (rolling && $pcLastDice && $pcLastDice !== handledDice) {
    handledDice = $pcLastDice;
    console.log('[Parcours] animate dice to', $pcLastDice.value, 'dice=', !!dice);
    dice?.roll($pcLastDice.value);
  }
  // A server error aborts the animation so the UI never stays stuck.
  $: if ($pcError && rolling) { rolling = false; }

  function displayPosition(player: { id: string; position: number }): number {
    return player.position;
  }

  $: viewBoxWidth = $pcBoard.length ? Math.max(...$pcBoard.map((c) => c.position.x)) + 130 : 840;
  $: viewBoxHeight = $pcBoard.length ? Math.max(...$pcBoard.map((c) => c.position.y)) + 130 : 540;

  /**
   * Calcul les coordonnées de transformation pour un pion
   * @param cell - La case où se trouve le pion
   * @param indexOnCell - Index du joueur parmi ceux sur la même case (0, 1, 2...)
   */
  function pionTransform(cell: { position: { x: number; y: number } } | undefined, indexOnCell: number) {
    if (!cell) return 'translate(0px, 0px)';
    // Centre de la case + décalage pour les pions multiples
    const cx = cell.position.x + 45 + indexOnCell * 9;
    const cy = cell.position.y + 45 + indexOnCell * 9;
    return `translate(${cx}px, ${cy}px)`;
  }

  /**
   * Trouve tous les joueurs sur une case donnée
   */
  function playersOnCell(cellNumber: number) {
    return $pcPlayers.filter((p) => displayPosition(p) === cellNumber);
  }

  /**
   * Trouve la case correspondante à un numéro
   */
  function getCellByNumber(number: number) {
    return $pcBoard.find((c) => c.number === number);
  }

  function copyPin() {
    if (!pin) return;
    navigator.clipboard?.writeText(pin).then(() => { copied = true; setTimeout(() => copied = false, 1500); });
  }
  function handleStart() { parcoursStore.startGame(); }
  function handleLeave() { parcoursStore.leave(); goto('/parcours', { replaceState: true }); }

  $: currentName = $pcPlayers.find((p) => p.id === $pcCurrentPlayerId)?.nickname ?? '…';
  $: isMyTurn = !!$pcPlayerId && $pcCurrentPlayerId === $pcPlayerId;
  $: seconds = Math.ceil($pcTimeRemaining / 1000);
  $: canRoll = $pcStatus === 'IN_PROGRESS' && isMyTurn && !rolling && !$pcMeInPrison && ($pcTurnPhase === 'TURN_START' || $pcTurnPhase === 'POWER_SELECTION');
  $: winnerName = $pcPlayers.find((p) => p.id === $pcWinnerId)?.nickname ?? '…';
  $: myQuestion = $pcCurrentQuestion && $pcCurrentQuestion.playerId === $pcPlayerId ? $pcCurrentQuestion : null;

  function handleRoll() {
    if (!canRoll) return;
    console.log('[Parcours] handleRoll: click, players=', $pcPlayers.map((p) => ({ id: p.id, position: p.position })));
    handledDice = $pcLastDice; // ignore the stale previous result until the new one arrives
    rolling = true;
    // Garantie: même si l'animation ne se termine pas, on libère l'affichage.
    if (rollGuard) clearTimeout(rollGuard);
    rollGuard = setTimeout(handleDiceComplete, 3000);
    parcoursStore.rollDice();
  }

  function handleDiceComplete() {
    console.log('[Parcours] handleDiceComplete: end animation');
    if (rollGuard) { clearTimeout(rollGuard); rollGuard = null; }
    rolling = false;
  }
</script>

<svelte:head>
  <title>{pageTitle('Parcours des défis')}</title>
</svelte:head>

<div class="min-h-dvh bg-gray-50">
  <nav class="fixed top-0 inset-x-0 z-50 bg-white/90 backdrop-blur border-b border-gray-100 pt-safe">
    <div class="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8">
      <div class="flex items-center justify-between gap-2 h-16">
        <div class="flex items-center gap-3 min-w-0">
          <BrandLogo size="md" href="/parcours" />
          <h1 class="hidden md:block font-display font-semibold text-lg text-gray-900 truncate">Parcours des défis · {pin}</h1>
        </div>
        <div class="flex items-center gap-1.5 sm:gap-3 shrink-0">
          <button on:click={handleLeave} class="btn-ghost text-sm px-2.5 sm:px-4">Quitter</button>
        </div>
      </div>
    </div>
  </nav>

  <main class="px-3 sm:px-6 lg:px-8" style="padding-top: calc(5.5rem + env(safe-area-inset-top)); padding-bottom: calc(3rem + env(safe-area-inset-bottom));">
    <div class="max-w-5xl mx-auto">
      {#if !$pcIsConnected}
        <div class="card p-8 text-center text-gray-500">Connexion…</div>
      {:else if $pcStatus === 'WAITING'}
        <div class="card mb-4">
          <div class="p-4 sm:p-6">
            <div class="flex items-center justify-between gap-3 mb-4">
              <div>
                <p class="text-xs text-gray-400 mb-1">Code de la partie</p>
                <p class="font-display font-bold text-3xl tracking-widest text-gray-900">{pin}</p>
              </div>
              <button on:click={copyPin} class="btn-secondary text-sm px-3 py-2">{copied ? 'Copié !' : 'Copier'}</button>
            </div>
            {#if $pcSettings}
              <div class="flex flex-wrap gap-2 text-xs">
                <span class="px-3 py-1.5 rounded-full bg-gray-100 text-gray-700 font-medium">👥 {$pcSettings.maxPlayers} joueurs max</span>
                <span class="px-3 py-1.5 rounded-full bg-gray-100 text-gray-700 font-medium">⏱ {$pcSettings.turnDurationSec}s / tour</span>
                <span class="px-3 py-1.5 rounded-full bg-gray-100 text-gray-700 font-medium">🎯 40 cases</span>
              </div>
            {/if}
          </div>
        </div>

        <div class="card mb-4">
          <div class="p-4 sm:p-6">
            <h2 class="font-semibold text-gray-900 mb-3">Joueurs ({$pcPlayers.length})</h2>
            <ul class="space-y-2">
              {#each $pcPlayers as p, i (p.id)}
                <li class="flex items-center gap-3 px-3 py-2 rounded-xl {p.id === $pcPlayerId ? 'bg-sky-50 border border-sky-200' : 'bg-gray-50'}">
                  <span class="flex items-center justify-center w-9 h-9 rounded-full text-lg" style={`background:${PION_COLORS[i % PION_COLORS.length]}`}>{figurineFor(p, i)}</span>
                  <span class="font-medium text-gray-800 flex-1 truncate">{p.nickname} {p.id === $pcPlayerId ? '(vous)' : ''}</span>
                  {#if i === 0}<span class="text-xs px-2 py-0.5 rounded-full bg-amber-100 text-amber-700 font-semibold">Hôte</span>{/if}
                  <span class="text-xs {p.connected ? 'text-green-600' : 'text-gray-400'}">{p.connected ? '●' : '○'}</span>
                </li>
              {/each}
            </ul>
          </div>
        </div>

        {#if $pcIsHost}
          <button on:click={handleStart} class="btn-primary w-full py-3">Démarrer</button>
        {:else}
          <p class="text-center text-gray-500 text-sm">En attente du démarrage par l'hôte…</p>
        {/if}

      {:else}
        <div class="grid lg:grid-cols-[1fr_280px] gap-4">
          <!-- Plateau -->
          <div class="card p-2 sm:p-3">
            <div class="overflow-x-auto">
              <svg viewBox={`0 0 ${viewBoxWidth} ${viewBoxHeight}`} class="h-auto w-full min-w-[560px]" role="img" aria-label="Plateau de jeu, 40 cases">
                <defs>
                  <filter id="cellShadow" x="-10%" y="-10%" width="120%" height="120%">
                    <feDropShadow dx="0" dy="2" stdDeviation="2" flood-color="#000" flood-opacity="0.15" />
                  </filter>
                  <filter id="pionShadow" x="-30%" y="-30%" width="160%" height="160%">
                    <feDropShadow dx="0" dy="1.5" stdDeviation="1.6" flood-color="#000" flood-opacity="0.35" />
                  </filter>
                </defs>
                {#each $pcBoard as cell}
                  {@const style = CELL_STYLE[cell.type] ?? CELL_STYLE.REPOS}
                  {@const active = $pcPlayers.find((p) => p.id === $pcCurrentPlayerId)?.position === cell.number}
                  <g filter="url(#cellShadow)">
                    <rect x={cell.position.x} y={cell.position.y} width="90" height="90" rx="14"
                      fill={style.fill} opacity={active ? 1 : 0.9}
                      stroke={active ? '#ffffff' : 'transparent'} stroke-width={active ? 4 : 0} />
                    <text x={cell.position.x + 45} y={cell.position.y + 30} text-anchor="middle" font-size="20">{style.icon}</text>
                    <text x={cell.position.x + 45} y={cell.position.y + 52} text-anchor="middle" font-size="12" fill="#fff" opacity="0.9">{style.label}</text>
                    <text x={cell.position.x + 45} y={cell.position.y + 76} text-anchor="middle" font-size="16" font-weight="700" fill="#fff">{cell.number}</text>
                  </g>
                {/each}
                <!-- Pions (figurines permanentes, au-dessus des cases) -->
                {#each $pcPlayers as p, i (p.id)}
                  {@const currentPos = displayPosition(p)}
                  {@const cell = getCellByNumber(currentPos)}
                  {@const playersOnThisCell = playersOnCell(currentPos)}
                  {@const indexOnCell = playersOnThisCell.findIndex(playerOnCell => playerOnCell.id === p.id)}
                  
                  {#if cell}
                    <g class="pion" filter="url(#pionShadow)" style={`transform: ${pionTransform(cell, indexOnCell)}`}>
                      {#if p.id === $pcCurrentPlayerId}
                        <circle r="17" fill="none" stroke="#fff" stroke-width="3" opacity="0.95" />
                      {/if}
                      <circle r="14" fill={PION_COLORS[i % PION_COLORS.length]} stroke="#fff" stroke-width="3" />
                      <text text-anchor="middle" y="5" font-size="16" paint-order="stroke" stroke="#fff" stroke-width="3" stroke-linejoin="round">{figurineFor(p, i)}</text>
                    </g>
                  {:else}
                    <!-- Fallback: positionner à (0,0) si la case n'est pas trouvée (ne devrait jamais arriver) -->
                    <g class="pion" filter="url(#pionShadow)" style="transform: translate(45px, 45px)">
                      <circle r="14" fill={PION_COLORS[i % PION_COLORS.length]} stroke="#fff" stroke-width="3" />
                      <text text-anchor="middle" y="5" font-size="16" paint-order="stroke" stroke="#fff" stroke-width="3" stroke-linejoin="round">{figurineFor(p, i)}</text>
                    </g>
                  {/if}
                {/each}
              </svg>
            </div>
            <!-- Légende -->
            <div class="flex flex-wrap gap-2 mt-2 px-1">
              {#each LEGEND as type}
                {@const style = CELL_STYLE[type]}
                <span class="inline-flex items-center gap-1 text-xs text-gray-600">
                  <span class="inline-block w-3 h-3 rounded" style={`background:${style.fill}`}></span>{style.label}
                </span>
              {/each}
            </div>
          </div>

          <!-- Panneau joueurs + tour -->
          <div class="space-y-4">
            {#if myQuestion}
              <div class="card p-4 border-2 border-purple-300 bg-purple-50">
                <p class="text-xs font-semibold text-purple-700 mb-1">👾 Bug de Matrix — répondez pour sortir</p>
                <p class="font-medium text-gray-900 mb-3">{myQuestion.question.prompt}</p>
                <div class="space-y-2">
                  {#each myQuestion.question.choices as choice, ci}
                    <button on:click={() => parcoursStore.answerQuestion(ci)} class="w-full text-left px-3 py-2 rounded-xl bg-white border border-gray-200 hover:border-purple-400 hover:bg-purple-100 text-sm font-medium text-gray-800">
                      {choice}
                    </button>
                  {/each}
                </div>
              </div>
            {:else if $pcMeInPrison && isMyTurn}
              <div class="card p-4 border-2 border-purple-300 bg-purple-50 text-sm text-purple-800">
                👾 Vous êtes en prison Bug de Matrix. En attente de la question…
              </div>
            {/if}
            <div class="card p-4">
              <p class="text-xs text-gray-400">Tour {$pcTurnIndex + 1}</p>
              <p class="font-display font-bold text-xl text-gray-900 truncate">{currentName}</p>
              <p class="text-xs mt-1 {isMyTurn ? 'text-sky-600 font-medium' : 'text-gray-500'}">{isMyTurn ? 'À vous de jouer' : 'En attente…'}</p>
              {#if $pcTimeRemaining > 0}
                <p class="mt-2 font-display font-bold text-2xl tabular-nums text-gray-800">{seconds}s</p>
              {/if}
              <div class="mt-3 flex justify-center">
                <Dice3D bind:this={dice} onComplete={handleDiceComplete} />
              </div>
              {#if $pcLastDice}
                <p class="mt-2 text-sm text-gray-600">
                  🎲 Dernier lancer : <span class="font-bold text-gray-900">{$pcLastDice.value}</span>
                  {#if $pcPlayers.find((p) => p.id === $pcLastDice?.playerId)}
                    <span class="text-gray-400">({$pcPlayers.find((p) => p.id === $pcLastDice?.playerId)?.nickname})</span>
                  {/if}
                </p>
              {/if}
              {#if canRoll || rolling}
                <button on:click={handleRoll} disabled={!canRoll} class="btn-primary w-full mt-3 py-3 text-lg disabled:opacity-60">
                  {rolling ? '🎲 Le dé roule…' : '🎲 Lancer le dé'}
                </button>
              {/if}
            </div>
            <div class="card p-4">
              <h2 class="font-semibold text-gray-900 mb-2 text-sm">Joueurs</h2>
              <ul class="space-y-2">
                {#each $pcPlayers as p, i (p.id)}
                  <li class="flex items-center gap-2 px-2 py-1.5 rounded-lg {p.id === $pcCurrentPlayerId ? 'bg-sky-50 border border-sky-200' : 'bg-gray-50'}">
                    <span class="inline-block w-5 text-center text-base shrink-0">{figurineFor(p, i)}</span>
                    <span class="text-sm font-medium text-gray-800 truncate flex-1">{p.nickname}</span>
                    <span class="text-xs text-gray-500 shrink-0">{p.position}/40 · {p.score} pts</span>
                  </li>
                {/each}
              </ul>
            </div>
          </div>
        </div>

        {#if $pcStatus === 'FINISHED'}
          <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
            <div class="card w-full max-w-sm p-8 text-center">
              <div class="text-6xl mb-2">🏆</div>
              <h2 class="font-display font-extrabold text-2xl text-gray-900 mb-1">{winnerName} gagne !</h2>
              <p class="text-sm text-gray-500 mb-5">Premier à atteindre la case 40.</p>
              <div class="text-left space-y-1 mb-5">
                {#each [...$pcPlayers].sort((a, b) => b.position - a.position || b.score - a.score) as p, i}
                  <div class="flex items-center justify-between text-sm px-2 py-1 rounded-lg {p.id === $pcWinnerId ? 'bg-amber-50 border border-amber-200' : 'bg-gray-50'}">
                    <span class="font-medium text-gray-800">{i + 1}. {p.nickname}</span>
                    <span class="text-gray-500">case {p.position} · {p.score} pts</span>
                  </div>
                {/each}
              </div>
              <button on:click={handleLeave} class="btn-primary w-full py-2.5">Retour à l'accueil</button>
            </div>
          </div>
        {/if}
      {/if}

      {#if $pcError}
        <p class="text-center text-sm text-red-600 mt-2" role="alert">{$pcError}</p>
      {/if}
    </div>
  </main>
</div>

<style>
  .pion {
    transition: transform 0.35s cubic-bezier(0.22, 1, 0.36, 1);
  }
</style>
