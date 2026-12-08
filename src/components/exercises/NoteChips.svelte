<script>
  /**
   * NoteChips: what the parser made of one typed line, as chips (green: read,
   * amber: read with a guess you can change, red: unknown), with the questions
   * asked in place under them (Q4 A). An amber guess goes in as shown and is
   * checked later from the diary; a red name is asked until it is settled.
   */
  import { createEventDispatcher } from 'svelte';
  import { _ } from 'svelte-i18n';
  import { ambNumbers, segSummary } from '../../lib/note-plan.js';
  import { readingLabel } from '../../lib/note-labels.js';
  import { equipmentLabel } from '../../lib/exercise-labels.js';
  import NoteAsks from './NoteAsks.svelte';
  export let block, library, text, unit = 'kg';
  const dispatch = createEventDispatcher();
  let tapped = null;     // member key whose name question is open

  $: mains = block.members.filter(m => m.role === 'main');
  // The first name still open is asked in place without a tap; a tap on another chip moves the question there.
  $: firstOpen = mains.find(m => !m.pick && m.status !== 'skip')?.key ?? null;
  $: shown = tapped ?? firstOpen;
  $: label = (m) => segSummary(m.seg, block.rounds && m.role === 'main' && mains.length > 1 ? block.rounds : m.seg.sets, unit);
  $: reading = (a) => readingLabel($_, a.reading, ambNumbers(a.amb, text), unit);
  const fwd = (type) => (e) => { tapped = null; dispatch(type, e.detail); };
</script>

<div class="chips" role="group" aria-label={$_('note_tab.chips_label')}>
  {#each block.members as m (m.key)}
    {#if m.role === 'main'}
      {#if m.status === 'skip'}
        <span class="chip mute"><s>{m.nameText}</s><span class="sr-only">, {$_('note_tab.st_skip')}</span></span>
      {:else if m.pick}
        <span class="chip green"><span class="material-symbols-rounded" aria-hidden="true">check</span>{m.pick.name}<span class="sr-only">, {$_('note_tab.st_ok')}</span></span>
      {:else}
        <button class="chip {m.guess ? 'amber' : 'red'}" aria-expanded={shown === m.key} on:click={() => tapped = m.key}
          aria-label="{m.nameText || ''}: {m.guess ? $_('note_tab.st_check_now', { values: { now: m.guess.name } }) : $_('note_tab.st_unknown')}">
          <span class="material-symbols-rounded" aria-hidden="true">{m.guess ? 'help' : 'warning'}</span>{m.guess ? m.guess.name + ' ?' : $_('note_tab.unknown', { values: { name: m.nameText || '' } })}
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
      <span class="chip green"><span class="material-symbols-rounded" aria-hidden="true">subdirectory_arrow_right</span>{m.tails.includes('bilateral') ? $_('note_tab.bilateral') : equipmentLabel($_, m.hints.equipment)} {label(m)}</span>
    {/if}
    {#if m.role === 'main' && m.status !== 'skip'}
      {#if m.perSide}<span class="chip green">{$_('note_tab.per_side')}</span>{/if}
      <span class="chip green">{label(m)}</span>
    {/if}
    {#each m.ambs as a (a.key)}
      {#if a.state === 'pending'}
        <span class="chip amber"><span class="material-symbols-rounded" aria-hidden="true">help</span>{reading(a)}<span class="sr-only">, {$_('note_tab.st_check')}</span></span>
      {:else}
        <span class="chip green">{reading(a)}</span>
      {/if}
    {/each}
  {/each}
</div>

<!-- The questions, in place: the reading of an ambiguity, or which exercise a name is. -->
{#each block.members as m (m.key)}
  {#each m.ambs.filter(a => a.state === 'pending') as a (a.key)}
    <NoteAsks {m} {a} {library} {text} {unit} on:reading={fwd('reading')} />
  {/each}
  {#if m.role === 'main' && !m.pick && m.status !== 'skip' && shown === m.key}
    <NoteAsks {m} {library} {text} {unit} on:pick={fwd('pick')} on:create={fwd('create')} on:skip={fwd('skip')} />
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
  button.chip { cursor:pointer; min-height:36px; font:inherit; font-size:13px; font-weight:700; }
</style>
