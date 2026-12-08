<script>
  import { onMount } from 'svelte';
  import { displayMedia } from '../../lib/catalog/media.js';
  import { resolveAssetUrl } from '../../lib/platform.js';
  import { failedMedia, mediaFailed, workingMedia } from '../../lib/media-fallback.js';
  export let exercise;
  export let large = false;
  let tile, visible = false, reduced = true;
  onMount(() => {
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => reduced = motion.matches;
    update();
    motion.addEventListener('change', update);
    const observer = new IntersectionObserver(([entry]) => visible = entry.isIntersecting);
    observer.observe(tile);
    return () => { observer.disconnect(); motion.removeEventListener('change', update); };
  });
  $: urls = displayMedia(exercise);
  $: still = workingMedia($failedMedia, urls.img_url);
  $: other = workingMedia($failedMedia, urls.gif_url);
  $: pair = still && other !== still && /\.(jpe?g|png|webp)(?:[?#]|$)/i.test(other);
  // A row tile shows the GIF only when it is the only media (owner Q7 C);
  // linked rows can carry a still and another source's GIF. Details animate.
  $: first = (reduced || pair || !large ? still : other) || still || other;

  // Canvas draws the default frame of an animated image. Drawing is allowed
  // for cross-origin images because we never read or export the pixels.
  function freeze(canvas, url) {
    let image;
    function load(src) {
      if (image) image.onload = null;
      image = new Image();
      image.onload = () => {
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        canvas.getContext('2d').drawImage(image, 0, 0);
      };
      image.onerror = () => mediaFailed(src);
      image.src = resolveAssetUrl(src);
    }
    load(url);
    return { update: load, destroy() { image.onload = image.onerror = null; } };
  }
</script>

<div class="tile" class:large class:empty={!first} bind:this={tile} aria-hidden="true">
  {#if first && visible}
    <!-- The picker reuses rows as the results change: a new picture replaces the old one, it never shows under another name while it loads. -->
    {#key first}
    {#if reduced && (!still || /\.gif(?:[?#]|$)/i.test(first))}
      <canvas use:freeze={first}></canvas>
    {:else}
      <img src={resolveAssetUrl(first)} alt="" loading="lazy" on:error={() => mediaFailed(first)} />
      {#if pair && !reduced}
        <img class="end" src={resolveAssetUrl(other)} alt="" loading="lazy" on:error={() => mediaFailed(other)} />
      {/if}
    {/if}
    {/key}
  {:else if !first}
    <span class="material-symbols-rounded">fitness_center</span>
  {/if}
</div>

<style>
  .tile { display:grid; overflow:hidden; width:44px; height:44px; flex:none; place-items:center; background:var(--surface-3); border-radius:var(--radius-sm); }
  .tile.large { width:100%; height:clamp(150px,28vh,270px); }
  .tile img,.tile canvas { grid-area:1/1; width:100%; height:100%; min-height:0; object-fit:cover; }
  .large img,.large canvas { object-fit:contain; }
  .empty { background:transparent; color:var(--text-3); border:1px dashed var(--border-strong); }
  .end { animation:frames 2.4s ease-in-out infinite; }
  @keyframes frames { 0%,40%,100% { opacity:0 } 50%,90% { opacity:1 } }
</style>
