<script>
  /**
   * NoteTab: type or paste a workout. One line is read live into chips under
   * the field; Enter adds the exercise with its plan (sets not done, raw
   * targets kept, unknown reps blank). Names resolve against the user's
   * aliases, then the library; a name the user picks is remembered as an
   * alias, and a shorthand answered once (asap, b.c, doppia) is remembered
   * as the user's dialect. Parsing is offline.
   */
  import { createEventDispatcher, onMount } from 'svelte';
  import { _ } from 'svelte-i18n';
  import { buildPlan, planToEntries, blockReady, blockSets, nameKey, withAlias } from '../../lib/note-plan.js';
  import { exerciseAliases, noteDialect } from '../../stores/settings.js';
  import NoteChips from './NoteChips.svelte';
  import ExerciseEditor from './ExerciseEditor.svelte';

  export let library, unit = 'kg', initialText = '';
  const dispatch = createEventDispatcher();
  let text = initialText, field, choices = {}, nudge = false;
  let creatorOpen = false, creatorFor = null, announce = '', timer;
  // Pasted blocks are added or skipped one at a time (never all at once): by block text, so an edit elsewhere keeps the answers.
  let handled = {};

  onMount(() => { field?.focus(); field?.setSelectionRange(text.length, text.length); return () => clearTimeout(timer); });

  // One line is read live under the field; more than one is a pasted workout, shown as blocks.
  $: paste = /\n\s*\S/.test(text.trim());
  $: plan = text.trim() ? buildPlan(text, { mode: paste ? 'paste' : 'line', library, aliases: $exerciseAliases, dialect: $noteDialect, unit, choices }) : null;
  $: block = !paste ? plan?.blocks[0] || null : null;
  $: ready = !!block && blockReady(block);
  $: cards = paste && plan ? plan.blocks.map((b, i) => ({ b, key: b.raw + '#' + plan.blocks.slice(0, i).filter(x => x.raw === b.raw).length })) : [];
  $: members = cards.flatMap(c => c.b.members.filter(m => m.role === 'main' && m.status !== 'skip'));
  $: counts = {
    green: members.filter(m => m.status === 'green').length,
    amber: members.filter(m => m.status === 'amber').length,
    red: members.filter(m => m.status === 'red').length,
  };
  $: allHandled = cards.length > 0 && cards.every(c => handled[c.key]);
  $: speak(paste ? cards : block);
  function speak() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!plan) { announce = ''; return; }
      const names = plan.blocks.flatMap(b => b.members.filter(m => m.role === 'main').map(m => m.pick?.name || m.nameText)).filter(Boolean).join(', ');
      announce = names + (plan.pending.length ? ' · ' + $_('note_tab.n_problems', { values: { n: plan.pending.length } }) : '');
    }, 450);
  }
  function blockLabel(b) {
    if (b.kind === 'cardio') return $_('note_tab.block_cardio');
    const multi = b.members.filter(m => m.role === 'main').length > 1;
    return multi ? $_('note_tab.block_superset', { values: { n: blockSets(b) } }) : $_('note_tab.block_single', { values: { n: blockSets(b) } });
  }
  function addBlock(c) {
    if (!blockReady(c.b)) { nudge = c.key; setTimeout(() => nudge = false, 1200); return; }
    dispatch('add', planToEntries(plan, { unit, blockIndexes: [c.b.index] }));
    handled = { ...handled, [c.key]: 'added' };
  }
  const skipBlock = (c) => handled = { ...handled, [c.key]: 'skipped' };
  function finish() { text = ''; choices = {}; handled = {}; field?.focus(); }

  function dialectLabel(id, fallback) {
    switch (id) {
      case 'amrap': return $_('note_tab.d_amrap');
      case 'other': return $_('note_tab.d_other');
      case 'ez_bar': return $_('note_tab.d_ez_bar');
      case 'short_bar': return $_('note_tab.d_short_bar');
      case 'per_side': return $_('note_tab.d_per_side');
      case 'bilateral': return $_('note_tab.d_bilateral');
      case 'last_set_failure': return $_('note_tab.d_last_set_failure');
      case 'all_sets': return $_('note_tab.d_all_sets');
      default: return fallback || id;
    }
  }
  const learn = (token, reading) => noteDialect.update(d => ({ ...d, [token]: reading }));

  function chosen(member, row) {
    choices = { ...choices, [nameKey(member.nameText)]: row.id };
    exerciseAliases.update(a => withAlias(a, row.id, member.nameText));
  }
  function created(e) {
    const ex = e.detail;
    dispatch('created', ex);
    if (creatorFor) chosen(creatorFor, ex);
    creatorFor = null;
  }

  function add() {
    if (!block) return;
    if (!ready) { nudge = 'line'; setTimeout(() => nudge = false, 1200); return; }
    dispatch('add', planToEntries(plan, { unit }));
    text = ''; choices = {};
    field?.focus();
  }
  function keydown(e) {
    // One line: Enter adds it. A pasted workout has its own Add per block, so Enter is a new line there.
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !paste) { e.preventDefault(); add(); }
  }
