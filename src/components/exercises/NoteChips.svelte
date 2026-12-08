<script>
  /**
   * NoteChips: what the parser made of one block, as chips (green: read, amber:
   * needs a choice, red: unknown) and the inline choices that resolve them. No
   * modal and no silent default: tapping an amber chip's option settles it in
   * place. Shared by the one-line field and the pasted preview.
   */
  import { createEventDispatcher } from 'svelte';
  import { _ } from 'svelte-i18n';
  import { searchLibrary } from '../../lib/picker-library.js';
  import { ambNumbers, segSummary } from '../../lib/note-plan.js';
  export let block, library, text, unit = 'kg';
  const dispatch = createEventDispatcher();
  let open = null;       // member key whose name chooser is open
  let query = '';

  $: unitLabel = unit === 'lbs' ? 'lb' : 'kg';
  $: mains = block.members.filter(m => m.role === 'main');
  // The first name still open is asked in place without a tap; a tap on another chip moves the question there.
  $: firstOpen = mains.find(m => !m.pick && m.status !== 'skip')?.key ?? null;
  $: shown = open ?? firstOpen;

  // Literal keys: the i18n key check reads them from the source.
  function reading(amb, id) {
    const [a, b, c] = ambNumbers(amb, text);
    const values = { a, b, c, unit: unitLabel };
    switch (id) {
      case 'weight_x_reps': return $_('note_tab.reading_weight_x_reps', { values });
      case 'reps_x_weight': return $_('note_tab.reading_reps_x_weight', { values });
      case 'sets_x_reps': return $_('note_tab.reading_sets_x_reps', { values });
      case 'weight_x_reps_x_sets': return $_('note_tab.reading_weight_x_reps_x_sets', { values });
      case 'sets_x_reps_x_weight': return $_('note_tab.reading_sets_x_reps_x_weight', { values });
      case 'separate': return $_('note_tab.reading_separate');
      case 'superset': return $_('note_tab.reading_superset');
      default: return amb.readings.find(r => r.id === id)?.label || id;
    }
  }
  function question(amb) {
    if (amb.kind === 'grouping') return $_('note_tab.q_grouping');
    return $_('note_tab.q_reading', { values: { text: amb.text } });
  }
  const label = (m) => segSummary(m.seg, block.rounds && m.role === 'main' && mains.length > 1 ? block.rounds : m.seg.sets, unit);
  $: found = query.trim() ? searchLibrary(library.rows, query).slice(0, 5) : [];
  function pick(m, row) { dispatch('pick', { member: m, row }); open = null; query = ''; }
</script>

