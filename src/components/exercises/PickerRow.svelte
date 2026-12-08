<script>
  import { _ } from 'svelte-i18n';
  import PickerMedia from './PickerMedia.svelte';
  export let exercise, select, details, added, subtitle = '';
</script>
<div class="exercise-row" class:added>
  <button class="exercise-tap" on:click={() => select(exercise)}>
    <PickerMedia {exercise} />
    <span class="text"><strong>{exercise.name}</strong><small>{subtitle || [exercise.category, ...(exercise.equipment || [])].filter(Boolean).join(' · ')}</small></span>
    <span class="material-symbols-rounded add" aria-hidden="true">{added ? 'check_circle' : 'add_circle'}</span>
  </button>
  <button class="info-btn" aria-label={$_('exercise_picker.view_details', {values:{name:exercise.name}})} on:click={() => details(exercise)}>
    <span class="material-symbols-rounded" aria-hidden="true">info</span>
  </button>
</div>
<style>
  .exercise-row { display:flex; background:var(--surface-2); border:1px solid var(--border); border-radius:var(--radius-md); margin-bottom:6px; }
  .exercise-row.added { border-color:var(--success); background:color-mix(in srgb, var(--success) 14%, transparent); }
  button { background:transparent; color:var(--text-1); border:0; cursor:pointer; }
  .exercise-tap { flex:1; min-width:0; display:flex; align-items:center; gap:9px; text-align:left; padding:6px 4px 6px 10px; }
  .text { flex:1; min-width:0; display:grid; }
  strong,small { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  strong { font-size:15px; } small { color:var(--text-2); font-size:12px; }
  .add { color:var(--accent-ink); } .info-btn { width:44px; color:var(--text-2); }
</style>
