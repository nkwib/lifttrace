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
 * order is the one a pick logs; every member id stays addressable for
 * history, favorites and program entries.
 *
 * Lean output: only what the picker renders and searches. Details (media
 * credits, instructions, muscles) load on demand from GET /api/exercises/:id.
 */
export function pickerRows(exercises) {
  const byKey = new Map(), rows = [];
  for (const ex of exercises) {
    const keys = [ex.canonical_uuid && 'c:' + ex.canonical_uuid, 'n:' + nameKey(ex.name)].filter(Boolean);
    const found = [...new Set(keys.map(k => byKey.get(k)).filter(Boolean))].sort((a, b) => a.at - b.at);
    let row = found[0];
    if (!row) {
      const { img_url, gif_url } = displayMedia(ex);
      row = { id: ex.id, ids: [], canonical_uuid: ex.canonical_uuid ?? null, name: ex.display_name || ex.name,
        names: new Set(), category: ex.category ?? null, equipment: ex.equipment || [],
        load_type: ex.load_type ?? null, set_type: ex.set_type ?? null, img_url: img_url || null, gif_url: gif_url || null, keys: new Set(), at: rows.length };
      rows.push(row);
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
  return rows.filter(r => !r.merged).map(({ keys, names, at, merged, ...row }) => ({ ...row, ids: [...new Set(row.ids)], names: [...names] }));
}
