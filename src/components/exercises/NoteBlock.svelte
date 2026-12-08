<script>
  /**
   * NoteBlock: one block of a pasted workout (Q5 B), one line per exercise:
   * a status dot, the name, and "4 × 6 @ 50 kg"; holds, drops and changes sit
   * indented under their exercise with the text they came from. Only what needs
   * attention is a chip: an amber one keeps its suggested answer and goes in as
   * read (checked later from the diary), a red one (a name not found) is asked
   * right away and holds the block until it is picked, created or left out.
   */
  import { createEventDispatcher } from 'svelte';
  import { _ } from 'svelte-i18n';
  import { ambNumbers, blockAddable, blockSets, blockUnknown, segSummary } from '../../lib/note-plan.js';
  import { readingLabel } from '../../lib/note-labels.js';
  import { equipmentLabel } from '../../lib/exercise-labels.js';
  import NoteAsks from './NoteAsks.svelte';

  export let block, n = 1, count = 1, library, text, unit = 'kg', state = null, nudge = false;
  const dispatch = createEventDispatcher();
  let tapped = null;   // the chip the user opened; with none, the first unknown name is asked

  $: mains = block.members.filter(m => m.role === 'main');
  $: multi = mains.length > 1;
  $: unknown = blockUnknown(block);
  $: addable = blockAddable(block);
  $: checks = block.members.filter(m => m.status === 'amber').length;
  $: shown = tapped ?? unknown[0]?.key ?? null;
  $: kind = block.kind === 'cardio' ? $_('note_tab.block_cardio')
    : multi ? $_('note_tab.block_superset', { values: { n: blockSets(block) } })
    : $_('note_tab.block_single', { values: { n: blockSets(block) } });
  $: icon = block.kind === 'cardio' ? 'directions_run' : multi ? 'link' : 'fitness_center';
  $: uid = 'nb' + block.index;

  const nameOf = (m) => m.pick?.name || m.guess?.name || '«' + (m.nameText || m.item.raw) + '»';
  // A superset's rounds are in the header, so its lines carry the reps and load only.
  $: sum = (m) => [segSummary(m.seg, block.rounds && multi ? null : m.seg.sets, unit), m.perSide ? $_('note_tab.per_side') : '']
    .filter(Boolean).join(' · ');
  $: linked = (m) => m.role === 'hold' ? $_('note_tab.hold', { values: { s: m.seg.seconds ?? '' } })
    : m.role === 'drop' ? $_('note_tab.drop', { values: { what: segSummary(m.seg, null, unit) } })
    : [m.tails.includes('bilateral') ? $_('note_tab.bilateral') : equipmentLabel($_, m.hints.equipment), segSummary(m.seg, null, unit)].filter(Boolean).join(' · ');
  $: status = (m) => m.status === 'skip' ? $_('note_tab.st_skip') : m.status === 'red' ? $_('note_tab.st_unknown')
    : m.status === 'amber' ? $_('note_tab.st_check') : $_('note_tab.st_ok');
  $: reading = (a) => readingLabel($_, a.reading, ambNumbers(a.amb, text), unit);
  const pending = (m) => m.ambs.filter(a => a.state === 'pending');
  // '' closes the open question; null goes back to asking the first unknown name.
  const toggle = (key) => tapped = shown === key ? '' : key;
  const idOf = (key) => uid + '-' + String(key).replace(/[^a-z0-9]/gi, '_');
  const fwd = (type) => (e) => { tapped = null; dispatch(type, e.detail); };
</script>

