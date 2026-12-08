<script>
  /**
   * NoteBlock: the current step of a pasted workout (Q5 B), one line per
   * exercise: a status dot, the name, and "4 × 6 @ 50 kg"; holds, drops and
   * changes sit indented under their exercise with the text they came from.
   * Every open item is asked in place, under its line: an unknown name, a
   * guessed name, an open reading (Q4 A: on a paste a guess is confirmed
   * before the block goes in). The step's Add and Skip are the tab's footer.
   */
  import { createEventDispatcher } from 'svelte';
  import { _ } from 'svelte-i18n';
  import { blockOpen, blockSets, segSummary } from '../../lib/note-plan.js';
  import { askId } from '../../lib/note-labels.js';
  import { equipmentLabel } from '../../lib/exercise-labels.js';
  import NoteAsks from './NoteAsks.svelte';

  /** nudge: the key of the open item the footer's Resolve pointed at. */
  export let block, n = 1, count = 1, library, text, unit = 'kg', nudge = null;
  const dispatch = createEventDispatcher();

  $: mains = block.members.filter(m => m.role === 'main');
  $: multi = mains.length > 1;
  $: open = blockOpen(block);
  $: asks = (m) => open.filter(o => o.m === m);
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
  const fwd = (type) => (e) => dispatch(type, e.detail);
</script>

<section class="card" aria-labelledby="{uid}-h">
  <header>
    <h4 id="{uid}-h"><span class="material-symbols-rounded" aria-hidden="true">{icon}</span>{kind}</h4>
    <span class="count">{$_('note_tab.block_n', { values: { n, count } })}</span>
  </header>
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
    {#each asks(m) as o (o.key)}
      <NoteAsks id={askId(o.key)} m={o.m} a={o.a || null} {library} {text} {unit} confirm nudge={nudge === o.key}
        on:reading={fwd('reading')} on:pick={fwd('pick')} on:create={fwd('create')} on:skip={fwd('skip')} />
    {/each}
  {/each}
</section>

<style>
  .card { padding:8px 12px 12px; border:1px solid color-mix(in srgb, var(--accent) 50%, var(--border)); border-radius:var(--radius-lg); background:var(--surface-1); display:flex; flex-direction:column; gap:6px; flex:none; }
  header { display:flex; align-items:center; justify-content:space-between; gap:8px; min-height:32px; }
  h4 { display:inline-flex; align-items:center; gap:4px; margin:0; font-size:11px; font-weight:800; letter-spacing:.08em; text-transform:uppercase; color:var(--accent-ink); }
  h4 .material-symbols-rounded { font-size:16px; }
  .count { font-size:12px; font-weight:700; color:var(--text-3); }
  .m { display:flex; align-items:center; gap:10px; min-height:44px; padding:2px 0; }
  .m ~ .m { border-top:1px solid var(--border); padding-top:6px; }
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
  .card :global(.ask) { margin-left:20px; }
</style>
