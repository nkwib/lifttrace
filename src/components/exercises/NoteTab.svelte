<script>
  /**
   * NoteTab: type or paste a workout. One line is read live into chips under
   * the field; Enter adds the exercise with its plan (sets not done, raw
   * targets kept, unknown reps blank). On one line a guess (an amber name or
   * reading) goes in as shown, a toast says so with Undo, and the entry is
   * flagged for a check in the diary; an unknown name holds the Add (Q4 A).
   * A pasted workout is a stepper (Q5 B): one block at a time, with progress
   * dots; each is added or skipped, and one with anything open (unknown,
   * guessed) cannot be added until it is answered in place. Nothing from a
   * paste is flagged. Names resolve against the user's
   * aliases, then the library; a name the user picks is remembered as an
   * alias, and a shorthand answered once (asap, b.c, doppia) is remembered
   * as the user's dialect. Parsing is offline.
   */
  import { createEventDispatcher, onMount, tick } from 'svelte';
  import { _, locale } from 'svelte-i18n';
  import { LtApi } from '../../lib/api.js';
  import { buildPlan, planToEntries, blockAddable, blockOpen, nameKey, withAlias, ambNumbers } from '../../lib/note-plan.js';
  import { dialectLabel, readingLabel, askId } from '../../lib/note-labels.js';
  import { exerciseAliases, noteDialect } from '../../stores/settings.js';
  import { showToast } from '../../stores/toast.js';
  import NoteChips from './NoteChips.svelte';
  import NoteBlock from './NoteBlock.svelte';
  import ExerciseEditor from './ExerciseEditor.svelte';

  /** remove(uuids): takes back rows this tab added (the Undo of a line added on a guess); it outlives the sheet. */
  export let library, unit = 'kg', initialText = '', remove = null;
  const dispatch = createEventDispatcher();
  let text = initialText, field, root, choices = {}, nudge = false;
  let creatorOpen = false, creatorFor = null, announce = '', timer, primary;
  // Pasted blocks are added or skipped one at a time (never all at once): by block text, so an edit elsewhere keeps the answers.
  let handled = {}, added = 0, pointed = null;

  let alive = true;
  onMount(() => { field?.focus(); field?.setSelectionRange(text.length, text.length); return () => { alive = false; clearTimeout(timer); }; });

  // One line is read live under the field; more than one is a pasted workout, shown as blocks.
  $: paste = /\n\s*\S/.test(text.trim());
  $: plan = text.trim() ? buildPlan(text, { mode: paste ? 'paste' : 'line', library, aliases: $exerciseAliases, dialect: $noteDialect, unit, choices }) : null;
  $: block = !paste ? plan?.blocks[0] || null : null;
  $: ready = !!block && blockAddable(block);
  $: cards = paste && plan ? plan.blocks.map((b, i) => ({ b, key: b.raw + '#' + plan.blocks.slice(0, i).filter(x => x.raw === b.raw).length })) : [];
  $: members = cards.flatMap(c => c.b.members.filter(m => m.role === 'main' && m.status !== 'skip'));
  $: counts = {
    green: members.filter(m => m.status === 'green').length,
    amber: members.filter(m => m.status === 'amber').length,
    red: members.filter(m => m.status === 'red').length,
  };
  // The step: the first block not yet added or skipped.
  $: step = cards.findIndex(c => !handled[c.key]);
  $: current = step >= 0 ? cards[step] : null;
  $: open = current ? blockOpen(current.b) : [];
  $: later = current ? cards.slice(step + 1).filter(c => !handled[c.key]) : [];
  $: speak(paste ? cards : block);
  const mainsOf = (b) => b.members.filter(m => m.role === 'main' && m.status !== 'skip').map(m => m.pick?.name || m.guess?.name || m.nameText).filter(Boolean).join(' + ');
  function speak() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!plan) { announce = ''; return; }
      const names = plan.blocks.flatMap(b => b.members.filter(m => m.role === 'main').map(m => m.pick?.name || m.nameText)).filter(Boolean).join(', ');
      announce = names + (plan.pending.length ? ' · ' + $_('note_tab.n_problems', { values: { n: plan.pending.length } }) : '');
    }, 450);
  }
  /** Keeps focus in the sheet when the control that had it goes away: the next open question, else the step's button. */
  async function settle() {
    await tick();
    const a = document.activeElement;
    if (a && a !== document.body && root?.contains(a)) return;
    const next = paste && open[0] ? root?.querySelector('#' + askId(open[0].key) + ' button') : null;
    (next || (primary?.isConnected ? primary : null) || field)?.focus();
  }
  /** Resolve N: bring the first open item into view and put focus on its first answer. */
  async function resolve() {
    const o = open[0];
    if (!o) return;
    pointed = null; await tick(); pointed = o.key;
    const el = root?.querySelector('#' + askId(o.key));
    el?.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    el?.querySelector('button, input')?.focus({ preventScroll: true });
  }
  async function stepped(c, how, entries = []) {
    handled = { ...handled, [c.key]: how };
    pointed = null;
    added += entries.filter(e => !e.linked_to).length;
    await tick();
    if (root) root.scrollTop = 0;
    announce = $_(how === 'added' ? 'note_tab.block_added' : 'note_tab.block_skipped')
      + (current ? ' · ' + $_('note_tab.block_n', { values: { n: step + 1, count: cards.length } }) + ': ' + mainsOf(current.b) : ' · ' + $_('note_tab.step_done'));
    primary?.focus();
  }
  function addBlock() {
    const c = current;
    if (!c) return;
    if (open.length) { resolve(); return; }
    // From a paste nothing is flagged: every question was answered before the block went in.
    const entries = planToEntries(plan, { unit, blockIndexes: [c.b.index], review: false });
    if (entries.length) dispatch('add', entries);
    stepped(c, entries.length ? 'added' : 'skipped', entries);
  }
  function skipBlock() { if (current) stepped(current, 'skipped'); }
  function finish() { text = ''; choices = {}; handled = {}; added = 0; dispatch('done'); }
  function answer(change) { choices = { ...choices, ...change }; settle(); }

  const learn = (token, reading) => noteDialect.update(d => ({ ...d, [token]: reading }));

  function chosen(member, row) {
    choices = { ...choices, [nameKey(member.nameText)]: row.id };
    exerciseAliases.update(a => withAlias(a, row.id, member.nameText));
    // The local setting also serves older servers and immediate offline reads.
    LtApi.addExerciseAlias(row.id,member.nameText,$locale).catch(() => {});

  }
  function created(e) {
    const ex = e.detail;
    dispatch('created', ex);
    if (creatorFor) chosen(creatorFor, ex);
    creatorFor = null;
    settle();
  }

  // What Add takes for granted on one line: an amber name's best candidate, an open reading's suggestion.
  function assumptions(b) {
    const out = [];
    for (const m of b.members) {
      if (m.status === 'skip') continue;
      if (m.role === 'main' && !m.pick && m.guess) out.push(m.guess.name);
      for (const a of m.ambs) if (a.state === 'pending') out.push(readingLabel($_, a.reading, ambNumbers(a.amb, text), unit));
    }
    return out;
  }
  function add() {
    if (!block) return;
    if (!ready) { nudge = 'line'; setTimeout(() => nudge = false, 1200); return; }
    const entries = planToEntries(plan, { unit });
    const assumed = assumptions(block);
    const before = { text, choices };
    dispatch('add', entries);
    text = ''; choices = {};
    field?.focus();
    if (!assumed.length) return;
    // The entry carries the Check chip; the toast says what was assumed, and Undo takes the line back.
    let undone = false;
    showToast($_('note_tab.assumed', { values: { what: assumed.join(', ') } }), 6000, 'default', {
      label: $_('common.undo'),
      onClick: () => {
        if (undone) return;
        undone = true;
        remove?.(entries.map(e => e.uuid));
        if (alive && !text.trim()) { text = before.text; choices = before.choices; tick().then(() => field?.focus()); }
      },
    });
  }
  function keydown(e) {
    // One line: Enter adds it. A pasted workout has its own Add per block, so Enter is a new line there.
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !paste) { e.preventDefault(); add(); }
  }
