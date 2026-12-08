<script>
  /**
   * NoteTab: type or paste a workout. One line is read live into chips under
   * the field; Enter adds the exercise with its plan (sets not done, raw
   * targets kept, unknown reps blank). A pasted workout is shown block by
   * block (Q5 B), each added or skipped on its own. A guess (an amber name or
   * reading) goes in as shown and is flagged for a check in the diary; an
   * unknown name holds its block until it is settled. Names resolve against the user's
   * aliases, then the library; a name the user picks is remembered as an
   * alias, and a shorthand answered once (asap, b.c, doppia) is remembered
   * as the user's dialect. Parsing is offline.
   */
  import { createEventDispatcher, onMount, tick } from 'svelte';
  import { _ } from 'svelte-i18n';
  import { buildPlan, planToEntries, blockAddable, nameKey, withAlias, ambNumbers } from '../../lib/note-plan.js';
  import { dialectLabel, readingLabel } from '../../lib/note-labels.js';
  import { exerciseAliases, noteDialect } from '../../stores/settings.js';
  import { showToast } from '../../stores/toast.js';
  import NoteChips from './NoteChips.svelte';
  import NoteBlock from './NoteBlock.svelte';
  import ExerciseEditor from './ExerciseEditor.svelte';

  /** remove(uuids): takes back rows this tab added (the Undo of a line added on a guess); it outlives the sheet. */
  export let library, unit = 'kg', initialText = '', remove = null;
  const dispatch = createEventDispatcher();
  let text = initialText, field, root, choices = {}, nudge = false;
  let creatorOpen = false, creatorFor = null, creatorAt = null, announce = '', timer;
  // Pasted blocks are added or skipped one at a time (never all at once): by block text, so an edit elsewhere keeps the answers.
  let handled = {};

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
  const cardEl = (i) => root?.querySelectorAll('section.card')[i] || null;
  /** Keeps focus in the sheet when the control that had it goes away (an answered question, an added block). */
  async function settle(i, next = false) {
    await tick();
    const a = document.activeElement;
    if (!next && a && a !== document.body && root?.contains(a)) return;
    let target = null;
    if (next) {
      const open = cards.map((c, j) => j).filter(j => !handled[cards[j].key]);
      const j = open.find(j => j > i) ?? open[0];
      target = j != null ? cardEl(j)?.querySelector('footer .btn-primary') : root?.querySelector('button.add');
    } else if (i != null) {
      target = cardEl(i)?.querySelector('.attn .chip, footer .btn-primary');
    }
    (target || field)?.focus();
  }
  function addBlock(c, i) {
    if (!blockAddable(c.b)) {
      nudge = c.key; setTimeout(() => nudge = false, 2400);
      cardEl(i)?.querySelector('.ask button, .attn .chip')?.focus();
      return;
    }
    dispatch('add', planToEntries(plan, { unit, blockIndexes: [c.b.index] }));
    handled = { ...handled, [c.key]: 'added' };
    settle(i, true);
  }
  function skipBlock(c, i) { handled = { ...handled, [c.key]: 'skipped' }; settle(i, true); }
  function finish() { text = ''; choices = {}; handled = {}; field?.focus(); }
  function answer(change, i = null) { choices = { ...choices, ...change }; settle(i); }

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
    settle(creatorAt);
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
    {#each cards as c, i (c.key)}
      <NoteBlock block={c.b} n={i + 1} count={cards.length} {library} {text} {unit} state={handled[c.key] || null} nudge={nudge === c.key}
        on:pick={e => { chosen(e.detail.member, e.detail.row); settle(i); }}
        on:reading={e => answer({ [e.detail.key]: e.detail.reading }, i)}
        on:skip={e => answer({ ['skip:' + e.detail.member.key]: true }, i)}
        on:create={e => { creatorFor = e.detail.member; creatorAt = i; creatorOpen = true; }}
        on:add={() => addBlock(c, i)} on:skipblock={() => skipBlock(c, i)} />
    {/each}
    {#if plan.unparsed.length}
      <p class="hint">{$_('note_tab.unparsed')} {plan.unparsed.map(u => u.text.trim()).filter(Boolean).join(' · ')}</p>
    {/if}
    {#if allHandled}
      <button class="btn btn-primary add" on:click={finish}>{$_('note_tab.finish')}</button>
    {/if}
  {:else if block}
    <NoteChips {block} {library} {text} {unit}
      on:pick={e => { chosen(e.detail.member, e.detail.row); settle(); }}
      on:reading={e => answer({ [e.detail.key]: e.detail.reading })}
      on:skip={e => answer({ ['skip:' + e.detail.member.key]: true })}
      on:create={e => { creatorFor = e.detail.member; creatorAt = null; creatorOpen = true; }} />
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
</style>