<section class="card" class:handled={!!state} class:nudge aria-labelledby="{uid}-h">
  <header>
    <h4 id="{uid}-h"><span class="material-symbols-rounded" aria-hidden="true">{icon}</span>{kind}</h4>
    {#if state}
      <span class="state" class:added={state === 'added'}>
        <span class="material-symbols-rounded" aria-hidden="true">{state === 'added' ? 'check_circle' : 'block'}</span>
        {state === 'added' ? $_('note_tab.block_added') : $_('note_tab.block_skipped')}
      </span>
    {:else}
      <span class="count">{$_('note_tab.block_n', { values: { n, count } })}</span>
    {/if}
  </header>
  {#if state}
    <p class="done">{mains.map(nameOf).join(' + ')}</p>
  {:else}
    {#each block.members as m (m.key)}
      {#if m.role === 'main'}
        <div class="m st-{m.status}">
          <span class="dot" aria-hidden="true"></span>
          <div class="txt">
            <div class="name">{nameOf(m)}<span class="sr-only">, {status(m)}</span></div>
            <div class="sum">{sum(m)}{#if (m.pick || m.guess) && m.nameText && m.nameText.toLowerCase() !== nameOf(m).toLowerCase()}<small>{' · ' + m.nameText}</small>{/if}</div>
          </div>
        </div>
      {:else}
        <div class="linked" class:skip={m.status === 'skip'}>
          <span class="material-symbols-rounded" aria-hidden="true">{m.role === 'hold' ? 'timer' : m.role === 'drop' ? 'trending_down' : 'subdirectory_arrow_right'}</span>
          <span>{linked(m)}</span><small>{m.item.raw}</small>
        </div>
      {/if}
      {#if m.status !== 'skip' && ((m.role === 'main' && !m.pick) || pending(m).length)}
        <div class="attn">
          {#if m.role === 'main' && !m.pick}
            <button class="chip" class:red={!m.guess} aria-expanded={shown === m.key} aria-controls={idOf(m.key)}
              aria-label="{m.nameText || m.item.raw}: {m.guess ? $_('note_tab.st_check_now', { values: { now: m.guess.name } }) : $_('note_tab.st_unknown')}"
              on:click={() => toggle(m.key)}>
              <span class="material-symbols-rounded" aria-hidden="true">{m.guess ? 'help' : 'warning'}</span>{m.nameText || m.item.raw}?
            </button>
          {/if}
          {#each pending(m) as a (a.key)}
            <button class="chip" aria-expanded={shown === a.key} aria-controls={idOf(a.key)}
              aria-label="{a.amb.text}: {$_('note_tab.st_check_now', { values: { now: reading(a) } })}"
              on:click={() => toggle(a.key)}>
              <span class="material-symbols-rounded" aria-hidden="true">help</span>{a.amb.text} = {reading(a)}
            </button>
          {/each}
        </div>
      {/if}
      {#if shown === m.key && !m.pick && m.status !== 'skip'}
        <NoteAsks id={idOf(m.key)} {m} {library} {text} {unit} on:pick={fwd('pick')} on:create={fwd('create')} on:skip={fwd('skip')} />
      {/if}
      {#each pending(m) as a (a.key)}
        {#if shown === a.key}
          <NoteAsks id={idOf(a.key)} {m} {a} {library} {text} {unit} on:reading={fwd('reading')} />
        {/if}
      {/each}
    {/each}
    <footer>
      <p class="hint" class:warn={unknown.length}>
        {#if unknown.length}{$_('note_tab.resolve_unknown', { values: { n: unknown.length } })}
        {:else if checks}{$_('note_tab.check_later', { values: { n: checks } })}{/if}
      </p>
      <button class="btn btn-ghost" on:click={() => dispatch('skipblock')}>{$_('note_tab.skip')}</button>
      <button class="btn btn-primary" class:unready={!addable}
        on:click={() => dispatch('add')}>{$_('note_tab.add')}</button>
    </footer>
    {#if nudge}<p class="warn" id="{uid}-why" role="status">{$_('note_tab.resolve_first')}</p>{/if}
  {/if}
</section>

<style>
  .card { padding:8px 12px 12px; border:1px solid var(--border); border-radius:var(--radius-lg); background:var(--surface-1); display:flex; flex-direction:column; gap:6px; flex:none; }
  .card.nudge { border-color:var(--danger); }
  .card.handled { padding-bottom:8px; }
  header { display:flex; align-items:center; justify-content:space-between; gap:8px; min-height:32px; }
  h4 { display:inline-flex; align-items:center; gap:4px; margin:0; font-size:11px; font-weight:800; letter-spacing:.08em; text-transform:uppercase; color:var(--accent-ink); }
  h4 .material-symbols-rounded { font-size:16px; }
  .count { font-size:12px; font-weight:700; color:var(--text-3); }
  .state { display:inline-flex; align-items:center; gap:4px; font-size:13px; font-weight:600; color:var(--text-2); }
  .state.added { color:var(--success-text); }
  .state .material-symbols-rounded { font-size:18px; }
  .done { margin:0; font-size:13px; color:var(--text-3); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .m { display:flex; align-items:center; gap:10px; min-height:44px; padding:2px 0; }
  .m + .m, .linked + .m, .attn + .m { border-top:1px solid var(--border); padding-top:6px; }
  .dot { width:10px; height:10px; border-radius:50%; flex:none; background:var(--success); }
  .st-amber .dot { background:var(--warning); }
  .st-red .dot { background:var(--danger); }
  .st-skip .dot { background:var(--text-3); }
  .txt { flex:1; min-width:0; }
  .name { font-weight:700; font-size:15px; line-height:1.3; color:var(--text-1); overflow-wrap:anywhere; }
  .st-amber .name { color:var(--warning-text); }
  .st-red .name { color:var(--danger-text); }
  .st-skip .name { color:var(--text-3); text-decoration:line-through; }
  .sum { font-size:13px; color:var(--text-2); font-variant-numeric:tabular-nums; }
  .sum small { color:var(--text-3); font-size:12px; }
  .linked { display:flex; align-items:center; gap:6px; padding:0 0 4px 20px; font-size:13px; font-weight:600; color:var(--accent-ink-2); min-width:0; }
  .linked.skip { color:var(--text-3); text-decoration:line-through; }
  .linked .material-symbols-rounded { font-size:16px; flex:none; }
  .linked span:not(.material-symbols-rounded) { flex:none; }
  .linked small { margin-left:auto; min-width:0; color:var(--text-3); font-weight:500; font-family:ui-monospace, monospace; font-size:11px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .attn { display:flex; flex-wrap:wrap; gap:6px; padding-left:20px; }
  .chip { display:inline-flex; align-items:center; gap:4px; min-height:36px; padding:0 12px; border-radius:var(--radius-full); font:inherit; font-size:13px; font-weight:700; cursor:pointer;
    color:var(--warning-text); background:color-mix(in srgb, var(--warning) 14%, transparent); border:1px solid color-mix(in srgb, var(--warning) 45%, transparent); }
  .chip.red { color:var(--danger-text); background:color-mix(in srgb, var(--danger) 12%, transparent); border-color:color-mix(in srgb, var(--danger) 45%, transparent); }
  .chip[aria-expanded="true"] { box-shadow:inset 0 0 0 1px currentColor; }
  .chip .material-symbols-rounded { font-size:16px; }
  .card :global(.ask) { margin-left:20px; }
  footer { display:flex; align-items:center; gap:8px; margin-top:4px; }
  footer .hint { flex:1; margin:0; font-size:12.5px; color:var(--text-2); }
  footer .btn { min-height:44px; min-width:88px; }
  .hint.warn, .warn { color:var(--danger-text); }
  .warn { margin:0; font-size:13px; }
  .unready { opacity:.7; }
</style>