</script>

<div class="note" bind:this={root}>
  <textarea bind:this={field} bind:value={text} rows="2" enterkeyhint="done" autocomplete="off" autocapitalize="sentences" spellcheck="false"
    aria-label={$_('exercise_picker.notes')} placeholder={$_('note_tab.placeholder')} on:keydown={keydown}></textarea>
  <div class="live" aria-live="polite">{announce}</div>
  {#if plan?.dialectAsks.length}
    {#each plan.dialectAsks as d (d.token)}
      {@const q = d.token === 'last set' ? $_('note_tab.dialect_q_last', { values: { text: d.text } }) : $_('note_tab.dialect_q', { values: { text: d.text } })}
      <div class="ask" role="group" aria-label={q}>
        <p><span class="material-symbols-rounded" aria-hidden="true">help</span>{q}</p>
        <small>{$_('note_tab.dialect_sub')}</small>
        <div class="opts">
          {#each d.readings as r (r.id)}
            <button class="opt" class:sug={r.id === d.suggested} on:click={() => learn(d.token, r.id)}>{dialectLabel($_, r.id, r.label)}</button>
          {/each}
        </div>
      </div>
    {/each}
  {/if}
  {#if paste && plan}
    <div class="summary" role="group" aria-label={$_('note_tab.chips_label')}>
      <span class="count green"><span class="material-symbols-rounded" aria-hidden="true">check</span>{counts.green}<span class="sr-only">{$_('note_tab.st_ok')}</span></span>
      {#if counts.amber}<span class="count amber"><span class="material-symbols-rounded" aria-hidden="true">help</span>{counts.amber}<span class="sr-only">{$_('note_tab.st_check')}</span></span>{/if}
      {#if counts.red}<span class="count red"><span class="material-symbols-rounded" aria-hidden="true">warning</span>{counts.red}<span class="sr-only">{$_('note_tab.st_unknown')}</span></span>{/if}
      <span class="hint">{$_('note_tab.n_blocks', { values: { n: cards.length } })}</span>
      {#if plan.title}<span class="hint title">{plan.title}</span>{/if}
    </div>
    {#if current}
      <div class="stepper" aria-hidden="true">
        {#each cards as c (c.key)}<i class={handled[c.key] || (c === current ? 'cur' : '')}></i>{/each}
      </div>
      {#key current.key}
        <NoteBlock block={current.b} n={step + 1} count={cards.length} {library} {text} {unit} nudge={pointed}
          on:pick={e => { chosen(e.detail.member, e.detail.row); settle(); }}
          on:reading={e => answer({ [e.detail.key]: e.detail.reading })}
          on:skip={e => answer({ ['skip:' + e.detail.member.key]: true })}
          on:create={e => { creatorFor = e.detail.member; creatorOpen = true; }} />
      {/key}
      {#if later.length}
        <ul class="later" aria-label={$_('note_tab.later')}>
          {#each later as c (c.key)}<li>{mainsOf(c.b)}</li>{/each}
        </ul>
      {/if}
    {:else}
      <div class="step-done">
        <span class="material-symbols-rounded" aria-hidden="true">check_circle</span>
        <p>{$_('note_tab.step_done')}</p>
      </div>
    {/if}
    {#if plan.unparsed.length}
      <p class="hint">{$_('note_tab.unparsed')} {plan.unparsed.map(u => u.text.trim()).filter(Boolean).join(' · ')}</p>
    {/if}
    <div class="foot">
      {#if added}
        <span class="added"><span class="material-symbols-rounded" aria-hidden="true">check</span>{$_('note_tab.n_added', { values: { n: added } })}</span>
      {/if}
      <!-- On a narrow screen the buttons take a line of their own, under the counter. -->
      <div class="acts">
        {#if current}
          <button class="btn btn-ghost" on:click={skipBlock}><span class="material-symbols-rounded" aria-hidden="true">skip_next</span>{$_('note_tab.skip_block')}</button>
          <button class="btn btn-primary" class:warn={open.length} bind:this={primary} on:click={addBlock}>
            <span class="material-symbols-rounded" aria-hidden="true">{open.length ? 'warning' : 'add'}</span>{open.length ? $_('note_tab.resolve_n', { values: { n: open.length } }) : $_('note_tab.add_block')}
          </button>
        {:else}
          <button class="btn btn-primary" bind:this={primary} on:click={finish}>{$_('note_tab.all_done')}</button>
        {/if}
      </div>
    </div>
  {:else if block}
    <NoteChips {block} {library} {text} {unit}
      on:pick={e => { chosen(e.detail.member, e.detail.row); settle(); }}
      on:reading={e => answer({ [e.detail.key]: e.detail.reading })}
      on:skip={e => answer({ ['skip:' + e.detail.member.key]: true })}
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
  .live { position:absolute; width:1px; height:1px; overflow:hidden; clip:rect(0 0 0 0); }
  .ask { padding:10px 12px; border-radius:var(--radius-md); background:color-mix(in srgb, var(--warning) 10%, var(--surface-1)); border:1px solid color-mix(in srgb, var(--warning) 40%, transparent); }
  .ask p { display:flex; align-items:flex-start; gap:6px; margin:0 0 2px; font-weight:700; font-size:14px; }
  .ask p .material-symbols-rounded { font-size:18px; color:var(--warning-text); }
  .ask small { display:block; margin-left:24px; color:var(--text-2); font-size:12.5px; }
  .opts { display:flex; flex-wrap:wrap; gap:6px; margin-top:8px; }
  .opt { min-height:44px; padding:0 14px; border-radius:var(--radius-full); border:1px solid var(--border); background:var(--surface-2); color:var(--text-1); font:inherit; font-size:14px; font-weight:600; cursor:pointer; }
  .opt.sug { border-color:var(--warning); }
  .add { min-height:48px; margin-top:auto; }
  .add.unready { opacity:.7; }
  .nudge { outline:2px solid var(--warning); }
  .warn { margin:0; color:var(--warning-text); font-size:13px; }
  .stepper { display:flex; gap:4px; flex:none; }
  .stepper i { flex:1; height:4px; border-radius:2px; background:var(--surface-3, var(--border)); }
  .stepper i.added { background:var(--success); }
  .stepper i.skipped { background:var(--text-3); }
  .stepper i.cur { background:var(--accent); }
  .later { display:flex; flex-direction:column; gap:4px; margin:0; padding:0; list-style:none; }
  .later li { padding:6px 10px; font-size:12.5px; color:var(--text-3); border:1px dashed var(--border); border-radius:var(--radius-sm, 6px); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .step-done { display:flex; flex-direction:column; align-items:center; gap:4px; padding:32px 0; text-align:center; }
  .step-done .material-symbols-rounded { font-size:40px; color:var(--success-text); }
  .step-done p { margin:0; color:var(--text-2); }
  .foot { position:sticky; bottom:0; display:flex; flex-wrap:wrap; align-items:center; gap:8px; margin-top:auto; padding:10px 0 2px; background:var(--surface-1); border-top:1px solid var(--border); }
  .acts { display:flex; gap:8px; margin-left:auto; }
  .foot .btn { min-height:48px; display:inline-flex; align-items:center; gap:4px; white-space:nowrap; }
  .foot .btn .material-symbols-rounded { font-size:20px; }
  .added { flex:1 0 auto; display:inline-flex; align-items:center; gap:4px; font-size:13px; font-weight:700; color:var(--success-text); white-space:nowrap; }
  .added .material-symbols-rounded { font-size:16px; }
  .btn-primary.warn { background:var(--warning); border-color:var(--warning); color:var(--on-warning, #1a1300); }
</style>
