import { foldText } from '../search-text.js';
import { displayMedia } from './media.js';

// Folding is the costly part and does nothing to plain ASCII, which most
// names are: skip it there (the result is the same) to keep 3,000 rows quick.
const ASCII = /^[\x00-\x7f]*$/;
export const nameKey = text => {
  const s = String(text ?? '');
  return (ASCII.test(s) ? s.toLowerCase() : foldText(s)).trim().replace(/\s+/g, ' ');
};

// The first member's values, with gaps filled from the others.
function fill(row, other) {
  row.canonical_uuid ??= other.canonical_uuid ?? null;
  if (!row.category && other.category) row.category = other.category;
  if (!row.equipment.length && other.equipment?.length) row.equipment = other.equipment;
  if (!row.img_url && !row.gif_url && (other.img_url || other.gif_url)) {
    row.img_url = other.img_url || null; row.gif_url = other.gif_url || null;
  }
}

const textOf = name => typeof name === 'string' ? name : name?.text;

/**
 * One picker row per exercise the user would call the same (owner Q6 B,
 * sources hidden): rows sharing a reviewed canonical UUID, and rows with
 * the same folded source name, which stays the rule until every duplicate
 * is reviewed. Accepts full API rows or rows this already grouped (`ids`),
 * so the server and the client can both run it. The first row in list
 * order (your own exercise, if the group has one) is the one a pick logs;
 * every member id stays addressable for history, favorites and program
 * entries.
 *
 * Lean output: only what the picker renders and searches. Details (media
 * credits, instructions, muscles) load on demand from GET /api/exercises/:id.
 *
 * Rows already grouped (lean, with `ids`) keep their group: grouped again on
 * the client they would merge by the name they show, which can be a
 * localized one two different exercises share. A row made here still joins
 * a lean row of its name. Your own exercise represents its group.
 */
export function pickerRows(exercises) {
  const byKey = new Map(), rows = [];
  for (const ex of exercises) {
    const lean = Array.isArray(ex.ids);
    const own = lean ? ['g:' + ex.ids[0]] : [ex.canonical_uuid && 'c:' + ex.canonical_uuid, 'n:' + nameKey(ex.name)].filter(Boolean);
    const keys = lean ? [...own, 'n:' + nameKey(ex.name)] : own;
    const found = [...new Set(own.map(k => byKey.get(k)).filter(Boolean))].sort((a, b) => a.at - b.at);
    let row = found[0];
    if (!row) {
      row = { ids: [], canonical_uuid: ex.canonical_uuid ?? null, names: new Set(), keys: new Set(), at: rows.length };
      represent(row, ex);
      rows.push(row);
    } else if (ex.is_global === 0 && !row.own) {
      const media = { img_url: row.img_url, gif_url: row.gif_url };
      represent(row, ex);
      if (!row.img_url && !row.gif_url) Object.assign(row, media);
    }
    // A row that bridges two groups (its canonical in one, its name in the other) joins them.
    for (const other of found.slice(1)) {
      row.ids.push(...other.ids);
      for (const n of other.names) row.names.add(n);
      for (const k of other.keys) { row.keys.add(k); byKey.set(k, row); }
      fill(row, other);
      other.merged = true;
    }
    for (const k of keys) { row.keys.add(k); byKey.set(k, row); }
    row.ids.push(...(ex.ids || [ex.id]));
    fill(row, { canonical_uuid: ex.canonical_uuid, category: ex.category, equipment: ex.equipment, ...displayMedia(ex) });
    for (const name of [ex.name, ex.display_name, ...(ex.names || []), ...(ex.aliases || [])]) {
      const text = textOf(name);
      if (text) row.names.add(text);
    }
  }
  return rows.filter(r => !r.merged).map(({ keys, names, at, merged, own, ...row }) => ({ ...row, ids: [...new Set(row.ids)], names: [...names] }));
}

// The member a pick logs and whose settings the row shows.
function represent(row, ex) {
  const { img_url, gif_url } = displayMedia(ex);
  Object.assign(row, { id: ex.id, name: ex.display_name || ex.name, category: ex.category ?? null, equipment: ex.equipment || [],
    load_type: ex.load_type ?? null, set_type: ex.set_type ?? null, img_url: img_url || null, gif_url: gif_url || null,
    own: ex.is_global === 0 });
}

// The browse list in the order of the names it shows (localized ones
// included), which is not the order of the source names the query sorts by.
export function byShownName(rows) {
  const keyed = rows.map(row => [nameKey(row.name), row]);
  keyed.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return keyed.map(([, row]) => row);
}
