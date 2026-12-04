<script lang="ts">
  import { onMount } from 'svelte';

  export let onComplete: () => void = () => {};

  const FACES: Record<number, [number, number]> = {
    1: [0, 0],
    2: [0, -90],
    3: [-90, 0],
    4: [90, 0],
    5: [0, 90],
    6: [0, 180],
  };

  let root: HTMLElement;
  let els: HTMLElement[] = [];
  let timers: ReturnType<typeof setTimeout>[] = [];

  onMount(() => {
    els = ['x', 'h', 'cube', 'shadow'].map((id) => root.querySelector(`#${id}`) as HTMLElement);
    return () => timers.forEach(clearTimeout);
  });

  function reducedMotion(): boolean {
    return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  }

  /** Animate the tumble and settle on `value` (the server-authoritative result). */
  export function roll(value: number): void {
    const n = Math.min(6, Math.max(1, Math.round(value)));
    timers.forEach(clearTimeout);
    timers = [];
    if (els.length === 0 && root) {
      els = ['x', 'h', 'cube', 'shadow'].map((id) => root.querySelector(`#${id}`) as HTMLElement);
    }
    els.forEach((e) => e && (e.style.animation = 'none'));
    void root.offsetWidth; // force reflow so the animation restarts
    els.forEach((e) => e && (e.style.animation = ''));

    const face = FACES[n] ?? FACES[1]!;
    els[2]!.style.setProperty('--rx', `${face[0]}deg`);
    els[2]!.style.setProperty('--ry', `${face[1]}deg`);
    els[2]!.style.setProperty('--rz', `${(Math.random() * 28 - 14).toFixed(1)}deg`);

    timers.push(setTimeout(() => onComplete(), reducedMotion() ? 200 : 2300));
  }
</script>

<div class="dice-stage" bind:this={root} aria-hidden="true">
  <div class="x" id="x">
    <div class="shadow" id="shadow"></div>
    <div class="h" id="h">
      <div class="cube" id="cube">
        <div class="face f1"><i class="c"></i></div>
        <div class="face f2"><i class="tl"></i><i class="br"></i></div>
        <div class="face f3"><i class="tl"></i><i class="c"></i><i class="br"></i></div>
        <div class="face f4"><i class="tl"></i><i class="tr"></i><i class="bl"></i><i class="br"></i></div>
        <div class="face f5"><i class="tl"></i><i class="tr"></i><i class="c"></i><i class="bl"></i><i class="br"></i></div>
        <div class="face f6"><i class="tl"></i><i class="tr"></i><i class="ml"></i><i class="mr"></i><i class="bl"></i><i class="br"></i></div>
      </div>
    </div>
  </div>
</div>

