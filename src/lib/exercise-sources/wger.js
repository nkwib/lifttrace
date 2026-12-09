// Shared fetcher + row builder for the wger public catalog.
// Isomorphic: works on the server (Node) using the standard `fetch`, and on
// the native Android client via CapacitorHttp — pass whichever `fetchFn`
// suits the environment. Both callers do their own INSERT loop with the
// returned rows (better-sqlite3 on the server, @capacitor-community/sqlite
// on native), so the schema-writing side stays platform-native and this
// module carries only the wger-specific fetch/parse.

const API_URL = 'https://wger.de/api/v2/exerciseinfo/?format=json&language=2';

const CATEGORY_MAP = {
  8: 'arms', 9: 'legs', 10: 'core', 11: 'chest',
  12: 'back', 13: 'shoulders', 14: 'legs', 15: 'cardio',
};
const EQUIPMENT_MAP = {
  1: 'Barbell', 2: 'SZ-Bar', 3: 'Dumbbell', 4: 'Gym mat', 5: 'Swiss Ball',
  6: 'Pull-up bar', 7: 'Bodyweight', 8: 'Bench', 9: 'Incline bench', 10: 'Kettlebell',
  11: 'Resistance band', 12: 'Cable machine',
};
const MUSCLE_MAP = {
  1: 'Biceps brachii', 2: 'Anterior deltoid', 3: 'Serratus anterior',
  4: 'Pectoralis major', 5: 'Triceps brachii', 6: 'Rectus abdominis',
  7: 'Gastrocnemius', 8: 'Gluteus maximus', 9: 'Trapezius',
  10: 'Quadriceps femoris', 11: 'Hamstrings', 12: 'Latissimus dorsi',
  13: 'Brachialis', 14: 'Obliquus externus', 15: 'Soleus',
};

const licenses = {
  1: ['CC-BY-SA 3', 'https://creativecommons.org/licenses/by-sa/3.0/'],
  2: ['CC-BY-SA 4', 'https://creativecommons.org/licenses/by-sa/4.0/'],
  3: ['CC0', 'https://creativecommons.org/publicdomain/zero/1.0/'],
  4: ['CC-BY 4', 'https://creativecommons.org/licenses/by/4.0/'],
  5: ['ODbL', 'https://opendatacommons.org/licenses/odbl/'],
};

function credit(item) {
  const lic = item.license;
  const author = item.license_author?.trim() || null;
  return { license: lic?.short_name || licenses[lic]?.[0] || null,
    license_url: lic?.url || licenses[lic]?.[1] || null,
    author: author?.includes('@') ? 'anonymous wger contributor' : author };
}

async function languages(fetchFn) {
  const locales = new Map();
  let url = 'https://wger.de/api/v2/language/?format=json&limit=100';
  while (url) {
    const res = await fetchFn(url);
    if (!res.ok) throw new Error(`wger languages returned ${res.status}`);
    const page = await res.json();
    for (const lang of page.results) locales.set(lang.id, lang.short_name);
    url = page.next;
  }
  return locales;
}

/**
 * Fetch every wger exercise (English translation) and reduce each to the
 * canonical LT row shape. Paginated; ~600 exercises across ~6 pages.
 *
 * @param {object} [opts]
 * @param {(url: string) => Promise<{ok: boolean, status: number, json: () => Promise<any>}>} [opts.fetchFn]
 *   Fetch adapter. Node's global `fetch` on the server; a CapacitorHttp
 *   wrapper on native (see fetchHelper.js). Defaults to global `fetch`.
 * @returns {Promise<Array>} normalized rows ready for INSERT.
 */
export async function fetchWgerRows({ fetchFn = fetch } = {}) {
  const locales = await languages(fetchFn);
  const rows = [];
  const LIMIT = 100;
  let offset = 0;
  while (true) {
    const url = `${API_URL}&limit=${LIMIT}&offset=${offset}`;
    const res = await fetchFn(url);
    if (!res.ok) throw new Error(`wger returned ${res.status}`);
    const data = await res.json();
    for (const ex of data.results || []) {
      const en = ex.translations?.find(t => t.language === 2);
      if (!en?.name) continue;
      const primary = (ex.muscles || []).map(m => MUSCLE_MAP[m.id] || m.name_en || `Muscle ${m.id}`);
      const secondary = (ex.muscles_secondary || []).map(m => MUSCLE_MAP[m.id] || m.name_en || `Muscle ${m.id}`);
      const equipment = [...new Set((ex.equipment || []).map(e => EQUIPMENT_MAP[e.id] || e.name || 'Other'))];
      const names = [];
      for (const t of ex.translations || []) {
        // A language wger added after its list was read: that translation waits.
        const locale = locales.get(t.language);
        if (!locale) continue;
        const add = (kind, text, key) => {
          if (text?.trim()) names.push({kind, text:text.trim(), key:key ?? [locale,text], locale, ...credit(t)});
        };
        add('name', t.name, t.id);
        for (const alias of t.aliases || []) add('alias', alias.alias, alias.id);
      }
      const media = [];
      for (const [kind, items, field] of [['still', ex.images, 'image'], ['video', ex.videos, 'video']]) {
        for (const item of items || []) {
          if (item.is_ai_generated || !item[field]) continue;
          // A licence id not in the table: shown with no licence is not an option.
          const asset = credit(item);
          if (!asset.license) continue;
          media.push({ kind, url:item[field], key:item.id ?? item[field], is_main:Number(!!item.is_main), ...asset });
        }
      }
      const preferred = kind => (media.find(m => m.kind === kind && m.is_main) || media.find(m => m.kind === kind))?.url || null;
      rows.push({
        names, media, ...credit(ex),
        name: en.name.trim(),
        category: CATEGORY_MAP[ex.category?.id] || 'other',
        primary_muscles: primary,
        secondary_muscles: secondary,
        equipment,
        instructions: en.description?.replace(/<[^>]+>/g, '') || null,
        img_url: preferred('still'),
        gif_url: null,
        video_url: preferred('video'),
        external_id: ex.id,
      });
    }
    if (!data.next) break;
    offset += LIMIT;
  }
  return rows;
}
