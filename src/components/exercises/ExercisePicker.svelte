<script>
  import { createEventDispatcher, onMount } from 'svelte';
  import { _, locale } from 'svelte-i18n';
  import { LtApi } from '../../lib/api.js';
  import { isNative } from '../../lib/platform.js';
  import { favoriteExercises, weightUnit } from '../../stores/settings.js';
  import { normalizeEquipment, sortByBucket } from '../../lib/equipment.js';
  import { foldText } from '../../lib/search-text.js';
  import { nameKey, pickerLibrary, recentExercises, searchLibrary } from '../../lib/picker-library.js';
  import { categoryLabel, equipmentLabel } from '../../lib/exercise-labels.js';
  import { wideContent } from '../../lib/wide.js';
  import { exerciseWeightPr } from '../../lib/history-set.js';
  import { CATEGORIES } from '../../lib/workout.js';
  import ExerciseInfoSheet from './ExerciseInfoSheet.svelte';
  import ExerciseInfo from './ExerciseInfo.svelte';
  import ExerciseEditor from './ExerciseEditor.svelte';
  import PickerRow from './PickerRow.svelte';
  import NoteTab from './NoteTab.svelte';

  // notes: false hides the Note tab (replace and add-to-superset take exactly one exercise).
  // removePlanned(uuids): the host takes back rows the Note tab added (its Undo toast).
  export let templateId = null, programEntries = [], initialText = '', notes = true, removePlanned = null;
  const dispatch = createEventDispatcher();
  let tab = initialText && notes ? 'notes' : 'find';
  let exercises = [], workouts = [], templateEntries = [], loading = true;
  let search = '', category = '', equipment = '', limit = 50;
  let creatorOpen = false, creatorPrefill = '', detailsOpen = false, selected = null, history = [];
  let flashes = new Map();

  onMount(() => {
    let keep;
    LtApi.getExercises({view:'picker',locale:$locale}).then(rows => {
      exercises = rows;
      if (!isNative) keep = setTimeout(() => LtApi.keepLibraryOffline(), 2000);
    }).finally(() => loading = false).catch(() => {});
    LtApi.getRecentWorkouts().then(rows => workouts = rows).catch(() => {});
    if (templateId) LtApi.getTemplate(templateId).then(t => templateEntries = t.exercises || []).catch(() => {});
    return () => { clearTimeout(keep); flashes.forEach(clearTimeout); };
  });

  const activate = (value) => tab = value;
  function planAdded(e) {
    for (const entry of e.detail) {
      const row = library.byId.get(String(entry.exercise_id));
      if (!row) continue;
      clearTimeout(flashes.get(row.id));
      flashes.set(row.id, setTimeout(() => { flashes.delete(row.id); flashes = flashes; }, 1400));
    }
    flashes = flashes;
    dispatch('addplan', e.detail);
  }
  function select(ex) {
    clearTimeout(flashes.get(ex.id));
    flashes.set(ex.id, setTimeout(() => { flashes.delete(ex.id); flashes = flashes; }, 1400));
    flashes = flashes;
    dispatch('select', ex);
  }
  // List rows are lean: the details (instructions, muscles, media credits)
  // load when asked for, shown under the name the list shows.
  let detailOf = 0;
  async function details(ex) {
    const ask = ++detailOf;
    selected = ex;
    LtApi.getExercise(ex.id).then(full => { if (ask === detailOf && full) selected = { ...full, name: ex.name, ids: ex.ids }; }).catch(() => {});
    if (!$wideContent) { detailsOpen = true; return; }
    history = [];
    const rows = await LtApi.getWorkoutHistory(ex.id).catch(() => []);
    if (ask === detailOf) history = rows;
  }
  function saved(event) {
    exercises = [...exercises, event.detail];
    select(event.detail);
  }
  const fallbackLabel = Object.fromEntries(CATEGORIES.map(c => [c.id, c.label]));
  $: categoryName = id => categoryLabel($_, id) === id ? fallbackLabel[id] || id : categoryLabel($_, id);
  // A row named exactly like the search has that name among its search names: test that first, it is cheap.
  $: searchKey = nameKey(search);
  $: canCreate = search.trim() && !filtered.some(ex => ex.searchNames.has(searchKey) && foldText(ex.name) === foldText(search).trim());
  $: library = pickerLibrary(exercises);
  $: recent = recentExercises(library, workouts, $weightUnit, $locale);
  $: favorites = [...new Set(($favoriteExercises || []).map(id => library.byId.get(String(id))).filter(Boolean))];
  $: program = [...new Set((templateEntries.length ? templateEntries : programEntries).map(e => library.byId.get(String(e.exercise_id))).filter(Boolean))];
  $: categories = [...new Set(library.rows.map(e => e.category).filter(Boolean))].sort();
  $: categoryRows = library.rows.filter(e => !category || e.category === category);
  $: equipmentOptions = [...new Set(categoryRows.flatMap(e => (e.equipment || []).map(normalizeEquipment)).filter(Boolean))].sort(sortByBucket);
  $: filtered = search.trim() ? searchLibrary(library.rows, search) : categoryRows.filter(e => !equipment || e.equipment?.some(eq => normalizeEquipment(eq) === equipment));
  $: { filtered; limit = 50; }
  // A new search starts at its best match, not wherever the browse list was scrolled to.
  let resultsEl;
  $: if (resultsEl) { search; resultsEl.scrollTop = 0; }
  $: favoriteIds = new Set(favorites.map(f => f.id));
  $: pr = exerciseWeightPr(history, $weightUnit, (v,u) => $_('exercise_info.e1rm', {values:{value:v,unit:u}}));
