<script>
  /**
   * ReviewSheet: the "Check" chip's sheet. An entry added from a note while a
   * question was still open (an amber guess) asks it again here, with the
   * answer it went in with marked. Choosing another answer re-plans the entry
   * (sets already done stay); "Looks right" closes the questions as they are.
   */
  import { createEventDispatcher } from 'svelte';
  import { _ } from 'svelte-i18n';
  import Sheet from '../ui/Sheet.svelte';
  import { readingLabel, questionLabel } from '../../lib/note-labels.js';

  export let entry = null, unit = 'kg';
  const dispatch = createEventDispatcher();
  $: open = !!entry?.review?.asks?.length;
  $: asks = entry?.review?.asks || [];
  $: unitLabel = unit === 'lbs' ? 'lb' : 'kg';

  $: q = (ask) => ask.kind === 'name'
    ? $_('note_tab.q_name', { values: { name: ask.text } })
    : questionLabel($_, ask.kind, ask.text);
  $: label = (ask, o) => ask.kind === 'name' ? o.name : readingLabel($_, o.id, ask.numbers || [], unit, o.label);
  // What an answer makes of the entry: "4 × 8 @ 15 kg", "4 × 0:30", "3 × 10 RPE 8 · 60 s".
  const clock = (sec) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
  // Notes are shown only where the answers differ on them (24" as inches is a note, as seconds it is not).
  function shape(o, ask) {
    const sets = (o.sets || []).filter(s => !s.warmup && !s.drop);
    if (!sets.length) return '';
    const s = sets[0];
    const reps = s.reps ? s.reps : s.duration_sec ? clock(s.duration_sec) : '';
    const load = s.weight ? ` @ ${s.weight} ${unitLabel}` : '';
    const rpe = s.rpe != null ? ` RPE ${s.rpe}` : '';
    const differ = new Set((ask.options || []).map(x => x.notes || '')).size > 1;
    const note = differ && o.notes ? ` · ${o.notes}` : '';
    return (reps ? `${sets.length} × ${reps}${load}` : $_('note_review.n_sets', { values: { n: sets.length } })) + rpe + note;
  }
</script>

<Sheet {open} title={$_('note_review.title')} on:close={() => dispatch('close')}>
  {#if entry}
    <div class="review">
      <p class="from">
        <span class="material-symbols-rounded" aria-hidden="true">edit_note</span>
        <span>{$_('note_review.from_note')}</span><code>{entry.review?.text || ''}</code>
      </p>
      {#each asks as ask, i (ask.kind + ':' + ask.text)}
        <div class="ask" role="group" aria-label={q(ask)}>
          <p class="q"><span class="material-symbols-rounded" aria-hidden="true">help</span>{q(ask)}</p>
          <div class="opts">
            {#each ask.options || [] as o (o.id)}
              {@const cur = String(o.id) === String(ask.chosen)}
              <button class="opt" class:cur aria-pressed={cur} on:click={() => dispatch('answer', { askIndex: i, optionId: o.id, keep: cur })}>
                <span class="o-label">{label(ask, o)}</span>
                {#if ask.kind !== 'name' && ask.kind !== 'grouping' && shape(o, ask)}<small>{shape(o, ask)}</small>{/if}
                {#if cur}<small class="now">{$_('note_review.current')}</small>{/if}
              </button>
            {/each}
          </div>
        </div>
      {/each}
      <button class="btn btn-primary ok" on:click={() => dispatch('dismiss')}>
        <span class="material-symbols-rounded" aria-hidden="true">check</span>{$_('note_review.looks_right')}
      </button>
    </div>
  {/if}
</Sheet>

<style>
  .review { display:flex; flex-direction:column; gap:12px; padding:4px 0 8px; }
  .from { display:flex; align-items:center; flex-wrap:wrap; gap:6px; margin:0; font-size:13px; color:var(--text-2); }
  .from .material-symbols-rounded { font-size:18px; }
  code { font-family:ui-monospace, monospace; font-size:12.5px; color:var(--text-1); background:var(--surface-2); padding:2px 6px; border-radius:var(--radius-xs); overflow-wrap:anywhere; }
  .ask { padding:10px 12px; border-radius:var(--radius-md); background:color-mix(in srgb, var(--warning) 10%, var(--surface-1)); border:1px solid color-mix(in srgb, var(--warning) 40%, transparent); }
  .q { display:flex; align-items:flex-start; gap:6px; margin:0; font-weight:700; font-size:14px; color:var(--text-1); }
  .q .material-symbols-rounded { font-size:18px; color:var(--warning-text); }
  .opts { display:flex; flex-direction:column; gap:6px; margin-top:8px; }
  .opt { display:flex; align-items:center; flex-wrap:wrap; gap:4px 8px; min-height:48px; padding:6px 14px; text-align:left; border-radius:var(--radius-md); border:1px solid var(--border); background:var(--surface-2); color:var(--text-1); font:inherit; font-size:14px; font-weight:600; cursor:pointer; }
  .opt.cur { border-color:var(--warning); box-shadow:inset 0 0 0 1px var(--warning); }
  .o-label { flex:1 1 auto; }
  .opt small { color:var(--text-2); font-weight:500; font-size:12.5px; font-variant-numeric:tabular-nums; }
  .opt small.now { color:var(--warning-text); font-weight:700; }
  .ok { min-height:48px; display:inline-flex; align-items:center; justify-content:center; gap:6px; }
</style>
