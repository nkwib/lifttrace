<script>
  /**
   * NoteAsks: one question about a note, asked in place (Q4 A). A reading of
   * "15x8", or which exercise a name is. Amber questions already have an
   * answer (the highlighted one, used by Add and checked later from the
   * diary); a red one (a name not found) has none and holds its block until
   * it is picked, created or left out. Shared by the one-line chips and the
   * pasted blocks. On a paste (confirm) nothing is taken on trust: the likely
   * answer is only marked, and the item stays open until one is tapped.
   */
  import { createEventDispatcher } from 'svelte';
  import { _ } from 'svelte-i18n';
  import { searchLibrary } from '../../lib/picker-library.js';
  import { ambNumbers } from '../../lib/note-plan.js';
  import { readingLabel, questionLabel } from '../../lib/note-labels.js';
  /** a: a member's ambiguity entry ({ amb, key, reading }) for a reading question; else the member's name is asked. */
  export let m, a = null, library, text, unit = 'kg', id = null, confirm = false, nudge = false;
  const dispatch = createEventDispatcher();
  let query = '';

  $: red = !a && m.res?.status !== 'amber';
  $: q = a ? questionLabel($_, a.amb.kind, a.amb.text)
    : red ? $_('note_tab.q_not_found', { values: { name: m.nameText || m.item.raw } })
    : $_('note_tab.q_name', { values: { name: m.nameText } });
  $: likely = a ? a.reading : m.guess?.id;
  $: current = confirm ? null : likely;
  $: found = !a && query.trim() ? searchLibrary(library.rows, query).slice(0, 5) : [];
  $: label = (r) => readingLabel($_, r.id, ambNumbers(a.amb, text), unit, r.label);
  function pick(row) { dispatch('pick', { member: m, row }); query = ''; }
</script>

<div class="ask" class:red class:nudge {id} role="group" aria-label={q}>
  <p class="q">
    <span class="material-symbols-rounded" aria-hidden="true">{red ? 'warning' : 'help'}</span>{q}
  </p>
  {#if !red}<small>{confirm ? $_('note_tab.confirm_hint') : $_('note_tab.amber_hint')}</small>{/if}
  <div class="opts">
    {#if a}
      {#each a.amb.readings as r (r.id)}
        <button class="opt" class:cur={r.id === current} class:sug={confirm && r.id === likely} aria-pressed={r.id === current}
          on:click={() => dispatch('reading', { key: a.key, reading: r.id })}>{label(r)}</button>
      {/each}
    {:else}
      {#each (m.res?.candidates || []).slice(0, 5) as row (row.id)}
        <button class="opt" class:cur={row.id === current} class:sug={confirm && row.id === likely} aria-pressed={row.id === current} on:click={() => pick(row)}>{row.name}</button>
      {/each}
    {/if}
  </div>
  {#if !a}
    <input type="search" bind:value={query} placeholder={$_('note_tab.search_more')} aria-label={$_('note_tab.search_more')} />
    <div class="opts">
      {#each found as row (row.id)}
        <button class="opt" on:click={() => pick(row)}>{row.name}</button>
      {/each}
      <button class="opt ghost" on:click={() => dispatch('create', { member: m })}>
        <span class="material-symbols-rounded" aria-hidden="true">add</span>{$_('exercise_picker.create', { values: { name: m.nameText || '' } })}
      </button>
      <button class="opt ghost" on:click={() => dispatch('skip', { member: m })}>
        <span class="material-symbols-rounded" aria-hidden="true">block</span>{$_('note_tab.leave_out')}
      </button>
    </div>
  {/if}
</div>

<style>
  .ask { padding:10px 12px; border-radius:var(--radius-md); background:color-mix(in srgb, var(--warning) 10%, var(--surface-1)); border:1px solid color-mix(in srgb, var(--warning) 40%, transparent); }
  .ask.red { background:color-mix(in srgb, var(--danger) 10%, var(--surface-1)); border-color:color-mix(in srgb, var(--danger) 40%, transparent); }
  .q { display:flex; align-items:flex-start; gap:6px; margin:0; font-weight:700; font-size:14px; color:var(--text-1); }
  .q .material-symbols-rounded { font-size:18px; color:var(--warning-text); }
  .red .q .material-symbols-rounded { color:var(--danger-text); }
  small { display:block; margin:2px 0 0 24px; color:var(--text-2); font-size:12.5px; }
  .opts { display:flex; flex-wrap:wrap; gap:6px; margin-top:8px; }
  .opt { display:inline-flex; align-items:center; gap:4px; min-height:44px; padding:0 14px; border-radius:var(--radius-full); border:1px solid var(--border); background:var(--surface-2); color:var(--text-1); font:inherit; font-size:14px; font-weight:600; cursor:pointer; }
  .opt.cur { border-color:var(--warning); box-shadow:inset 0 0 0 1px var(--warning); }
  .opt.sug { border-color:var(--warning); border-style:dashed; }
  .ask.nudge { outline:2px solid var(--warning); outline-offset:2px; }
  @media (prefers-reduced-motion: no-preference) { .ask.nudge { animation:nudge .5s ease-out; } }
  @keyframes nudge { 0%, 100% { transform:none; } 25% { transform:translateX(-4px); } 75% { transform:translateX(4px); } }
  .opt.ghost { background:transparent; color:var(--text-2); }
  .opt .material-symbols-rounded { font-size:18px; }
  input { width:100%; height:44px; box-sizing:border-box; margin-top:8px; padding:0 12px; font:inherit; font-size:16px; color:var(--text-1); background:var(--surface-1); border:1px solid var(--border); border-radius:var(--radius-md); }
  input:focus { outline:0; border-color:var(--accent); }
</style>