</script>

<div class="picker">
  {#if notes}
  <div class="tabs">
    {#each ['find','notes'] as mode}
      <button aria-pressed={tab === mode} on:click={() => activate(mode)}>
        <span class="material-symbols-rounded" aria-hidden="true">{mode === 'find' ? 'search' : 'edit_note'}</span>{mode === 'find' ? $_('exercise_picker.find') : $_('exercise_picker.notes')}
      </button>
    {/each}
  </div>
  {/if}
  {#if tab === 'find' || !notes}
    <label class="field"><span class="material-symbols-rounded" aria-hidden="true">search</span>
      <input type="search" bind:value={search} aria-label={$_('exercise_picker.find')} placeholder={$_('exercises_page.search_placeholder')} />
    </label>
    <div class="body">
      <div class="results" bind:this={resultsEl}>
        {#if !search.trim()}
          {#each [[$_('exercise_picker.recent'), [...recent.keys()]], [$_('exercise_picker.favorites'), favorites], [$_('exercise_picker.program'), program]] as [heading, rows]}
            {#if rows.length}
              <h4>{heading}</h4>
              {#each rows as exercise (exercise.id)}
                <PickerRow {exercise} {select} {details} added={flashes.has(exercise.id)} subtitle={recent.get(exercise) || ''} favorite={favoriteIds.has(exercise.id)} />
              {/each}
            {/if}
          {/each}
        {/if}
        <h4>{$_(search.trim() ? 'exercise_picker.results' : 'exercise_picker.library')} <span>{filtered.length}</span></h4>
        {#if !search.trim()}
          {#each [[categories, category], [equipmentOptions, equipment]] as [options, chosen], index}
            {#if options.length}
              <div class="chips">
                {#each ['', ...options] as option}
                  <button aria-pressed={chosen === option} on:click={() => { if (!index) { category = option; equipment = ''; } else equipment = option; }}>
                    {!option ? $_('exercise_picker.all') : index ? equipmentLabel($_, option) : categoryName(option)}
                  </button>
                {/each}
              </div>
            {/if}
          {/each}
        {/if}
        {#if canCreate && !loading}
          <button class="btn btn-ghost" on:click={() => { creatorPrefill = search.trim(); creatorOpen = true; }}>{$_('exercise_picker.create',{values:{name:search.trim()}})}</button>
        {/if}
        {#if loading}<p>{$_('common.loading')}</p>{:else if !filtered.length}<p class="empty">{$_('exercise_picker.no_match')}</p>{/if}
        <!-- Unkeyed on purpose: each keystroke reuses the rows and rewrites their text instead of rebuilding 50 of them. -->
        {#each filtered.slice(0,limit) as exercise}
          <PickerRow {exercise} {select} {details} added={flashes.has(exercise.id)} favorite={favoriteIds.has(exercise.id)} />
        {/each}
        {#if filtered.length > limit}
          <button class="btn btn-ghost" on:click={() => limit += 50}>{$_('exercise_picker.more')}</button>
        {/if}
      </div>
      {#if $wideContent && selected}
        <aside><h3>{selected.name}</h3><ExerciseInfo picker exercise={selected} {history} {pr} />
          <button class="btn btn-primary" on:click={() => select(selected)}>{$_('exercise_info.add_this')}</button>
        </aside>
      {/if}
    </div>
  {:else}
    <NoteTab {library} unit={$weightUnit === 'kg' ? 'kg' : 'lbs'} {initialText} remove={removePlanned} on:add={planAdded} on:done on:created={e => exercises = [...exercises, e.detail]} />
  {/if}
</div>
<ExerciseInfoSheet bind:open={detailsOpen} exercise={selected} showAddButton on:add={e => select(e.detail)} />
<ExerciseEditor bind:open={creatorOpen} prefillName={creatorPrefill} on:saved={saved} />

<style>
  .picker { height:100%; min-height:0; display:flex; flex-direction:column; gap:8px; }
  .tabs,.field { display:flex; align-items:center; background:var(--surface-2); border-radius:var(--radius-md); flex:none; }
  .tabs { gap:4px; padding:3px; }
  .tabs button { flex:1; display:flex; align-items:center; justify-content:center; gap:6px; height:40px; border:0; background:transparent; color:var(--text-2); border-radius:var(--radius-sm); font-weight:700; }
  .tabs button[aria-pressed=true] { color:var(--text-1); background:var(--surface-3); box-shadow:var(--shadow-md); }
  .tabs span { font-size:18px; }
  .field { padding:0 12px; border:1px solid var(--border); gap:8px; color:var(--text-2); }
  .field:focus-within { border-color:var(--accent); }
  input { font:inherit; font-size:16px; color:var(--text-1); }
  input { min-width:0; flex:1; height:46px; background:transparent; border:0; outline:0; }
  .body { display:flex; flex:1; min-height:0; gap:16px; }
  .results,aside { flex:1; min-width:0; overflow-y:auto; overscroll-behavior:contain; }
  h4 { display:flex; align-items:center; justify-content:space-between; margin:13px 0 7px; color:var(--text-2); text-transform:uppercase; font-size:12px; letter-spacing:.08em; }
  .chips { display:flex; gap:6px; overflow-x:auto; scrollbar-width:none; padding-bottom:7px; }
  .chips button { flex:none; min-height:36px; border-radius:var(--radius-full); padding:0 13px; border:1px solid var(--border); color:var(--text-2); background:var(--surface-2); }
  .chips button[aria-pressed=true] { color:var(--accent-ink); background:var(--accent-dim); border-color:var(--accent); }
</style>