</script>

<div class="note">
  <textarea bind:this={field} bind:value={text} rows="2" enterkeyhint="done" autocomplete="off" autocapitalize="sentences" spellcheck="false"
    aria-label={$_('exercise_picker.notes')} placeholder={$_('note_tab.placeholder')} on:keydown={keydown}></textarea>
  <div class="live" aria-live="polite">{announce}</div>
  {#if plan?.dialectAsks.length}
    {#each plan.dialectAsks as d (d.token)}
      {@const q = d.token === 'last set' ? $_('note_tab.dialect_q_last', { values: { text: d.text } }) : $_('note_tab.dialect_q', { values: { text: d.text } })}
      <div class="ask" role="group" aria-label={q}>
        <p>{q}</p>
        <small>{$_('note_tab.dialect_sub')}</small>
        <div class="opts">
          {#each d.readings as r (r.id)}
            <button class="opt" class:sug={r.id === d.suggested} on:click={() => learn(d.token, r.id)}>{dialectLabel(r.id, r.label)}</button>
          {/each}
        </div>
      </div>
    {/each}
  {/if}
  {#if paste && plan}
    <div class="summary" role="group" aria-label={$_('note_tab.chips_label')}>
      <span class="count green"><span class="material-symbols-rounded" aria-hidden="true">check</span>{counts.green}</span>
      {#if counts.amber}<span class="count amber"><span class="material-symbols-rounded" aria-hidden="true">help</span>{counts.amber}</span>{/if}
      {#if counts.red}<span class="count red"><span class="material-symbols-rounded" aria-hidden="true">warning</span>{counts.red}</span>{/if}
      <span class="hint">{$_('note_tab.n_blocks', { values: { n: cards.length } })}</span>
      {#if plan.title}<span class="hint title">{plan.title}</span>{/if}
    </div>
    {#each cards as c, i (c.key)}
      {@const state = handled[c.key]}
      <section class="card" class:handled={!!state} aria-label={$_('note_tab.block_n', { values: { n: i + 1, count: cards.length } })}>
        <header>
          <h4>{blockLabel(c.b)}</h4>
          {#if state}
            <span class="state" class:added={state === 'added'}>
              <span class="material-symbols-rounded" aria-hidden="true">{state === 'added' ? 'check_circle' : 'block'}</span>
              {state === 'added' ? $_('note_tab.block_added') : $_('note_tab.block_skipped')}
            </span>
          {/if}
        </header>
        {#if !state}
          <NoteChips block={c.b} {library} {text} {unit}
            on:pick={e => chosen(e.detail.member, e.detail.row)}
            on:reading={e => choices = { ...choices, [e.detail.key]: e.detail.reading }}
            on:skip={e => choices = { ...choices, ['skip:' + e.detail.member.key]: true }}
            on:create={e => { creatorFor = e.detail.member; creatorOpen = true; }} />
          <div class="actions">
            <button class="btn btn-ghost" on:click={() => skipBlock(c)}>{$_('note_tab.skip')}</button>
            <button class="btn btn-primary" class:unready={!blockReady(c.b)} on:click={() => addBlock(c)}>{$_('note_tab.add')}</button>
          </div>
          {#if nudge === c.key}<p class="warn" role="status">{$_('note_tab.resolve_first')}</p>{/if}
        {/if}
      </section>
    {/each}
    {#if plan.unparsed.length}
      <p class="hint">{$_('note_tab.unparsed')} {plan.unparsed.map(u => u.text.trim()).filter(Boolean).join(' · ')}</p>
    {/if}
    {#if allHandled}
      <button class="btn btn-primary add" on:click={finish}>{$_('note_tab.finish')}</button>
    {/if}
  {:else if block}
    <NoteChips {block} {library} {text} {unit}
      on:pick={e => chosen(e.detail.member, e.detail.row)}
      on:reading={e => choices = { ...choices, [e.detail.key]: e.detail.reading }}
      on:skip={e => choices = { ...choices, ['skip:' + e.detail.member.key]: true }}
      on:create={e => { creatorFor = e.detail.member; creatorOpen = true; }} />
  {:else}
    <p class="hint">{$_('note_tab.hint')}</p>
  {/if}
  {#if !paste}
    <button class="btn btn-primary add" class:nudge={nudge === 'line'} disabled={!block} class:unready={!!block && !ready} on:click={add}>
      <span class="material-symbols-rounded" aria-hidden="true">add_circle</span>{$_('note_tab.add')}
    </button>
    {#if nudge === 'line'}<p class="warn" role="status">{$_('note_tab.resolve_first')}</p>{/if}
  {/if}
</div>
<ExerciseEditor bind:open={creatorOpen} prefillName={creatorFor?.nameText || ''} on:saved={created} />

<style>
  .note { display:flex; flex-direction:column; gap:10px; overflow-y:auto; min-height:0; flex:1; }
  textarea { flex:none; min-height:64px; max-height:30vh; resize:none; box-sizing:border-box; padding:10px 12px; font:inherit; font-size:16px; color:var(--text-1); background:var(--surface-2); border:1px solid var(--border); border-radius:var(--radius-md); }
  textarea:focus { outline:0; border-color:var(--accent); }
  .hint { color:var(--text-2); font-size:13px; margin:0; }
  .summary { display:flex; align-items:center; flex-wrap:wrap; gap:6px; }
  .count { display:inline-flex; align-items:center; gap:3px; min-height:28px; padding:0 10px; border-radius:var(--radius-full); font-size:13px; font-weight:700; border:1px solid transparent; }
  .count .material-symbols-rounded { font-size:16px; }
  .count.green { color:var(--success-text); background:color-mix(in srgb, var(--success) 12%, transparent); border-color:color-mix(in srgb, var(--success) 40%, transparent); }
  .count.amber { color:var(--warning-text); background:color-mix(in srgb, var(--warning) 14%, transparent); border-color:color-mix(in srgb, var(--warning) 45%, transparent); }
  .count.red { color:var(--danger-text); background:color-mix(in srgb, var(--danger) 12%, transparent); border-color:color-mix(in srgb, var(--danger) 45%, transparent); }
  .title { font-weight:700; color:var(--text-1); }
  .card { padding:10px; border:1px solid var(--border); border-radius:var(--radius-md); background:var(--surface-1); display:flex; flex-direction:column; gap:8px; flex:none; }
  .card header { display:flex; align-items:center; justify-content:space-between; gap:8px; }
  .card h4 { margin:0; font-size:12px; letter-spacing:.06em; text-transform:uppercase; color:var(--text-2); }
  .card.handled { opacity:.75; }
  .state { display:inline-flex; align-items:center; gap:4px; font-size:13px; color:var(--text-2); }
  .state.added { color:var(--success-text); }
  .state .material-symbols-rounded { font-size:18px; }
  .actions { display:flex; gap:8px; justify-content:flex-end; }
  .actions .btn { min-height:44px; min-width:96px; }
  .live { position:absolute; width:1px; height:1px; overflow:hidden; clip:rect(0 0 0 0); }
  .ask { padding:10px; border:1px solid var(--border); background:var(--surface-2); border-radius:var(--radius-md); }
  .ask p { margin:0 0 2px; font-weight:700; font-size:14px; }
  .ask small { color:var(--text-2); }
  .opts { display:flex; flex-wrap:wrap; gap:6px; margin-top:8px; }
  .opt { min-height:44px; padding:0 14px; border-radius:var(--radius-md); border:1px solid var(--border); background:var(--surface-3); color:var(--text-1); font:inherit; font-size:14px; cursor:pointer; }
  .opt.sug { border-color:var(--accent); }
  .add { min-height:48px; margin-top:auto; }
  .add.unready { opacity:.7; }
  .nudge { outline:2px solid var(--warning); }
  .warn { margin:0; color:var(--warning-text); font-size:13px; }
</style>