<div class="chips" role="group" aria-label={$_('note_tab.chips_label')}>
  {#each block.members as m (m.key)}
    {#if m.role === 'main'}
      {#if m.status === 'skip'}
        <span class="chip mute"><s>{m.nameText}</s></span>
      {:else if m.pick}
        <span class="chip green"><span class="material-symbols-rounded" aria-hidden="true">check</span>{m.pick.name}</span>
      {:else}
        <button class="chip {m.res?.status === 'amber' ? 'amber' : 'red'}" aria-expanded={shown === m.key}
          on:click={() => open = m.key}>
          {m.res?.status === 'amber' ? m.nameText + ' ?' : $_('note_tab.unknown', { values: { name: m.nameText || '' } })}
        </button>
      {/if}
      {#if block.rounds && mains.length > 1 && m === mains[0]}
        <span class="chip green">{$_('note_tab.rounds', { values: { n: block.rounds } })}</span>
      {/if}
    {:else if m.role === 'hold'}
      <span class="chip green"><span class="material-symbols-rounded" aria-hidden="true">timer</span>{$_('note_tab.hold', { values: { s: m.seg.seconds ?? '' } })}</span>
    {:else if m.role === 'drop'}
      <span class="chip green"><span class="material-symbols-rounded" aria-hidden="true">trending_down</span>{$_('note_tab.drop', { values: { what: label(m) } })}</span>
    {:else}
      <span class="chip green"><span class="material-symbols-rounded" aria-hidden="true">subdirectory_arrow_right</span>{m.tails.includes('bilateral') ? $_('note_tab.bilateral') : m.hints.equipment || ''} {label(m)}</span>
    {/if}
    {#if m.role === 'main' && m.status !== 'skip'}
      {#if m.perSide}<span class="chip green">{$_('note_tab.per_side')}</span>{/if}
      <span class="chip green">{label(m)}</span>
    {/if}
    {#each m.ambs as a (a.key)}
      {#if a.state === 'pending'}
        <span class="chip amber">{reading(a.amb, a.reading)} ?</span>
      {:else}
        <span class="chip green">{reading(a.amb, a.reading)}</span>
      {/if}
    {/each}
  {/each}
</div>

<!-- The choices, in place: a reading of an ambiguity, a name among candidates, or a search. -->
{#each block.members as m (m.key)}
  {#each m.ambs.filter(a => a.state === 'pending') as a (a.key)}
    <div class="ask" role="group" aria-label={question(a.amb)}>
      <p>{question(a.amb)}</p>
      <div class="opts">
        {#each a.amb.readings as r (r.id)}
          <button class="opt" class:sug={r.id === a.amb.suggested} on:click={() => dispatch('reading', { key: a.key, reading: r.id })}>{reading(a.amb, r.id)}</button>
        {/each}
      </div>
    </div>
  {/each}
  {#if m.role === 'main' && !m.pick && m.status !== 'skip' && shown === m.key}
    <div class="ask" role="group" aria-label={$_('note_tab.q_name', { values: { name: m.nameText } })}>
      <p>{m.res?.status === 'amber' ? $_('note_tab.q_name', { values: { name: m.nameText } }) : $_('note_tab.q_not_found', { values: { name: m.nameText } })}</p>
      <div class="opts">
        {#each m.res?.candidates || [] as row (row.id)}
          <button class="opt" on:click={() => pick(m, row)}>{row.name}</button>
        {/each}
      </div>
      <input type="search" bind:value={query} placeholder={$_('note_tab.search_more')} aria-label={$_('note_tab.search_more')} />
      <div class="opts">
        {#each found as row (row.id)}
          <button class="opt" on:click={() => pick(m, row)}>{row.name}</button>
        {/each}
        <button class="opt" on:click={() => dispatch('create', { member: m })}>{$_('exercise_picker.create', { values: { name: m.nameText } })}</button>
        <button class="opt" on:click={() => dispatch('skip', { member: m })}>{$_('note_tab.leave_out')}</button>
      </div>
    </div>
  {/if}
{/each}

<style>
  .chips { display:flex; flex-wrap:wrap; gap:6px; min-height:30px; }
  .chip { display:inline-flex; align-items:center; gap:4px; min-height:28px; padding:0 10px; border-radius:var(--radius-full); font-size:13px; font-weight:600; border:1px solid transparent; background:var(--surface-2); color:var(--text-1); }
  .chip .material-symbols-rounded { font-size:16px; }
  .green { color:var(--success-text); background:color-mix(in srgb, var(--success) 12%, transparent); border-color:color-mix(in srgb, var(--success) 40%, transparent); }
  .amber { color:var(--warning-text); background:color-mix(in srgb, var(--warning) 14%, transparent); border-color:color-mix(in srgb, var(--warning) 45%, transparent); }
  .red { color:var(--danger-text); background:color-mix(in srgb, var(--danger) 12%, transparent); border-color:color-mix(in srgb, var(--danger) 45%, transparent); }
  .mute { color:var(--text-3); }
  button.chip { cursor:pointer; min-height:36px; }
  .ask { margin-top:8px; padding:10px; border:1px solid var(--border); background:var(--surface-2); border-radius:var(--radius-md); }
  .ask p { margin:0 0 8px; font-weight:700; font-size:14px; }
  .opts { display:flex; flex-wrap:wrap; gap:6px; margin-top:6px; }
  .opt { min-height:44px; padding:0 14px; border-radius:var(--radius-md); border:1px solid var(--border); background:var(--surface-3); color:var(--text-1); font:inherit; font-size:14px; cursor:pointer; }
  .opt.sug { border-color:var(--accent); }
  input { width:100%; height:44px; box-sizing:border-box; margin-top:8px; padding:0 12px; font:inherit; font-size:16px; color:var(--text-1); background:var(--surface-1); border:1px solid var(--border); border-radius:var(--radius-md); }
</style>
