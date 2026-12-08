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
  import { buildPlan, planToEntries, blockReady, nameKey, withAlias } from '../../lib/note-plan.js';
  import { exerciseAliases, noteDialect } from '../../stores/settings.js';
  import NoteChips from './NoteChips.svelte';
  import ExerciseEditor from './ExerciseEditor.svelte';

  export let library, unit = 'kg', initialText = '';
  const dispatch = createEventDispatcher();
  let text = initialText, field, choices = {}, nudge = false;
  let creatorOpen = false, creatorFor = null, announce = '', timer;

  onMount(() => { field?.focus(); field?.setSelectionRange(text.length, text.length); return () => clearTimeout(timer); });

  $: plan = text.trim() ? buildPlan(text, { mode: 'line', library, aliases: $exerciseAliases, dialect: $noteDialect, unit, choices }) : null;
  $: block = plan?.blocks[0] || null;
  $: ready = !!block && blockReady(block);
  $: speak(block);
  function speak(b) {
    clearTimeout(timer);
    timer = setTimeout(() => {
      announce = b ? b.members.filter(m => m.role === 'main').map(m => m.pick?.name || m.nameText).filter(Boolean).join(', ')
        + (plan.pending.length ? ' · ' + $_('note_tab.n_problems', { values: { n: plan.pending.length } }) : '') : '';
    }, 450);
  }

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
    if (!ready) { nudge = true; setTimeout(() => nudge = false, 1200); return; }
    dispatch('add', planToEntries(plan, { unit }));
    text = ''; choices = {};
    field?.focus();
  }
  function keydown(e) {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); add(); }
  }
</script>

<div class="note">
  <textarea bind:this={field} bind:value={text} rows="2" enterkeyhint="done" autocomplete="off" autocapitalize="sentences" spellcheck="false"
    aria-label={$_('exercise_picker.notes')} placeholder={$_('note_tab.placeholder')} on:keydown={keydown}></textarea>
  <div class="live" aria-live="polite">{announce}</div>
  {#if block}
    <NoteChips {block} {library} {text} {unit}
      on:pick={e => chosen(e.detail.member, e.detail.row)}
      on:reading={e => choices = { ...choices, [e.detail.key]: e.detail.reading }}
      on:skip={e => choices = { ...choices, ['skip:' + e.detail.member.key]: true }}
      on:create={e => { creatorFor = e.detail.member; creatorOpen = true; }} />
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
  {:else}
    <p class="hint">{$_('note_tab.hint')}</p>
  {/if}
  <button class="btn btn-primary add" class:nudge disabled={!block} class:unready={!!block && !ready} on:click={add}>
    <span class="material-symbols-rounded" aria-hidden="true">add_circle</span>{$_('note_tab.add')}
  </button>
  {#if nudge}<p class="warn" role="status">{$_('note_tab.resolve_first')}</p>{/if}
</div>
<ExerciseEditor bind:open={creatorOpen} prefillName={creatorFor?.nameText || ''} on:saved={created} />

<style>
  .note { display:flex; flex-direction:column; gap:10px; overflow-y:auto; min-height:0; flex:1; }
  textarea { flex:none; min-height:64px; resize:none; box-sizing:border-box; padding:10px 12px; font:inherit; font-size:16px; color:var(--text-1); background:var(--surface-2); border:1px solid var(--border); border-radius:var(--radius-md); }
  textarea:focus { outline:0; border-color:var(--accent); }
  .hint { color:var(--text-2); font-size:13px; margin:0; }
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
