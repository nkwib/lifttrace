<script>
  // The exercise's own note as a chip that opens its info sheet to edit it.
  // Shared by ExerciseCard and the members of a SupersetCard.
  import { createEventDispatcher } from 'svelte';
  import { _ } from 'svelte-i18n';
  export let text = '';
  const dispatch = createEventDispatcher();
</script>

<button type="button" class="sticky-note tap" title={text}
  aria-label={$_('exercise_info.note_chip_label')} on:click|stopPropagation={() => dispatch('open')}>
  <span class="material-symbols-rounded" aria-hidden="true">sticky_note_2</span>
  <span class="sticky-text">{text}</span>
</button>

<style>
  .sticky-note {
    display: flex; align-items: center; gap: 6px; max-width: 100%; margin: 4px 0 0;
    padding: 4px 10px; border: 1px solid var(--accent); border-radius: var(--radius-full);
    background: var(--accent-dim); color: var(--text-1); font: inherit; font-size: 12px; cursor: pointer;
  }
  .sticky-note .material-symbols-rounded { font-size: 14px; color: var(--accent); flex: none; }
  .sticky-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
</style>