<style>
  .dice-stage {
    --s: 120px;
    --felt: #17463f;
    --felt-edge: #0d2b27;
    --ivory: #f3ecd9;
    --ivory-shade: #d9cfb6;
    --pip: #8f1d21;
    position: relative;
    width: min(640px, 100%);
    height: 360px;
    margin: 0 auto;
    perspective: 900px;
    background: radial-gradient(ellipse at 50% 45%, var(--felt) 0%, var(--felt-edge) 100%);
    border-radius: 16px;
    overflow: hidden;
  }
  .x,
  .h,
  .cube {
    transform-style: preserve-3d;
  }
  .x {
    position: absolute;
    left: 50%;
    top: 50%;
    width: 0;
    height: 0;
    animation: trajet 2.3s cubic-bezier(0.2, 0.7, 0.3, 1) both;
  }
  .h,
  .shadow {
    position: absolute;
    left: 0;
    top: 0;
  }
  .h {
    width: 0;
    height: 0;
    animation: hauteur 2.3s linear both;
  }
  .cube {
    position: absolute;
    width: var(--s);
    height: var(--s);
    left: calc(var(--s) / -2);
    top: calc(var(--s) / -2);
    transform: rotateZ(var(--rz, 0deg)) rotateX(var(--rx, 0deg)) rotateY(var(--ry, 0deg));
    animation: culbute 2.3s cubic-bezier(0.25, 0.6, 0.3, 1) both;
  }
  .face {
    position: absolute;
    inset: 0;
    border-radius: 16px;
    padding: 14px;
    display: grid;
    grid-template: repeat(3, 1fr) / repeat(3, 1fr);
    background: linear-gradient(145deg, var(--ivory) 0%, var(--ivory-shade) 100%);
    box-shadow: inset 0 0 14px rgba(0, 0, 0, 0.18);
    backface-visibility: hidden;
  }
  .f1 { transform: translateZ(calc(var(--s) / 2)); }
  .f6 { transform: rotateY(180deg) translateZ(calc(var(--s) / 2)); }
  .f2 { transform: rotateY(90deg) translateZ(calc(var(--s) / 2)); }
  .f5 { transform: rotateY(-90deg) translateZ(calc(var(--s) / 2)); }
  .f3 { transform: rotateX(90deg) translateZ(calc(var(--s) / 2)); }
  .f4 { transform: rotateX(-90deg) translateZ(calc(var(--s) / 2)); }
  .face i {
    width: 78%;
    height: 78%;
    border-radius: 50%;
    place-self: center;
    background: radial-gradient(circle at 35% 30%, #c0373b, var(--pip) 60%);
    box-shadow: inset 0 2px 3px rgba(0, 0, 0, 0.45);
  }
  .f1 i { width: 100%; height: 100%; }
  .tl { grid-area: 1 / 1; }
  .tr { grid-area: 1 / 3; }
  .ml { grid-area: 2 / 1; }
  .c { grid-area: 2 / 2; }
  .mr { grid-area: 2 / 3; }
  .bl { grid-area: 3 / 1; }
  .br { grid-area: 3 / 3; }

  .shadow {
    width: var(--s);
    height: var(--s);
    left: calc(var(--s) / -2);
    top: calc(var(--s) / -2);
    border-radius: 18px;
    background: #000;
    animation: ombre 2.3s linear both;
  }

  @keyframes trajet {
    from { transform: translate(-300px, -100px); }
    to { transform: translate(0, 0); }
  }
  @keyframes hauteur {
    0% { transform: translateZ(calc(var(--s) / 2 + 230px)); animation-timing-function: cubic-bezier(0.5, 0, 1, 0.6); }
    38% { transform: translateZ(calc(var(--s) / 2)); animation-timing-function: cubic-bezier(0, 0.4, 0.5, 1); }
    58% { transform: translateZ(calc(var(--s) / 2 + 84px)); animation-timing-function: cubic-bezier(0.5, 0, 1, 0.6); }
    74% { transform: translateZ(calc(var(--s) / 2)); animation-timing-function: cubic-bezier(0, 0.4, 0.5, 1); }
    86% { transform: translateZ(calc(var(--s) / 2 + 26px)); animation-timing-function: cubic-bezier(0.5, 0, 1, 0.6); }
    95%, 100% { transform: translateZ(calc(var(--s) / 2)); }
  }
  @keyframes ombre {
    0% { transform: translate(46px, 46px) scale(1.4); filter: blur(12px); opacity: 0.18; animation-timing-function: cubic-bezier(0.5, 0, 1, 0.6); }
    38% { transform: translate(5px, 5px) scale(1); filter: blur(3px); opacity: 0.6; animation-timing-function: cubic-bezier(0, 0.4, 0.5, 1); }
    58% { transform: translate(17px, 17px) scale(1.15); filter: blur(7px); opacity: 0.35; animation-timing-function: cubic-bezier(0.5, 0, 1, 0.6); }
    74% { transform: translate(5px, 5px) scale(1); filter: blur(3px); opacity: 0.6; animation-timing-function: cubic-bezier(0, 0.4, 0.5, 1); }
    86% { transform: translate(8px, 8px) scale(1.05); filter: blur(4px); opacity: 0.5; animation-timing-function: cubic-bezier(0.5, 0, 1, 0.6); }
    95%, 100% { transform: translate(5px, 5px) scale(1); filter: blur(3px); opacity: 0.6; }
  }
  @keyframes culbute {
    from { transform: rotateZ(calc(var(--rz) - 540deg)) rotateX(calc(var(--rx) - 1080deg)) rotateY(calc(var(--ry) - 1260deg)); }
    to { transform: rotateZ(var(--rz)) rotateX(var(--rx)) rotateY(var(--ry)); }
  }

  @media (max-width: 480px) {
    .dice-stage { --s: 96px; height: 320px; }
  }
  @media (prefers-reduced-motion: reduce) {
    .x, .h, .cube, .shadow { animation-duration: 0.01s; }
  }
</style>