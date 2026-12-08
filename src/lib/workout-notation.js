/**
 * workout-notation.js: the quick notation people type into a phone notes app
 * ("6 lat machine @50 , 6 trazioni + 10sec isom") turned into a neutral
 * structure the app can preview, correct and log. Offline, deterministic, no
 * dependencies, no DOM.
 *
 * The parser reads structure, not exercises: `name.text` is the exercise as
 * written, and a separate resolver maps it to the library. Anything the text
 * leaves open (`15x8`, `ASAP`, `b.c`, `@8`, `60s`) is applied with the most
 * likely reading AND flagged as an Ambiguity, so the UI can ask once and the
 * user's answers (`options.dialect`) silence it next time. Nothing is dropped:
 * text the grammar does not understand ends up in an item's name or in
 * `unparsed`.
 *
 * Pipeline, one stage per section below:
 *   1. tokenize    characters -> tokens (numbers, words, symbols, side markers)
 *   2. lex         tokens -> elements (a load, a time, an AMRAP, a name word...)
 *   3. chunking    one line -> chunks, one per exercise (`,` `+` `più` ` / `)
 *   4. interpret   a chunk -> Item (sets, reps, load, per side, ambiguities)
 *   5. assemble    lines -> blocks (headers, parentheses, rounds, circuits)
 *
 * The output shape is the public contract in
 * lifttrace-enrichment/PARSER-CONTRACT.md; docs/notation.md lists what is
 * supported. Tested in scripts/workout-notation.test.js.
 */

export const NOTATION_VERSION = '1';

// ---------------------------------------------------------------------------
// Vocabulary. Small on purpose: structure words only, no exercise names.
// ---------------------------------------------------------------------------

const fold = (s) => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

const SIDE_WORDS = 'lato|lati|gamba|gambe|braccio|braccia|side|sides|leg|legs|arm|arms|hand|hands|bein|beine|seite|jambe|jambes|pierna|piernas|brazo|brazos|lado|cote|côté|bras|mano|manos';
// "x lato", "xgamba", "per lato", "je Bein", "c/pierna", "/leg", "e/s", "dx/sx", "each (hand)".
// "Z lato" is the owner's typo for "x lato" (Z sits next to X): matched, then flagged.
const SIDE_RE = new RegExp(
  `(?<![\\p{L}])(?:[xX×zZ]\\s*|(?:per|par|je|pro|each|ogni)\\s+)(?:${SIDE_WORDS})(?![\\p{L}])`
  + `|(?<![\\p{L}])c\\/(?:pierna|brazo|lado)(?![\\p{L}])`
  + `|\\/\\s*(?:side|leg|arm|lato|gamba|braccio)(?![\\p{L}])`
  + `|(?<![\\p{L}])(?:e\\/s|dx\\/sx|sx\\/dx)(?![\\p{L}])`
  + `|(?<![\\p{L}])each(?![\\p{L}])`,
  'iuy',
);

const LOAD_UNITS = { kg: 'kg', kgs: 'kg', kilo: 'kg', kilos: 'kg', lb: 'lb', lbs: 'lb', pound: 'lb', pounds: 'lb' };
const SEC_WORDS = new Set(['sec', 'secs', 'second', 'seconds', 'sek', 'sekunden', 'secondes', 'secondi', 'segundos']);
const MIN_WORDS = new Set(['min', 'mins', 'minute', 'minutes', 'minuti', 'minuto', 'minutos', 'minuten']);
const KM_WORDS = new Set(['km', 'kms']);
const M_WORDS = new Set(['m', 'mt', 'mts', 'meter', 'meters', 'metri', 'metres']);
const MILE_WORDS = new Set(['mile', 'miles', 'miglia']);
const SETS_WORDS = new Set(['sets', 'set', 'satz', 'satze', 'serie', 'series', 'seri']);
const REPS_WORDS = new Set(['rep', 'reps', 'wdh', 'rip', 'ripetizioni', 'repeticiones', 'repetitions', 'wiederholungen', 'repetitions']);
const ROUND_WORDS = new Set(['giri', 'giro', 'rounds', 'round', 'rds', 'rd', 'rondas', 'ronda', 'runden', 'runde', 'tours', 'vueltas']);
const PLATE_WORDS = new Set(['plates', 'plate', 'piastre', 'piastra']);
const REST_WORDS = new Set(['rec', 'rest', 'recupero', 'repos', 'pausa', 'descanso', 'riposo', 'recovery']);
const CONNECTORS = new Set(['for', 'a', 'à', 'of', 'mit', 'with', 'avec', 'w/', 'at', 'de', 'bei', 'con']);
const EFFORT_WORDS = new Set(['light', 'leggero', 'leggera', 'pesante', 'heavy', 'easy', 'facile', 'ligero', 'leicht']);
const ISOM_WORDS = new Set(['isom', 'isometria', 'isometric', 'iso']);
const APPROX_WORDS = new Set(['circa', 'ca', 'about', 'approx']);
const SIDE_LABELS = { dx: 'dx', sx: 'sx', destra: 'dx', sinistra: 'sx' };

// phrase -> tag. Words are compared folded; a '-' between words is ignored.
const TAG_PHRASES = [
  [['rest', 'pause'], 'rest_pause'], [['restpause'], 'rest_pause'],
  [['drop', 'sets'], 'drop_set'], [['drop', 'set'], 'drop_set'], [['dropsets'], 'drop_set'], [['dropset'], 'drop_set'],
  [['stripping'], 'drop_set'], [['degressif'], 'drop_set'],
  [['top', 'set'], 'top_set'], [['back', 'off'], 'backoff'], [['backoff'], 'backoff'],
  [['warm', 'up'], 'warmup'], [['warmup'], 'warmup'], [['riscaldamento'], 'warmup'],
  [['cool', 'down'], 'cooldown'], [['cooldown'], 'cooldown'], [['defaticamento'], 'cooldown'],
  [['bbb'], 'bbb'], [['boring', 'but', 'big'], 'bbb'],
  [['doppia'], 'doppia'],
];
const AMRAP_PHRASES = [
  ['to', 'failure'], ['a', 'cedimento'], ['al', 'cedimento'], ['al', 'fallo'], ['bis', 'zum', 'versagen'],
  ['asap'], ['amrap'], ['max'], ['cedimento'], ['fallo'], ['failure'],
];

// Implements and grips, reported as hints; the name keeps the words as written.
const EQUIPMENT = {
  cavo: 'cable', cavi: 'cable', cable: 'cable', cables: 'cable', kabel: 'cable', polea: 'cable', poulie: 'cable',
  manubri: 'dumbbell', manubrio: 'dumbbell', dumbbell: 'dumbbell', dumbbells: 'dumbbell', db: 'dumbbell', dbs: 'dumbbell',
  kh: 'dumbbell', kurzhantel: 'dumbbell', mancuernas: 'dumbbell', mancuerna: 'dumbbell', halteres: 'dumbbell',
  bilanciere: 'barbell', barbell: 'barbell', bb: 'barbell', lh: 'barbell', langhantel: 'barbell',
  kettle: 'kettlebell', kettlebell: 'kettlebell', kettlebells: 'kettlebell', kb: 'kettlebell',
  ez: 'ez_bar', sz: 'ez_bar', smith: 'smith', multipower: 'smith',
  elastico: 'band', elastici: 'band', band: 'band', banda: 'band',
};
const BAND_COLOURS = new Set([
  'rosso', 'rossa', 'verde', 'blu', 'azzurro', 'nero', 'nera', 'giallo', 'gialla', 'viola', 'arancione', 'grigio', 'grigia', 'rosa',
  'red', 'green', 'blue', 'black', 'yellow', 'purple', 'orange', 'grey', 'gray', 'pink',
  'rot', 'gruen', 'blau', 'schwarz', 'gelb', 'rojo', 'roja', 'azul', 'negro', 'negra', 'amarillo', 'amarilla',
  'rouge', 'vert', 'bleu', 'noir', 'noire', 'jaune',
]);
const isBandWord = (w) => EQUIPMENT[w] === 'band';

// Whole exercise names that are clearly cardio (folded, single spaces). Matched against the whole name only,
// so "remo con barra" (barbell row) and "farmer walk" are not cardio.
const CARDIO_NAMES = new Set([
  'comba', 'cuerda', 'saltar la cuerda', 'cuerda para saltar', 'corda', 'salto della corda', 'salto con la corda', 'jump rope', 'skipping rope',
  'cyclette', 'bici', 'bike', 'stationary bike', 'assault bike', 'vogatore', 'rower', 'rowing machine', 'remo', 'ski erg', 'skierg',
  'ellittica', 'elliptical', 'tapis roulant', 'treadmill', 'camminata', 'walk', 'walking', 'caminata',
  'corsa', 'run', 'running', 'nuoto', 'swim', 'swimming',
]);
const UNILATERAL_RE = /\b(?:un braccio|single[- ]?arm|one[- ]?arm)\b/;
const BILATERAL_RE = /\b(?:doppio|entrambe|entrambi|both)\b/;

const VARIANTS = {
  larghi: 'wide', larghe: 'wide', wide: 'wide', largo: 'wide',
  strette: 'close', stretta: 'close', stretti: 'close', close: 'close', narrow: 'close',
};

const WEEKDAY = '(?:lun(?:edi)?|mar(?:tedi)?|mer(?:coledi)?|gio(?:vedi)?|ven(?:erdi)?|sab(?:ato)?|dom(?:enica)?|mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?|lunes|martes|miercoles|jueves|viernes|sabado|domingo|montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)\\.?';
const DATE_PART_RE = new RegExp(`^(?:${WEEKDAY}(?:\\s+\\d{1,2}[/.]\\d{1,2}(?:[/.]\\d{2,4})?)?|\\d{1,2}[/.]\\d{1,2}(?:[/.]\\d{2,4})?)$`, 'i');

// Line shapes.
const SEPARATOR_RE = /^[-–—_=*~]{3,}$/;
const BULLET_RE = /^[-•*–—]\s+/;
const REST_LINE_RE = /^(?:rec|rest|recupero|repos|pausa|descanso|riposo|pause)\b(?!\s*[-]?\s*pause)/i;
const SESSION_ROUNDS_RE = /^(?:tutti|all|alle|todos|tous)\s+(?:i\s+|the\s+|les\s+|los\s+|die\s+)?(?:supersets?|ss|superserie|supers[äa]tze|supersatz)\s+(?:da|di|of|a|de|von|à|x)?\s*(\d+)\b/i;
const GROUP_OPEN_RE = /^(?:(\d+)\s*(?:ss|superset|supersets|superserie)\s*)?\(\s*$|^(\d+)\s*(?:ss|superset|supersets|superserie)\s*(\()?\s*$/i;
const GROUP_PREFIX_RE = /^(?:bi-?serie|tri-?serie|superset|supers[äa]tz|giant\s*set|ss)\s*(?:x\s*(\d+)|(\d+)\s*(?:runden|rounds?|giri|serie|sets?))?\s*:\s*/i;
const CIRCUIT_RE = /^(?:circuito|circuit|zirkel|circuit training)\s*(?:(?:x\s*)?(\d+)\s*(?:giri|rounds?|runden|rondas|tours|vueltas)?)?\s*:?$/i;
const ROUNDS_ONLY_RE = /^(\d+)\s*(?:giri|rounds?|runden|rondas|tours|vueltas)\s*:?$/i;
const EMOM_RE = /^emom\s*(\d+)\s*(?:'|min|minutes|minuti)?\s*:?$/i;
const AMRAP_HEADER_RE = /^amrap\s*(\d+)\s*(?:'|min|minutes|minuti)?\s*:?$/i;
const WOD_RE = /^wod\s*:?$/i;
const SCHEME_RE = /^\d+(?:\s*-\s*\d+){2,}$/;
const AMRAP_RESULT_RE = /^(?:fatti|done|completed|result:?)?\s*(\d+)\s*(?:giri|rds|rounds?|runden|rondas|tours)\b\s*(?:\+\s*(\d+)\s*(.*))?$/i;
const THEN_RE = /^(?:danach|poi|dopo|then|ensuite|apres|après|luego|despues|después)\b\s*/i;
const EMOM_LABEL_RE = /^(?:min(?:ute)?\s*\d+|odd|even|dispari|pari)\s*:\s*/i;
const SLOT_LABEL_RE = /^([A-Za-z])([1-9])[.):]?\s+(?=[\p{L}\d])/u;

const TOKEN_RULES = [
  // 10x(20s on/40s off): work/rest intervals
  ['interval', /(\d+)\s*[x×]\s*\(\s*(\d+)\s*(?:s|sec|")\s*(?:on|work)\s*\/\s*(\d+)\s*(?:s|sec|")\s*(?:off|rest)\s*\)/iy],
  // 285x1+ (got 6): what was actually done on an AMRAP-plus set
  ['got', /\(\s*got\s+(\d+)\s*\)/iy],
  // 5/3/1 week 3: a program name, not a rep list
  ['program', /\d+\/\d+\/\d+\s+(?:week|wk|settimana|woche)\s*\d+/iy],
  ['side', SIDE_RE],
  // 3xAMRAP, 3xmax: the x glued to a word after a number is still a multiplication
  ['xword', /(?<=\d)[xX×](?=\p{L})/uy],
  ['bc', /(?<![\p{L}\d])\.?b\.c(?![\p{L}\d])\.?/iuy],
  ['clock', /\d{1,2}:\d{2}(?::\d{2})?(?!\d)/y],
  ['angle', /\d+\s?°/y],
  ['wslash', /w\/(?=\s*\d)/iy],
  ['num', /\d+(?:[.,]\d+)?/y],
  // 60kgx10: the unit ends where the multiplication starts
  ['word', /(?<=\d)(?:kgs?|lbs?)(?=[xX×]\d)/iuy],
  ['word', /[\p{L}]+(?:['’][\p{L}]+)*/uy],
];

// ---------------------------------------------------------------------------
// 1. Tokenizer
// ---------------------------------------------------------------------------

/** Characters -> tokens, each with absolute offsets and `gap` (whitespace before). */
function tokenize(line, base) {
  const out = [];
  let pos = 0;
  while (pos < line.length) {
    if (/\s/.test(line[pos])) { pos += 1; continue; }
    let tk = null;
    for (const [t, re] of TOKEN_RULES) {
      re.lastIndex = pos;
      const m = re.exec(line);
      if (m) { tk = { t, text: m[0], m }; break; }
    }
    if (!tk) tk = { t: 'sym', text: String.fromCodePoint(line.codePointAt(pos)) };
    tk.s = base + pos;
    tk.e = tk.s + tk.text.length;
    tk.gap = pos === 0 || /\s/.test(line[pos - 1]);
    out.push(tk);
    pos += tk.text.length;
  }
  return out;
}

const toNumber = (text) => Number(text.replace(',', '.'));
const isSym = (t, c) => !!t && t.t === 'sym' && t.text === c;
const isWord = (t) => !!t && t.t === 'word';
const wordIs = (t, set) => isWord(t) && set.has(fold(t.text));

/** Index of the last token of `words` starting at j (hyphens between words ignored), or -1. */
function phraseAt(tokens, j, words) {
  let k = j;
  for (let i = 0; i < words.length; i += 1) {
    if (i > 0 && isSym(tokens[k], '-')) k += 1;
    const t = tokens[k];
    if (!isWord(t) || fold(t.text) !== words[i]) return -1;
    k += 1;
  }
  return k - 1;
}

// ---------------------------------------------------------------------------
// 2. Lexer: tokens -> elements
//
// Element kinds (k):
//   w word (name candidate)        n bare number          L load with a unit
//   S signed load (+10, -25kg)     T time                 D distance
//   R rep range (8-10)             P plates (20+20)       x multiplication
//   at "@" marker                  nS "5 sets"            nR "8 rounds"
//   lst slash list (8/7/6)         rpl rest-pause list    I interval
//   a AMRAP / to failure           tag drop_set, warmup, isom... (consumed words)
//   p RPE/RIR value                got "(got 6)"          side per-side marker
//   bc "b.c"                       note rest, speed, level, effort, program
//   gsep group separator (`,` ` + ` ` / ` più)            lsep list separator
//   colon ':'                      paren ( )              punct stray symbol
// ---------------------------------------------------------------------------

const QUANTITY_KINDS = new Set(['n', 'L', 'S', 'T', 'D', 'R', 'P', 'nS', 'nR', 'note', 'lst', 'p']);

function lex(tokens, src) {
  const els = [];
  let approx = false;
  const push = (k, first, last, extra = {}) => els.push({ k, s: first.s, e: last.e, ...extra });
  const last = () => els[els.length - 1];

  for (let j = 0; j < tokens.length; j += 1) {
    const tk = tokens[j];
    const a = tokens[j + 1];
    const b = tokens[j + 2];
    const glued = (t) => !!t && !t.gap;

    if (tk.t === 'interval') {
      const [, sets, work, rest] = tk.m;
      push('I', tk, tk, { sets: Number(sets), work: Number(work), rest: Number(rest) });
    } else if (tk.t === 'got') {
      push('got', tk, tk, { v: Number(tk.m[1]) });
    } else if (tk.t === 'program') {
      push('note', tk, tk, { kind: 'program' });
    } else if (tk.t === 'side') {
      const z = /^z/i.test(tk.text);
      push('side', tk, tk, { z, each: /^each/i.test(tk.text) });
    } else if (tk.t === 'xword') {
      push('x', tk, tk);
    } else if (tk.t === 'bc') {
      push('bc', tk, tk);
    } else if (tk.t === 'clock') {
      const parts = tk.text.split(':').map(Number);
      const sec = parts.length === 3 ? parts[0] * 3600 + parts[1] * 60 + parts[2] : parts[0] * 60 + parts[1];
      push('T', tk, tk, { v: sec, clock: true });
    } else if (tk.t === 'angle') {
      push('w', tk, tk, { text: tk.text, angle: true });
    } else if (tk.t === 'wslash') {
      push('w', tk, tk, { text: tk.text, conn: true });
    } else if (tk.t === 'num') {
      j = lexNumber(tokens, j, els, src, () => { const v = approx; approx = false; return v; });
    } else if (tk.t === 'word') {
      j = lexWord(tokens, j, els, () => { approx = true; });
    } else {
      // symbols
      const c = tk.text;
      if (c === '~') { approx = true; }
      else if (c === '@') {
        push('at', tk, tk);
      } else if (c === '×') {
        push('x', tk, tk);
      } else if (c === '+') {
        if (glued(a) && a.t === 'num' && (tk.gap || isSym(tokens[j - 1], '('))) {
          // +10, +10kg: added load
          let end = j + 1;
          let unit = null;
          const u = tokens[j + 2];
          if (isWord(u) && LOAD_UNITS[fold(u.text)] && glued(u)) { unit = LOAD_UNITS[fold(u.text)]; end = j + 2; }
          else if (isSym(u, '#') && glued(u)) { unit = 'lb'; end = j + 2; }
          push('S', tk, tokens[end], { v: toNumber(a.text), unit });
          j = end;
        } else if (isRestPauseAhead(tokens, j + 1)) {
          push('lsep', tk, tk, { text: '+' });
        } else {
          push('gsep', tk, tk, { text: '+' });
        }
      } else if (c === '-') {
        if (glued(a) && a.t === 'num' && (tk.gap || isSym(tokens[j - 1], '('))) {
          let end = j + 1;
          let unit = null;
          const u = tokens[j + 2];
          if (isWord(u) && LOAD_UNITS[fold(u.text)] && glued(u)) { unit = LOAD_UNITS[fold(u.text)]; end = j + 2; }
          push('S', tk, tokens[end], { v: -toNumber(a.text), unit });
          j = end;
        } else {
          push('punct', tk, tk);
        }
      } else if (c === ',') {
        push('gsep', tk, tk, { text: ',' });
      } else if (c === '/') {
        push(!tk.gap && glued(a) ? 'lsep' : 'gsep', tk, tk, { text: '/' });
      } else if (c === ':') {
        push('colon', tk, tk);
      } else if (c === '(' || c === ')') {
        push('paren', tk, tk, { text: c });
      } else {
        push('punct', tk, tk);
      }
    }
  }
  return postLex(els);
}

function isRestPauseAhead(tokens, j) {
  return phraseAt(tokens, j, ['rest', 'pause']) >= 0 || phraseAt(tokens, j, ['restpause']) >= 0;
}

/** A number and whatever glues to it: unit, range, plates, list, sets word... Returns last token index used. */
function lexNumber(tokens, j, els, src, takeApprox) {
  const tk = tokens[j];
  const a = tokens[j + 1];
  const b = tokens[j + 2];
  const v = toNumber(tk.text);
  const dec = /[.,]/.test(tk.text);
  const glued = (t) => !!t && !t.gap;
  const push = (k, lastTok, extra = {}) => els.push({ k, s: tk.s, e: lastTok.e, ...extra });
  const prev = els[els.length - 1];

  // 20+20, 20+20+10: plates; 12+5+3 right after "rest pause": mini-sets; x8+2: reps plus extra
  if (isSym(a, '+') && glued(a) && b && b.t === 'num' && glued(b)) {
    const parts = [v];
    let k = j;
    while (isSym(tokens[k + 1], '+') && glued(tokens[k + 1]) && tokens[k + 2]?.t === 'num' && glued(tokens[k + 2])) {
      parts.push(toNumber(tokens[k + 2].text));
      k += 2;
    }
    const lastTok = tokens[k];
    const restPauseList = (prev && prev.k === 'tag' && prev.tag === 'rest_pause') || isRestPauseAhead(tokens, k + 1);
    if (restPauseList) els.push({ k: 'rpl', vals: parts, s: tk.s, e: lastTok.e });
    else if (prev && prev.k === 'x' && parts.length === 2) els.push({ k: 'n', v: parts[0], plus: parts[1], s: tk.s, e: lastTok.e });
    else els.push({ k: 'P', raw: src.slice(tk.s, lastTok.e), s: tk.s, e: lastTok.e });
    return k;
  }
  // 1+ : AMRAP-plus
  if (isSym(a, '+') && glued(a) && !(b && b.t === 'num' && glued(b))) {
    push('n', a, { v, dec, plus: true, approx: takeApprox() });
    return j + 1;
  }
  // 8/7/6/6, 50/40/30: a list
  if (isSym(a, '/') && glued(a) && b && b.t === 'num' && glued(b)) {
    const vals = [v];
    let k = j;
    while (isSym(tokens[k + 1], '/') && glued(tokens[k + 1]) && tokens[k + 2]?.t === 'num' && glued(tokens[k + 2])) {
      vals.push(toNumber(tokens[k + 2].text));
      k += 2;
    }
    els.push({ k: 'lst', vals, s: tk.s, e: tokens[k].e });
    return k;
  }
  // 8-10 and 12-ish
  if (isSym(a, '-') && glued(a) && b && b.t === 'num' && glued(b)) {
    push('R', b, { lo: v, hi: toNumber(b.text), approx: takeApprox() });
    return j + 2;
  }
  if (isSym(a, '-') && glued(a) && isWord(b) && glued(b) && fold(b.text) === 'ish') {
    push('n', b, { v, dec, approx: true });
    return j + 2;
  }
  // 10? : unsure
  if (isSym(a, '?') && glued(a)) {
    push('n', a, { v, dec, approx: true });
    return j + 1;
  }

  const w = isWord(a) ? fold(a.text) : null;
  // units
  if (w && LOAD_UNITS[w]) { push('L', a, { v, unit: LOAD_UNITS[w] }); return j + 1; }
  if (isSym(a, '#') && glued(a)) { push('L', a, { v, unit: 'lb' }); return j + 1; }
  if (w && SEC_WORDS.has(w)) { push('T', a, { v }); return j + 1; }
  if (w === 's' && glued(a)) { push('T', a, { v, sSuffix: true }); return j + 1; }
  if (a && a.t === 'sym' && '"″”'.includes(a.text)) { push('T', a, { v, quote: true }); return j + 1; }
  if ((w && MIN_WORDS.has(w)) || (a && a.t === 'sym' && "'′".includes(a.text) && glued(a))) {
    // 1'30, 1min30: seconds glued after the minutes
    let sec = v * 60;
    let end = j + 1;
    if (b && b.t === 'num' && glued(b)) {
      sec += toNumber(b.text);
      end = j + 2;
      if (tokens[end + 1] && tokens[end + 1].t === 'sym' && '"″”'.includes(tokens[end + 1].text) && glued(tokens[end + 1])) end += 1;
    }
    push('T', tokens[end], { v: sec });
    return end;
  }
  // 10 km/h is a speed, not a distance
  if (w && KM_WORDS.has(w) && isSym(b, '/') && glued(b) && isWord(tokens[j + 3]) && fold(tokens[j + 3].text) === 'h') {
    push('note', tokens[j + 3], { kind: 'speed' });
    return j + 3;
  }
  if (w && KM_WORDS.has(w)) { push('D', a, { v: v * 1000 }); return j + 1; }
  if (w === 'k' && glued(a)) { push('D', a, { v: v * 1000 }); return j + 1; }
  if (w && M_WORDS.has(w) && (glued(a) || w !== 'm')) { push('D', a, { v }); return j + 1; }
  if (w && MILE_WORDS.has(w)) { push('D', a, { v: Math.round(v * 1609.344 * 100) / 100 }); return j + 1; }
  if (w && PLATE_WORDS.has(w)) { push('P', a, { raw: src.slice(tk.s, a.e) }); return j + 1; }
  if (w && SETS_WORDS.has(w)) { push('nS', a, { v }); return j + 1; }
  if (w && ROUND_WORDS.has(w)) { push('nR', a, { v }); return j + 1; }
  if (w && REPS_WORDS.has(w)) { push('n', a, { v, dec, reps: true, approx: takeApprox() }); return j + 1; }

  els.push({ k: 'n', v, dec, approx: takeApprox(), s: tk.s, e: tk.e });
  return j;
}

/** A word: tag phrase, AMRAP, RPE, rest, level, effort... or a plain name word. Returns last token index used. */
function lexWord(tokens, j, els, setApprox) {
  const tk = tokens[j];
  const w = fold(tk.text);
  const a = tokens[j + 1];
  const push = (k, lastTok, extra = {}) => els.push({ k, s: tk.s, e: lastTok.e, ...extra });
  const glued = (t) => !!t && !t.gap;

  // "last set to failure": the AMRAP belongs to the last set only
  if (w === 'ultima' || w === 'ultimo' || w === 'last') {
    for (const ph of AMRAP_PHRASES) {
      const end = phraseAt(tokens, j + 1, ph);
      if (end >= 0) { push('a', tokens[end], { word: ph.join(' '), last: true }); return end; }
    }
  }
  for (const ph of AMRAP_PHRASES) {
    const end = phraseAt(tokens, j, ph);
    if (end >= 0) { push('a', tokens[end], { word: ph.join(' '), dialect: ph[0] === 'asap' }); return end; }
  }
  for (const [ph, tag] of TAG_PHRASES) {
    const end = phraseAt(tokens, j, ph);
    if (end >= 0) { push('tag', tokens[end], { tag, word: ph.join(' ') }); return end; }
  }
  if (w === 'x') { push('x', tk); return j; }
  if (w === 'bw' && isSym(a, '+') && glued(a) && tokens[j + 2]?.t === 'num' && glued(tokens[j + 2])) {
    push('S', tokens[j + 2], { v: toNumber(tokens[j + 2].text), unit: null, bw: true });
    return j + 2;
  }
  if ((w === 'rpe' || w === 'rir')) {
    const n = tokens[j + 1];
    if (n && n.t === 'num') {
      const range = isSym(tokens[j + 2], '-') && tokens[j + 3]?.t === 'num' && !tokens[j + 2].gap && !tokens[j + 3].gap;
      if (els.length && els[els.length - 1].k === 'at') els.pop();
      push('p', range ? tokens[j + 3] : n, { kind: w, v: toNumber(n.text), hi: range ? toNumber(tokens[j + 3].text) : null });
      return range ? j + 3 : j + 1;
    }
  }
  if (APPROX_WORDS.has(w) && a && a.t === 'num') { setApprox(); return j; }
  if ((w === 'liv' || w === 'level' || w === 'livello') && a && a.t === 'num') {
    push('note', a, { kind: 'level' });
    return j + 1;
  }
  if (SIDE_LABELS[w] && !isSym(a, '/')) { push('tag', tk, { tag: SIDE_LABELS[w], word: w }); return j; }
  if (EFFORT_WORDS.has(w)) { push('note', tk, { kind: 'effort' }); return j; }
  if (REPS_WORDS.has(w)) { push('unit', tk); return j; }
  if (REST_WORDS.has(w)) { push('w', tk, { text: tk.text, rest: true }); return j; }
  if (SETS_WORDS.has(w) && w !== 'set' && els[els.length - 1]?.k === 'n') {
    // "5 Sätze" where the number was lexed first is handled in lexNumber; this guards "sets" alone
  }
  if (isBandWord(w) && a && a.t === 'word' && BAND_COLOURS.has(fold(a.text))) {
    // "elastico rosso", "band red": the colour is a load note, the band word stays in the name
    push('w', tk, { text: tk.text, conn: false, iso: false, rep: false });
    els.push({ k: 'note', kind: 'band', s: a.s, e: a.e });
    return j + 1;
  }
  if (BAND_COLOURS.has(w) && a && a.t === 'word' && isBandWord(fold(a.text))) {
    // "red band", "rosso elastico"
    els.push({ k: 'note', kind: 'band', s: tk.s, e: tk.e });
    els.push({ k: 'w', s: a.s, e: a.e, text: a.text, conn: false, iso: false, rep: false });
    return j + 1;
  }
  push('w', tk, { text: tk.text, conn: CONNECTORS.has(w), iso: ISOM_WORDS.has(w), rep: REPS_WORDS.has(w) });
  return j;
}

/** Clean-ups that need both neighbours of an element. */
function postLex(raw) {
  let els = [];
  // a rest word next to a time is a rest note, not a name ("rec 1'", "10\" descanso")
  for (let i = 0; i < raw.length; i += 1) {
    const el = raw[i];
    if (el.k === 'w' && el.rest) {
      const next = raw[i + 1];
      const prev = els[els.length - 1];
      if (next && next.k === 'T') { els.push({ k: 'note', kind: 'rest', seconds: next.v, s: el.s, e: next.e }); i += 1; continue; }
      if (prev && prev.k === 'T' && els[els.length - 2]?.k !== 'x') { els.pop(); els.push({ k: 'note', kind: 'rest', seconds: prev.v, s: prev.s, e: el.e }); continue; }
    }
    els.push(el);
  }
  // isometric word next to a time is a tag ("10sec isom"); elsewhere it stays in the name
  for (let i = 0; i < els.length; i += 1) {
    const el = els[i];
    if (el.k === 'w' && el.iso && (els[i - 1]?.k === 'T' || els[i + 1]?.k === 'T')) {
      els[i] = { k: 'tag', tag: 'isometric', word: el.text, s: el.s, e: el.e };
    }
  }
  // connectors between two quantities ("315 for 5 sets of 3", "5 Wdh mit 140 kg") are glue
  els = els.filter((el, i) => !(el.k === 'w' && el.conn && QUANTITY_KINDS.has(els[i - 1]?.k) && QUANTITY_KINDS.has(els[i + 1]?.k)));
  // "plates ... per lato": the side marker belongs to the plates
  const merged = [];
  for (const el of els) {
    const prev = merged[merged.length - 1];
    if (el.k === 'side' && prev && prev.k === 'P') { prev.e = el.e; prev.side = true; continue; }
    // "32kg each hand": the load is per implement, the reps are not per side
    if (el.k === 'side' && el.each && prev && prev.k === 'L') { merged.push({ k: 'tag', tag: 'each', word: 'each', s: el.s, e: el.e }); continue; }
    merged.push(el);
  }
  return merged;
}

// ---------------------------------------------------------------------------
// 3. Chunking: one line -> exercises
// ---------------------------------------------------------------------------

const isValue = (el) => el && (el.k === 'n' || el.k === 'L' || el.k === 'T' || el.k === 'D' || el.k === 'R');
const isNameWord = (el) => el.k === 'w' && !el.conn;
const hasName = (els) => els.some(isNameWord);
const isEquipmentWord = (el) => el.k === 'w' && !!EQUIPMENT[fold(el.text)];

/**
 * Splits elements at group separators outside parentheses. A chunk with no
 * name and nothing that can stand alone (an AMRAP, a time, an implement)
 * continues the previous one: `100x5, 110x5` is one set list, not two exercises.
 */
function chunkElements(els) {
  const raw = [{ els: [], sep: null }];
  let depth = 0;
  for (const el of els) {
    if (el.k === 'paren') depth += el.text === '(' ? 1 : -1;
    if (el.k === 'gsep' && depth <= 0) raw.push({ els: [], sep: el });
    else if (el.k === 'w' && depth <= 0 && /^(piu|più|plus)$/i.test(fold(el.text)) && el.text.length <= 4) raw.push({ els: [], sep: { ...el, k: 'gsep', text: 'più' } });
    else raw[raw.length - 1].els.push(el);
  }
  const chunks = [];
  for (const c of raw) {
    if (!c.els.length) continue;
    const standalone = hasName(c.els) || c.els.some(e => e.k === 'a' || e.k === 'T' || e.k === 'D' || e.k === 'I');
    const prev = chunks[chunks.length - 1];
    if (prev && !standalone) {
      if (c.sep) prev.els.push({ ...c.sep, k: 'lsep' });
      prev.els.push(...c.els);
    } else chunks.push({ els: [...c.els], sep: c.sep });
  }
  return chunks.flatMap(splitImplicit);
}

/**
 * Two exercises written with no separator:
 *   "Dumbbells 15x8 12.5 asap"        -> 15x8, then 12.5 to failure
 *   "Hammer curl 15x6xlato kettlebell 20kg" -> curl, then the kettlebell at 20kg
 */
function splitImplicit(chunk) {
  const els = chunk.els;
  for (let i = 1; i < els.length; i += 1) {
    const el = els[i];
    // an AMRAP preceded by a plain number that follows a complete spec
    if (el.k === 'a' && !el.last && els[i - 1].k === 'n' && i >= 3
      && els[i - 2].k !== 'x' && els[i - 2].k !== 'at' && els[i - 2].k !== 'lsep'
      && els.slice(0, i - 1).some(isValue) && els.slice(0, i - 1).some(e => e.k === 'w')) {
      return [{ els: els.slice(0, i - 1), sep: chunk.sep }, { els: els.slice(i - 1), sep: { k: 'gsep', text: '', implicit: true } }];
    }
    // a new name after a complete "name AxB load" spec and before another AxB: "squat 3x5 275 bench 3x5 195"
    // (a following "2xN" is a dumbbell pair, not a new exercise)
    if (el.k === 'w' && !el.conn && els[i - 1] && els[i - 1].k !== 'w' && els[i - 1].k !== 'punct'
      && els.slice(0, i).some(e => isNameWord(e)) && startsSpec(els, i)) {
      return [{ els: els.slice(0, i), sep: chunk.sep }, ...splitImplicit({ els: els.slice(i), sep: { k: 'gsep', text: '', implicit: true } })];
    }
    // an implement word right after a quantity, followed by a loaded weight
    if (isEquipmentWord(el) && els[i - 1] && (isValue(els[i - 1]) || els[i - 1].k === 'side')
      && els.slice(0, i).some(e => isNameWord(e)) && els[i + 1] && els[i + 1].k === 'L') {
      return [{ els: els.slice(0, i), sep: chunk.sep }, { els: els.slice(i), sep: { k: 'gsep', text: '', implicit: true } }];
    }
  }
  return [chunk];
}

/** True when the words starting at i are followed by an `AxB` chain (not a `2xN` pair) before the next word. */
function startsSpec(els, i) {
  let k = i;
  while (els[k] && (els[k].k === 'w' || els[k].k === 'punct')) k += 1;
  const a = els[k];
  const b = els[k + 1];
  const c = els[k + 2];
  if (!a || !isValue(a) || !b || b.k !== 'x' || !isValue(c)) return false;
  if (a.k === 'n' && a.v === 2) return false;
  return els.slice(0, i).some(e => e.k === 'x');
}

// ---------------------------------------------------------------------------
// 4. Interpreter: a chunk -> Item
// ---------------------------------------------------------------------------

const span = (a, b) => [a, b];

function blankSegment() {
  return {
    kind: 'work', sets: null, reps: null, repsRange: null, approx: false,
    load: null, unit: null, unitWritten: false, loadRaw: null,
    seconds: null, meters: null, perSet: null,
    rpe: null, rir: null, tags: [],
  };
}

/** Maximal runs `value (x value)*`, plus a leading `x3` and `3 x AMRAP`. */
function findGroups(els) {
  const groups = [];
  for (let i = 0; i < els.length; i += 1) {
    const el = els[i];
    const leadX = el.k === 'x' && isValue(els[i + 1]) && !isValue(els[i - 1]);
    if (!isValue(el) && !leadX) continue;
    const g = { parts: [], i0: i, i1: i, leadX, setsAmrap: false, at: els[i - 1]?.k === 'at' };
    let k = leadX ? i + 1 : i;
    while (isValue(els[k])) {
      g.parts.push(els[k]);
      g.i1 = k;
      if (els[k + 1]?.k === 'x' && isValue(els[k + 2])) { k += 2; continue; }
      if (els[k + 1]?.k === 'x' && els[k + 2]?.k === 'a') { g.setsAmrap = true; g.i1 = k + 1; }
      break;
    }
    if (!g.parts.length) continue;
    groups.push(g);
    i = g.i1;
  }
  return groups;
}

/**
 * `AxB` with no unit: sets x reps, weight x reps or reps x weight. Magnitudes
 * and context decide; a rounds context (header, or another item's own sets)
 * means A is not the set count. Returns the reading and whether to flag it.
 */
function readPair(a, b, c) {
  if (a.k === 'L') return { reading: 'weight_x_reps', load: a.v, unit: a.unit, reps: b.v };
  if (b.k === 'L') return { reading: 'reps_x_weight', reps: a.v, load: b.v, unit: b.unit };
  if (b.k === 'T') return { reading: 'sets_x_time', sets: a.v, seconds: b.v };
  if (b.k === 'D') return { reading: 'sets_x_distance', sets: a.v, meters: b.v };
  if (b.k === 'R') return { reading: 'sets_x_reps', sets: a.v, range: [b.lo, b.hi] };
  if (a.k === 'T') return { reading: 'time_x_sets', seconds: a.v, sets: b.v };
  const wxr = (flag) => ({ reading: 'weight_x_reps', load: a.v, reps: b.v, flag });
  const rxw = (flag) => ({ reading: 'reps_x_weight', reps: a.v, load: b.v, flag });
  const sxr = (flag) => ({ reading: 'sets_x_reps', sets: a.v, reps: b.v, flag });
  if (c.repsKnown && a.v === 2) return { reading: 'pair', load: b.v, loadRaw: `${a.v}x${b.v}` };
  if (c.sepLoad) return sxr(false);
  if (a.dec) return wxr(true);
  if (b.dec) return rxw(true);
  if (c.rounds != null) return a.v >= b.v ? wxr(true) : rxw(true);
  if (a.v <= 10) return sxr(b.v > 30);
  return b.v > a.v ? rxw(true) : wxr(a.v <= 30);
}

const PAIR_READINGS = {
  sets_x_reps: 'sets x reps',
  weight_x_reps: 'weight x reps',
  reps_x_weight: 'reps x weight',
};

/** Weight x reps or reps x weight for a whole list of pairs (a list is never sets x reps). */
function listOrientation(pairs) {
  if (pairs.some(p => p.a.k === 'L')) return 'weight_x_reps';
  if (pairs.some(p => p.b.k === 'L')) return 'reps_x_weight';
  const wxr = pairs.filter(p => p.a.v >= p.b.v).length;
  return wxr >= pairs.length - wxr ? 'weight_x_reps' : 'reps_x_weight';
}

/** A learned reading for a dialect token, or the default one. Only a recognised value counts as learned. */
function resolveDialect(opts, key, fallback, accepted) {
  const learned = opts.dialect[key];
  if (learned == null || (accepted && !accepted.includes(String(learned)))) return { learned: false, reading: fallback };
  return { learned: true, reading: String(learned) };
}

/**
 * Reads one exercise chunk. `env` carries the text, options and the rounds
 * context. Returns the item plus `explicitSets`, the set count the item wrote
 * for itself (drives the block's rounds when no header gave them).
 */
function interpret(chunk, env) {
  const { src, opts } = env;
  const els = chunk.els;
  const ambiguities = [];
  const tails = [];
  const notes = [];
  const hints = {};
  const addTail = (t) => { if (!tails.includes(t)) tails.push(t); };
  const flag = (el, kind, readings, suggested) => ambiguities.push({
    span: span(el.s, el.e), text: src.slice(el.s, el.e), kind,
    readings: readings.map(([id, label]) => ({ id, label })), suggested,
  });

  // ---- flags straight from single elements
  let perSide = false;
  let amrapEl = null;
  const tags = [];
  for (const el of els) {
    if (el.k === 'side') {
      if (el.z) {
        const d = resolveDialect(opts, 'z lato', 'per_side', ['per_side', 'ez_bar']);
        if (!d.learned) flag(el, 'dialect', [['per_side', 'x lato (per side)'], ['ez_bar', 'Z (EZ) bar']], 'per_side');
        if (d.reading === 'ez_bar') { hints.equipment = 'ez_bar'; addTail('ez_bar'); }
        else { perSide = true; addTail('per_side'); }
      } else { perSide = true; addTail('per_side'); }
    } else if (el.k === 'a') {
      if (!amrapEl || el.last) amrapEl = el;
      if (el.dialect) {
        const d = resolveDialect(opts, 'asap', 'amrap', ['amrap']);
        if (!d.learned) flag(el, 'dialect', [['amrap', 'as many reps as possible'], ['other', 'something else']], 'amrap');
      }
    } else if (el.k === 'bc') {
      const d = resolveDialect(opts, 'b.c', 'ez_bar');
      if (!d.learned) flag(el, 'dialect', [['ez_bar', 'bilanciere curvo (EZ bar)'], ['short_bar', 'bilanciere corto']], 'ez_bar');
      hints.equipment = d.reading;
      addTail(d.reading);
    } else if (el.k === 'tag') {
      if (el.tag === 'doppia') {
        const d = resolveDialect(opts, 'doppia', 'bilateral');
        if (!d.learned) flag(el, 'dialect', [['bilateral', 'both sides together'], ['other', 'something else']], 'bilateral');
        addTail(d.reading);
      } else if (el.tag === 'isometric') addTail('isometric');
      else if (el.tag === 'dx' || el.tag === 'sx') addTail(el.tag);
      else if (el.tag === 'each') addTail('each_implement');
      else if (!tags.includes(el.tag)) tags.push(el.tag);
    } else if (el.k === 'note') {
      notes.push({ kind: el.kind, text: src.slice(el.s, el.e), span: span(el.s, el.e) });
    }
  }
  if (tags.includes('drop_set')) addTail('drop_set');
  if (tags.includes('warmup')) addTail('warmup');
  if (tags.includes('cooldown')) addTail('cooldown');
  if (els.some(e => e.k === 'S' && e.v > 0)) addTail('weighted');
  if (els.some(e => e.k === 'S' && e.v < 0)) addTail('assisted');

  // ---- the name
  const nameEls = els.filter(e => isNameWord(e));
  for (const w of nameEls) {
    const f = fold(w.text);
    if (EQUIPMENT[f] && !hints.equipment) hints.equipment = EQUIPMENT[f];
    if (VARIANTS[f]) { if (!hints.variant) hints.variant = VARIANTS[f]; addTail(VARIANTS[f]); }
    if (f === 'strict') addTail('strict');
    if (f === 'singolo' || f === 'monopodalico' || f === 'monopodalica') { addTail('unilateral'); perSide = true; }
    if (f === 'unilateral') addTail('unilateral');
  }
  const folded = fold(src.slice(chunk.s, chunk.e));
  if (UNILATERAL_RE.test(folded)) addTail('unilateral');
  if (BILATERAL_RE.test(folded)) addTail('bilateral');
  const laterality = perSide || tails.includes('unilateral') ? 'unilateral' : (tails.includes('bilateral') ? 'bilateral' : undefined);
  const bandNote = notes.find(n => n.kind === 'band');
  if (bandNote) hints.equipment = hints.equipment || 'band';
  const name = buildName(els, src);
  if (name && CARDIO_NAMES.has(fold(name.text).replace(/[-\s]+/g, ' ').trim())) hints.category = 'cardio';
  const equipmentOnly = nameEls.length > 0 && nameEls.every(isEquipmentWord);

  // ---- quantities
  const groups = findGroups(els);
  const chains = groups.filter(g => g.parts.length > 1 || g.leadX || g.setsAmrap);
  const singles = groups.filter(g => !chains.includes(g));
  const firstNameAt = nameEls.length ? nameEls[0].s : -1;
  const leadN = singles.find(g => g.parts[0].k === 'n' && g.parts[0].s < firstNameAt && !g.at);
  const first = (k) => els.find(e => e.k === k);
  const inChain = (el) => groups.some(g => g.parts.length > 1 && g.parts.includes(el));
  const looseL = els.filter(e => e.k === 'L' && !inChain(e));
  const looseS = els.filter(e => e.k === 'S');
  const plates = els.find(e => e.k === 'P');
  const rpl = first('rpl');
  const lst = first('lst');
  const gotEl = first('got');
  const interval = first('I');
  const nSetsEl = first('nS') || first('nR');

  const chainSpan = (g) => ({ s: els[g.i0].s, e: els[g.i1].e });
  const f = blankSegment();
  let explicitSets = null;
  let perSet = null;
  const useRounds = env.rounds;
  const restPause = tags.includes('rest_pause');
  const repsFromLead = leadN && !chains.some(g => g.parts.length >= 2 && g.parts[0].k === 'n');
  const ctx = { rounds: useRounds, repsKnown: !!leadN, sepLoad: false };

  // a separate load: a loose unit load, a signed load, plates, `@ 60`, or a bare number after a chain
  const afterChainBare = (g) => singles.some(s => s.i0 > g.i1 && s.parts[0].k === 'n' && !s.at && !s.parts[0].reps) || singles.some(s => s.at && s.parts[0].v > 10);
  ctx.sepLoadFor = (g) => looseL.length > 0 || looseS.length > 0 || !!plates || afterChainBare(g);

  // "3x12 2x30": a later `2xN` is a pair of implements, not another set in a list
  const isImplementPair = (g, idx) => g.parts.length === 2 && g.parts[0].k === 'n' && g.parts[0].v === 2 && g.parts[1].k === 'n' && (idx > 0 || !!leadN);
  const pairChains = chains
    .filter((g, idx) => g.parts.length === 2 && !g.leadX && !g.setsAmrap && !isImplementPair(g, idx)
      && (g.parts[0].k === 'n' || g.parts[0].k === 'L') && (g.parts[1].k === 'n' || g.parts[1].k === 'L'));

  const entries = [];
  // ---- per-set list: 60x10 80x8 100x6, 100x5 @7, 105x4 @8
  if (pairChains.length >= 2) {
    const o = listOrientation(pairChains.map(g => ({ a: g.parts[0], b: g.parts[1] })));
    for (const g of pairChains) {
      const [p, q] = g.parts;
      const e = o === 'weight_x_reps' ? { reps: q.v, load: p.v } : { reps: p.v, load: q.v };
      if (p.unit || q.unit) e.unit = p.unit || q.unit;
      const nextAt = els[g.i1 + 1];
      if (nextAt && nextAt.k === 'at' && isValue(els[g.i1 + 2])) { e.rpe = els[g.i1 + 2].v; els[g.i1 + 2].used = true; }
      const plusN = g.parts.find(x => x.plus);
      if (plusN) e.amrap = true;
      entries.push(e);
    }
    if (pairChains.some(g => g.parts.some(x => x.dec || x.v > 10)) || ctx.rounds != null) {
      flag(chainSpan(pairChains[0]), 'sets_or_weight', [['weight_x_reps', 'weight x reps'], ['reps_x_weight', 'reps x weight']], o);
    }
    perSet = entries;
  }

  // ---- single chain
  let chain = null;
  if (!perSet) {
    chain = chains.find((g, idx) => !isImplementPair(g, idx)) || null;
    if (chain) {
      const p = chain.parts;
      if (chain.leadX || chain.setsAmrap) { f.sets = p[0].v; explicitSets = f.sets; }
      else if (p.length === 3) {
        // weight x reps x sets
        if (p[0].k === 'L') { f.load = p[0].v; f.unit = p[0].unit; } else f.load = p[0].v;
        f.reps = p[1].v; f.sets = p[2].v; explicitSets = f.sets;
        if (p[0].k === 'n' && p[0].v <= 20) flag(chainSpan(chain), 'sets_or_weight', [['weight_x_reps_x_sets', 'weight x reps x sets'], ['sets_x_reps_x_weight', 'sets x reps x weight']], 'weight_x_reps_x_sets');
      } else {
        const r = readPair(p[0], p[1], { ...ctx, sepLoad: ctx.sepLoadFor(chain) });
        if (r.sets != null) { f.sets = r.sets; explicitSets = r.sets; }
        if (r.reps != null) f.reps = r.reps;
        if (r.range) f.repsRange = r.range;
        if (r.load != null) { f.load = r.load; if (r.unit) f.unit = r.unit; }
        if (r.loadRaw) f.loadRaw = r.loadRaw;
        if (r.seconds != null) f.seconds = r.seconds;
        if (r.meters != null) f.meters = r.meters;
        if (r.flag) {
          const readings = r.reading === 'sets_x_reps' ? ['sets_x_reps', 'weight_x_reps', 'reps_x_weight'] : ['weight_x_reps', 'reps_x_weight', 'sets_x_reps'];
          flag(chainSpan(chain), 'sets_or_weight', readings.map(id => [id, PAIR_READINGS[id]]), r.reading);
        }
        if (r.reading === 'weight_x_reps' || r.reading === 'reps_x_weight') {
          if (ctx.rounds == null) f.sets = 1;
        }
      }
    }
    chains.forEach((g, idx) => {
      if (g !== chain && isImplementPair(g, idx)) { f.load = g.parts[1].v; f.loadRaw = `${g.parts[0].v}x${g.parts[1].v}`; }
    });
  }

  // ---- other quantity forms
  if (lst && !perSet) {
    if (tags.includes('drop_set')) {
      perSet = lst.vals.map(v => ({ load: v, ...(amrapEl ? { amrap: true } : {}) }));
    } else {
      perSet = lst.vals.map(v => ({ reps: v }));
    }
  }
  if (interval) { f.sets = interval.sets; f.seconds = interval.work; f.tags.push('interval'); notes.push({ kind: 'rest', text: `${interval.rest} s`, span: span(interval.s, interval.e), seconds: interval.rest }); explicitSets = interval.sets; }
  if (nSetsEl) {
    f.sets = nSetsEl.v; explicitSets = f.sets;
    if (nSetsEl.k === 'nS') {
      const after = els[els.indexOf(nSetsEl) + 1];
      if (after && after.k === 'n' && !f.reps) { f.reps = after.v; after.used = true; }
    }
  }

  // ---- bare numbers: reps, then load
  const bare = singles.filter(g => g.parts[0].k === 'n' && !g.at && !g.parts[0].used);
  const bareVals = bare.map(g => g.parts[0]);
  const amrapListed = amrapEl && chain && chain.setsAmrap ? bareVals.filter(n => n.s > amrapEl.s) : [];
  if (amrapListed.length) {
    perSet = amrapListed.map(n => ({ reps: n.v, amrap: true }));
    if (f.sets == null) f.sets = perSet.length;
  }
  const free = bareVals.filter(n => !amrapListed.includes(n));
  const take = (n) => { free.splice(free.indexOf(n), 1); return n; };
  if (!perSet && !rpl) {
    for (const n of [...free]) {
      if (n.reps || n.plus) { f.reps = n.v; if (n.approx) f.approx = true; if (n.plus) f.tags.push('amrap_plus'); take(n); }
    }
    if (f.reps == null && f.repsRange == null && !interval && f.seconds == null && !f.meters) {
      const lead = free.find(n => n.s < firstNameAt);
      if (lead && (f.sets == null || !chain)) {
        f.reps = lead.v; if (lead.approx) f.approx = true; take(lead);
      } else if (free.length && !amrapEl && !looseS.length && (!looseL.length || (free.length === 1 && free[0].s < looseL[0].s))) {
        // "Dip Parallele 6": a lone number after the name is the reps
        const n = free[0]; f.reps = n.v; if (n.approx) f.approx = true; take(n);
      } else if (free.length > 1 && !amrapEl) {
        const n = free[0]; f.reps = n.v; take(n);
      }
    }
  }
  // rep range loose ("12-ish" aside): "3x12-15" is a chain; a lone "8-10" is the reps
  for (const g of singles) {
    const r = g.parts[0];
    if (r.k === 'R' && !f.repsRange) { f.repsRange = [r.lo, r.hi]; }
  }

  // ---- loads: unit load, signed load, plates, bare number, then "@"
  const setLoad = (v, unit, raw) => { if (f.load == null) { f.load = v; if (unit) f.unit = unit; if (raw) f.loadRaw = raw; return true; } return false; };
  for (const l of looseL) setLoad(l.v, l.unit);
  for (const s of looseS) setLoad(s.v, s.unit);
  if (plates) { if (f.load == null) f.loadRaw = src.slice(plates.s, plates.e); else f.loadRaw = f.loadRaw || src.slice(plates.s, plates.e); }
  for (const n of [...free]) {
    if (f.load == null && !f.loadRaw) { f.load = n.v; take(n); }
  }
  // a number nobody claimed: reps when the load is already known, else a load; either way the UI is asked
  for (const n of free) {
    const asReps = f.load != null && f.reps == null && f.repsRange == null;
    if (asReps) f.reps = n.v;
    flag(n, 'unknown_token', [['load', 'a load'], ['reps', 'reps'], ['ignore', 'not a quantity']], asReps ? 'reps' : 'load');
  }
  // "@": RPE once a load is known; above 10 a load; otherwise a learnable dialect (a load until answered)
  for (const g of singles.filter(s => s.at)) {
    const n = g.parts[0];
    if (n.k !== 'n' || n.used) continue;
    if (f.load != null || f.loadRaw) { f.rpe = n.v; }
    else if (n.v > 10) { f.load = n.v; }
    else {
      // owners write "@" for loads (`Curl 3x12 @10`), others for effort (`3x8 @8`): learnable, a load until answered
      const d = resolveDialect(opts, '@', 'load', ['load', 'rpe']);
      if (d.reading === 'rpe') f.rpe = n.v; else f.load = n.v;
      if (!d.learned) {
        const at = src.lastIndexOf('@', n.s);
        flag({ s: at >= 0 && /^@\s*$/.test(src.slice(at, n.s)) ? at : n.s, e: n.e }, 'dialect', [['load', `${n.v} as a load`], ['rpe', `RPE ${n.v}`]], 'load');
      }
    }
  }
  const rpEl = first('p');
  if (rpEl) {
    if (rpEl.kind === 'rir') f.rir = rpEl.v;
    else if (rpEl.hi != null) notes.push({ kind: 'rpe_range', text: src.slice(rpEl.s, rpEl.e), span: span(rpEl.s, rpEl.e) });
    else f.rpe = rpEl.v;
  }

  // ---- time and distance
  const timeEls = els.filter(e => e.k === 'T' && !groups.some(g => g.parts.includes(e) && g.parts.length > 1));
  for (const t of timeEls) {
    const g = groups.find(x => x.parts.includes(t));
    if (t.sSuffix && (f.reps != null || f.sets != null) && !t.clock) {
      // "3x10 60s": plural dumbbells, not seconds
      if (f.load == null) { f.load = t.v; flag(t, 'unit', [['load', `${t.v} as a load (plural dumbbells)`], ['seconds', `${t.v} seconds`]], 'load'); }
      else f.seconds = f.seconds ?? t.v;
      continue;
    }
    if (t.quote && f.reps != null && g && g.parts.length === 1) {
      flag(t, 'unit', [['inches', `${t.v} inches`], ['seconds', `${t.v} seconds`]], 'inches');
      notes.push({ kind: 'inches', text: src.slice(t.s, t.e), span: span(t.s, t.e) });
      continue;
    }
    if (f.seconds == null) f.seconds = t.v;
  }
  for (const d of els.filter(e => e.k === 'D' && !groups.some(g => g.parts.includes(e) && g.parts.length > 1))) {
    if (f.meters == null) f.meters = d.v;
  }
  const rangeSingle = singles.find(g => g.parts[0].k === 'R');
  if (rangeSingle && f.reps == null) f.repsRange = [rangeSingle.parts[0].lo, rangeSingle.parts[0].hi];
  if (f.repsRange && (f.repsRange[0] === f.repsRange[1])) { f.reps = f.repsRange[0]; f.repsRange = null; }
  if (f.repsRange) { f.reps = null; }
  if (els.some(e => e.k === 'n' && e.approx) || els.some(e => e.k === 'R' && e.approx)) f.approx = true;

  // ---- AMRAP, last-set failure, rest-pause, got
  let segments = [];
  if (gotEl && perSet) {
    const lastEntry = perSet[perSet.length - 1];
    lastEntry.reps = gotEl.v; lastEntry.amrap = true;
  } else if (gotEl && f.reps != null) {
    perSet = [{ reps: gotEl.v, amrap: true, ...(f.load != null ? { load: f.load } : {}) }];
    f.reps = null; f.load = null; f.sets = null;
  }

  const finish = (seg) => {
    const written = seg.unit || seg.perSet?.find(e => e.unit)?.unit || null;
    const loaded = seg.load != null || !!seg.perSet?.some(e => e.load != null);
    seg.unitWritten = !!written;
    seg.unit = loaded ? (written || opts.defaultUnit) : null;
    if (seg.perSet) seg.sets = seg.perSet.length;
    seg.kind = seg.tags.includes('amrap_plus') || seg.amrap ? 'amrap' : segmentKind(seg, els, tails, hints);
    delete seg.amrap;
    return seg;
  };

  const main = f;
  main.tags.push(...tags.filter(t => ['warmup', 'cooldown', 'drop_set', 'top_set', 'backoff', 'bbb'].includes(t)));
  if (perSet && !restPause) {
    main.perSet = perSet;
    if (perSet.some(e => e.amrap)) main.amrap = false;
  }
  if (amrapEl && !amrapEl.last) main.amrap = true;
  if (restPause || rpl) {
    const mini = rpl ? rpl.vals : [];
    const hasMain = main.reps != null || main.sets != null || main.repsRange != null;
    const rp = blankSegment();
    rp.tags.push('rest_pause');
    rp.perSet = mini.length ? mini.map(v => ({ reps: v })) : null;
    if (main.load != null) { rp.load = main.load; rp.unit = main.unit; }
    if (hasMain) {
      const mainSeg = { ...main, perSet: perSet && !rpl ? perSet : null };
      segments.push(finish(mainSeg));
      segments.push(finish(rp));
    } else {
      rp.load = main.load; rp.unit = main.unit; rp.rpe = main.rpe;
      segments.push(finish(rp));
    }
  } else if (amrapEl && amrapEl.last && main.sets > 1 && main.reps != null) {
    const scope = resolveDialect(opts, 'last set', 'last_set_failure', ['last_set_failure', 'all_sets']);
    if (scope.reading === 'all_sets') {
      segments.push(finish({ ...main, amrap: true }));
    } else {
      const body = { ...main, sets: main.sets - 1, tags: [...main.tags] };
      const lastSet = { ...main, sets: 1, tags: [...main.tags], amrap: true };
      segments.push(finish(body), finish(lastSet));
    }
    if (!scope.learned) flag(amrapEl, 'dialect', [['last_set_failure', 'only the last set to failure'], ['all_sets', 'every set to failure']], 'last_set_failure');
  } else if (hasContent(main) || perSet) {
    segments.push(finish(main));
  }

  const raw = src.slice(chunk.s, chunk.e);
  const item = {
    raw,
    span: span(chunk.s, chunk.e),
    name: name ? { text: name.text, span: name.span } : null,
    continuation: false,
    perSide,
    segments,
    tails,
    hints,
    ambiguities,
    notes,
    label: chunk.label || null,
  };
  if (laterality) item.laterality = laterality;
  if (bandNote) for (const sg of segments) if (sg.loadRaw == null && sg.load == null) sg.loadRaw = bandNote.text;
  return { item, explicitSets, equipmentOnly, hasQuantity: hasContent(main) || !!perSet || !!rpl };
}

const hasContent = (seg) => seg.sets != null || seg.reps != null || seg.repsRange != null || seg.load != null || seg.loadRaw != null
  || seg.seconds != null || seg.meters != null || seg.amrap || seg.rpe != null || seg.rir != null || seg.tags.includes('interval');

function segmentKind(seg, els, tails, hints) {
  if (seg.meters != null && seg.reps == null) return 'distance';
  if (seg.seconds != null && seg.reps == null && !seg.perSet) {
    const isom = tails.includes('isometric');
    return isom || (seg.sets != null && !seg.tags.includes('interval') && hints.category !== 'cardio') ? 'hold' : 'time';
  }
  return 'work';
}

/** Words that are not quantities, as written. A hyphen or apostrophe between them stays. */
function buildName(els, src) {
  const runs = [];
  let cur = null;
  for (const el of els) {
    if (el.k === 'w' && !el.conn) {
      if (!cur) { cur = { s: el.s, e: el.e }; runs.push(cur); } else cur.e = el.e;
    } else if (el.k === 'punct' || (el.k === 'w' && el.conn)) {
      // transparent inside a name ("pull-up", "squat con elastico")
    } else if (el.k === 'colon' || el.k === 'x') {
      cur = null;
    } else {
      cur = null;
    }
  }
  // connectors between name words belong to the name ("squat con elastico")
  const filled = [];
  for (const run of runs) {
    const prev = filled[filled.length - 1];
    if (prev && els.some(e => e.k === 'w' && e.conn && e.s >= prev.e && e.e <= run.s)
      && !els.some(e => e.s >= prev.e && e.e <= run.s && e.k !== 'w' && e.k !== 'punct')) prev.e = run.e;
    else filled.push({ ...run });
  }
  if (!filled.length) return null;
  return {
    text: filled.map(r => src.slice(r.s, r.e)).join(' '),
    span: span(filled[0].s, filled[filled.length - 1].e),
  };
}

// ---------------------------------------------------------------------------
// 5. Assembly: lines -> blocks
// ---------------------------------------------------------------------------

function splitLines(src) {
  const lines = [];
  let s = 0;
  for (let i = 0; i <= src.length; i += 1) {
    if (i === src.length || src[i] === '\n') {
      let e = i;
      if (e > s && src[e - 1] === '\r') e -= 1;
      lines.push({ s, e, text: src.slice(s, e) });
      s = i + 1;
    }
  }
  return lines;
}

/** Trims a line and returns its content range. */
function trimmed(line) {
  const m = /^(\s*)(.*?)\s*$/.exec(line.text);
  return { s: line.s + m[1].length, e: line.s + m[1].length + m[2].length, text: m[2] };
}

function normalizeOptions(options) {
  const o = options || {};
  const dialect = {};
  for (const [k, v] of Object.entries(o.dialect || {})) dialect[fold(k).replace(/^\./, '').trim()] = v;
  return { dialect, defaultUnit: o.defaultUnit === 'lb' || o.defaultUnit === 'kg' ? o.defaultUnit : null };
}

/**
 * Reads one line into chunks, after peeling off what is not an exercise:
 * bullet, slot label (A1, min 3:, odd:), group prefix (biserie x4:) and
 * suffix (ss), and a `Label:` that heads the line.
 */
function readExerciseLine(src, line, opts) {
  let { s, e, text } = trimmed(line);
  const info = { label: null, group: null, rounds: null, roundsSource: null, colonLabel: null, grouped: false };
  const advance = (m) => { s += m[0].length; text = text.slice(m[0].length); };
  let m;
  if ((m = BULLET_RE.exec(text))) advance(m);
  if ((m = EMOM_LABEL_RE.exec(text))) { info.label = m[0].replace(/\s*:\s*$/, ''); advance(m); }
  else if ((m = SLOT_LABEL_RE.exec(text))) { info.label = m[1].toUpperCase() + m[2]; advance(m); }
  if ((m = GROUP_PREFIX_RE.exec(text))) {
    info.grouped = true;
    const r = m[1] || m[2];
    if (r) { info.rounds = Number(r); info.roundsSource = 'inline'; }
    advance(m);
  } else if ((m = /^ss\s+/i.exec(text))) { info.grouped = true; advance(m); }
  if ((m = /\s+ss$/i.exec(text)) && /\S/.test(text.slice(0, -m[0].length))) { info.grouped = true; text = text.slice(0, -m[0].length); e = s + text.length; }
  e = s + text.length;
  // "Label: rest": a heading for the line when the rest names exercises, else the name itself
  const colon = text.indexOf(':');
  if (colon > 0 && !/\d/.test(text.slice(0, colon)) && text.slice(0, colon).trim().split(/\s+/).length <= 4) {
    const restEls = lex(tokenize(text.slice(colon + 1), s + colon + 1), src);
    if (restEls.some(el => el.k === 'w' && !el.conn)) {
      info.colonLabel = { text: text.slice(0, colon).trim(), span: span(s, s + colon) };
      let k = colon + 1;
      while (/\s/.test(text[k] || '')) k += 1;
      return finishLine(src, s + k, e, info, opts);
    }
  }
  return finishLine(src, s, e, info, opts);
}

function finishLine(src, s, e, info, opts) {
  const els = lex(tokenize(src.slice(s, e), s), src);
  const chunks = chunkElements(els).map((c, i) => {
    const first = c.els[0];
    const lastEl = c.els[c.els.length - 1];
    return { els: c.els, sep: c.sep, s: first.s, e: lastEl.e, label: i === 0 ? info.label : null };
  });
  return { ...info, s, e, chunks, els };
}

// a BBB line is its own continuation item, never another set line of the lift above
const isSetLine = (d) => d.chunks.length === 1 && !hasName(d.chunks[0].els)
  && !d.chunks[0].els.some(el => el.k === 'tag' && el.tag === 'bbb')
  && d.chunks[0].els.some(el => el.k === 'tag' || isValue(el) || el.k === 'lst' || el.k === 'rpl');
const isHeaderLike = (d) => d.chunks.length === 1 && hasName(d.chunks[0].els)
  && !d.chunks[0].els.some(el => isValue(el) || el.k === 'lst' || el.k === 'a' || el.k === 'P' || el.k === 'S' || el.k === 'I' || el.k === 'nS' || el.k === 'nR' || el.k === 'rpl' || el.k === 'x');

export function parseNotation(text, options = {}) {
  const opts = normalizeOptions(options);
  const src = String(text ?? '');
  return assemble(src, splitLines(src), opts, false);
}

export function parseLine(text, options = {}) {
  const opts = normalizeOptions(options);
  const src = String(text ?? '');
  const session = assemble(src, splitLines(src), opts, true);
  return session.blocks.flatMap(b => b.items);
}

function assemble(src, lines, opts, lineMode) {
  const session = { title: null, blocks: [], unparsed: [], version: NOTATION_VERSION };
  const env = { src, opts, rounds: null };
  const drafts = new Map();
  const draft = (i) => {
    if (!drafts.has(i)) drafts.set(i, readExerciseLine(src, lines[i], opts));
    return drafts.get(i);
  };
  const unparsed = (s, e) => session.unparsed.push({ text: src.slice(s, e), span: span(s, e) });

  let sessionRounds = null;
  let pendingGroupRounds = null;
  let group = null; // open "( ... )" block: { rounds, chunks }
  let circuit = null; // { style, rounds, minutes, scheme, chunks, partial }
  let sawContent = false;
  let prevHasItem = false;

  const nextNonBlank = (i) => { for (let k = i + 1; k < lines.length; k += 1) if (lines[k].text.trim()) return k; return -1; };

  const emit = (block) => { session.blocks.push(block); prevHasItem = true; };

  const buildBlock = (chunks, ctx) => {
    // ctx: { rounds, source, style, forceGroup, minutes, scheme, partial }
    const { items, rounds, roundsSource } = interpretGroup(chunks, env, ctx);
    items.forEach((it, i) => {
      if (!it.name && !it.continuation) it.continuation = prevHasItem || i > 0;
    });
    const grouped = items.length > 1 || ctx.forceGroup;
    const first = items[0];
    const lastItem = items[items.length - 1];
    const style = ctx.style || (items.length > 1 ? 'superset' : 'straight');
    const kind = items.length > 1 || (ctx.style && ctx.style !== 'straight') ? 'superset' : (isCardioItem(first) ? 'cardio' : 'single');
    return {
      kind,
      style,
      rounds: items.length > 1 || kind === 'superset' || ctx.rounds != null ? rounds : null,
      roundsSource: rounds != null ? roundsSource : null,
      grouped,
      items,
      raw: src.slice(first.span[0], lastItem.span[1]),
      span: span(first.span[0], lastItem.span[1]),
      timeCapSeconds: ctx.minutes ? ctx.minutes * 60 : null,
      scheme: ctx.scheme || null,
      partialRound: ctx.partial || null,
    };
  };

  const flushCircuit = () => {
    if (!circuit) return;
    const c = circuit;
    circuit = null;
    if (!c.chunks.length) return;
    let rounds = c.rounds;
    let source = 'header';
    if (c.scheme) rounds = c.scheme.length;
    else if (c.style === 'emom' && c.minutes && rounds == null) {
      rounds = c.minutes % c.chunks.length === 0 ? c.minutes / c.chunks.length : null;
    }
    const block = buildBlock(c.chunks, { rounds, source, style: c.style === 'wod' ? 'wod' : c.style, forceGroup: true, minutes: c.minutes, scheme: c.scheme, partial: c.partial });
    if (c.scheme) applyScheme(block, c.scheme);
    emit(block);
  };

  const flushGroup = () => {
    if (!group) return;
    const g = group;
    group = null;
    if (!g.chunks.length) return;
    const block = buildBlock(g.chunks, { rounds: g.rounds, source: 'header', forceGroup: false });
    emit(block);
  };

  const addToContext = (d) => {
    for (const c of d.chunks) {
      if (group) group.chunks.push(c);
      else circuit.chunks.push(c);
    }
  };

  for (let i = 0; i < lines.length; i += 1) {
    const L = lines[i];
    const t = trimmed(L);
    const body = t.text;
    if (!body) { if (!group) flushCircuit(); continue; }
    if (SEPARATOR_RE.test(body)) {
      flushGroup(); flushCircuit(); sessionRounds = null; pendingGroupRounds = null; unparsed(t.s, t.e);
      continue;
    }
    let m;
    if (!lineMode) {
      if (body === ')' && group) { flushGroup(); continue; }
      if ((m = GROUP_OPEN_RE.exec(body))) {
        flushCircuit();
        const n = m[1] || m[2];
        if (m[2] && !m[3]) { pendingGroupRounds = Number(n); continue; }
        group = { rounds: n ? Number(n) : pendingGroupRounds, chunks: [] };
        pendingGroupRounds = null;
        continue;
      }
      if (group) {
        const d = draft(i);
        if (REST_LINE_RE.test(body)) { unparsed(t.s, t.e); continue; }
        addToContext(d);
        sawContent = true;
        continue;
      }
      if ((m = SESSION_ROUNDS_RE.exec(body))) { flushCircuit(); sessionRounds = Number(m[1]); continue; }
      const header = circuitHeader(body);
      if (header) {
        flushCircuit();
        circuit = { ...header, chunks: [], partial: null };
        sessionRounds = null;
        continue;
      }
      if (SCHEME_RE.test(body)) {
        // "21-15-9" with or without a WOD header: the reps of each round for the exercises below
        if (!circuit) { flushCircuit(); circuit = { style: 'wod', rounds: null, minutes: null, scheme: null, chunks: [], partial: null }; }
        circuit.scheme = body.split('-').map(n => Number(n.trim()));
        continue;
      }
      if (circuit && circuit.style === 'amrap' && (m = AMRAP_RESULT_RE.exec(body))) {
        circuit.rounds = Number(m[1]);
        if (m[2]) circuit.partial = { reps: Number(m[2]), name: (m[3] || '').trim() || null, span: span(t.s, t.e) };
        continue;
      }
      if (REST_LINE_RE.test(body)) { unparsed(t.s, t.e); continue; }
      if (circuit && THEN_RE.test(body)) flushCircuit();
    }

    const d = draft(i);
    const thenMatch = THEN_RE.exec(body);

    // title, comment and header lines: only outside a circuit, and never in line mode
    if (!lineMode && !circuit) {
      const hasDigit = /\d/.test(body);
      const nextI = nextNonBlank(i);
      const nextIsSet = nextI >= 0 && isSetLine(draft(nextI));
      const standsAlone = d.chunks.some(c => c.els.some(e => e.k === 'a' || e.k === 'T'));
      if (!sawContent && session.title == null && !session.blocks.length && isTitleLine(body) && !nextIsSet && !standsAlone) {
        readTitle(src, t, session, unparsed);
        sawContent = true;
        continue;
      }
      if (!hasDigit && !standsAlone && !(isHeaderLike(d) && nextIsSet)) {
        if (d.colonLabel && d.chunks.length) { /* a label with exercises */ } else {
          sawContent = true;
          unparsed(t.s, t.e);
          continue;
        }
      }
    }
    sawContent = true;

    if (d.colonLabel) {
      if (session.title == null && !session.blocks.length && !circuit && !lineMode) session.title = d.colonLabel.text;
      else unparsed(d.colonLabel.span[0], d.colonLabel.span[1]);
    }
    if (!d.chunks.length) { unparsed(t.s, t.e); continue; }
    if (thenMatch) {
      // "danach 20 min Laufband": the connective is a sequence marker, not part of the name
      unparsed(t.s, t.s + thenMatch[0].trim().length);
      const stripped = trimmedFrom(src, t.s + thenMatch[0].length, t.e);
      const d2 = readExerciseLine(src, stripped, opts);
      if (!d2.chunks.length) continue;
      d.chunks = d2.chunks; d.rounds = d2.rounds; d.grouped = d2.grouped;
    }

    if (circuit) { circuit.chunks.push(...d.chunks); continue; }

    // header + set lines: "Squat" / "top set 150x3" / "backoff 3x5 130"
    let chunks = d.chunks;
    if (isHeaderLike(d) || (d.chunks.length === 1 && !lineMode)) {
      const head = d.chunks[0];
      head.extra = head.extra || [];
      let k = i;
      for (;;) {
        const nk = k + 1;
        if (nk >= lines.length || !lines[nk].text.trim()) break;
        const nd = draft(nk);
        if (!isSetLine(nd) || !(isHeaderLike(d) || head.extra.length)) break;
        head.extra.push(...nd.chunks);
        head.e = nd.chunks[0].e;
        k = nk;
      }
      i = k;
      chunks = [head];
    }

    emitLine(d, chunks, sessionRounds);
  }
  flushGroup();
  flushCircuit();
  mergeSlotLabels(session, src);
  return session;

  // -- helpers closed over the session state ------------------------------

  function emitLine(d, chunks, sessionRoundsNow) {
    // a bare "N ss" line above already says the next line is grouped
    const announced = pendingGroupRounds != null;
    pendingGroupRounds = null;
    if (chunks.length > 1 && !sessionRoundsNow && !d.grouped && d.rounds == null && !announced) {
      // commas between exercises, no header: separate lifts or a superset?
      const probe = chunks.map(c => interpret(c, env));
      const commaOnly = chunks.slice(1).every(c => c.sep && (c.sep.text === ',' || c.sep.implicit));
      // only two or more NAMED exercises make "superset or separate?" a real question
      const named = probe.filter(p => p.item.name && !p.equipmentOnly).length >= 2;
      const allOwnSets = probe.every(p => p.explicitSets != null);
      if (commaOnly && allOwnSets) {
        chunks.forEach((c) => {
          const block = buildBlock([c], { rounds: null });
          if (named) block.items[0].ambiguities.push(groupingAmbiguity(src, chunks, 'separate'));
          emit(block);
        });
        return;
      }
      const block = buildBlock(chunks, { rounds: null, source: 'inline' });
      if (commaOnly && named) block.items[0].ambiguities.push(groupingAmbiguity(src, chunks, 'superset'));
      emit(block);
      return;
    }
    const rounds = d.rounds ?? sessionRoundsNow;
    const source = d.rounds != null ? d.roundsSource : 'session';
    emit(buildBlock(chunks, { rounds, source, forceGroup: d.grouped && chunks.length > 1 }));
  }
}

function trimmedFrom(src, s, e) {
  return { s, e, text: src.slice(s, e) };
}

function groupingAmbiguity(src, chunks, suggested) {
  const s = chunks[0].s;
  const e = chunks[chunks.length - 1].e;
  return {
    span: span(s, e), text: src.slice(s, e), kind: 'grouping',
    readings: [{ id: 'separate', label: 'separate exercises, one after the other' }, { id: 'superset', label: 'one superset' }],
    suggested,
  };
}

function circuitHeader(body) {
  let m;
  if ((m = CIRCUIT_RE.exec(body))) return { style: 'circuit', rounds: m[1] ? Number(m[1]) : null, minutes: null, scheme: null };
  if ((m = ROUNDS_ONLY_RE.exec(body))) return { style: 'circuit', rounds: Number(m[1]), minutes: null, scheme: null };
  if ((m = EMOM_RE.exec(body))) return { style: 'emom', rounds: null, minutes: Number(m[1]), scheme: null };
  if ((m = AMRAP_HEADER_RE.exec(body))) return { style: 'amrap', rounds: null, minutes: Number(m[1]), scheme: null };
  if (WOD_RE.test(body)) return { style: 'wod', rounds: null, minutes: null, scheme: null };
  return null;
}

/**
 * Interprets the chunks of one block. Rounds come from the header; failing
 * that, from the sets the items wrote for themselves. A second pass lets
 * items that depended on the rounds (`15x8`) read with them.
 */
function interpretGroup(chunks, env, ctx) {
  let rounds = ctx.rounds ?? null;
  let source = rounds != null ? (ctx.source || 'header') : null;
  const run = (r) => chunks.map(c => interpretWithExtra(c, { ...env, rounds: r }));
  let results = run(rounds);
  if (rounds == null && chunks.length >= 1) {
    const sets = results.map(r => r.explicitSets).filter(n => n != null);
    if (sets.length && sets.every(n => n === sets[0]) && (chunks.length > 1 || ctx.forceGroup)) {
      rounds = sets[0];
      source = 'inline';
      // items that wrote their own sets keep their reading; the rest read with the rounds
      results = results.map((r, i) => (r.explicitSets == null ? interpretWithExtra(chunks[i], { ...env, rounds }) : r));
    }
  }
  results.forEach((r, i) => {
    // an implement alone ("kb 20kg") after another exercise continues it
    if (i > 0 && r.equipmentOnly && r.item.segments.every(s => s.reps == null)) {
      r.item.continuation = true;
      r.item.name = null;
    }
  });
  return { items: results.map(r => r.item), rounds, roundsSource: source };
}

/** The chunk's item, with any following set lines (`extra`) folded in as more segments. */
function interpretWithExtra(chunk, env) {
  const base = interpret(chunk, env);
  for (const extra of chunk.extra || []) {
    const r = interpret(extra, env);
    base.item.segments.push(...r.item.segments);
    for (const t of r.item.tails) if (!base.item.tails.includes(t)) base.item.tails.push(t);
    base.item.ambiguities.push(...r.item.ambiguities);
    base.item.notes.push(...r.item.notes);
    base.item.span = span(base.item.span[0], r.item.span[1]);
    base.item.raw = env.src.slice(base.item.span[0], base.item.span[1]);
    if (base.explicitSets == null) base.explicitSets = r.explicitSets;
  }
  // an implement word on its own ("kb 20kg") continues the previous exercise
  if (base.equipmentOnly && base.hasQuantity && env.afterFirst) { /* set below */ }
  return base;
}

function isCardioItem(item) {
  if (!item.segments.length) return false;
  return item.segments.every(s => s.reps == null && s.repsRange == null && s.load == null && s.perSet == null
    && (s.meters != null || s.seconds != null) && s.kind !== 'hold');
}

function applyScheme(block, scheme) {
  for (const item of block.items) {
    if (!item.segments.length) item.segments.push(blankSegment());
    const seg = item.segments[0];
    if (seg.reps != null || seg.perSet) continue;
    seg.perSet = scheme.map(reps => ({ reps }));
    seg.sets = scheme.length;
  }
}

/** First line only: no digits (a date aside), not an exercise followed by its sets. */
function isTitleLine(body) {
  if (REST_LINE_RE.test(body) || CIRCUIT_RE.test(body) || EMOM_RE.test(body) || AMRAP_HEADER_RE.test(body) || WOD_RE.test(body)) return false;
  if (/:\s*\S/.test(body)) return /^[^:\d]{1,16}:\s*\S/.test(body) ? false : false;
  const parts = body.split(/\s+[-–—]\s+/);
  const content = parts.filter(p => !DATE_PART_RE.test(p.trim()));
  if (content.some(p => /\d/.test(p))) return false;
  return content.length > 0 || parts.length > 0;
}

function readTitle(src, t, session, unparsed) {
  const parts = t.text.split(/\s+[-–—]\s+/);
  if (!parts.some(p => DATE_PART_RE.test(p.trim()))) { session.title = t.text.replace(/\s*:\s*$/, ''); return; }
  let pos = t.s;
  const keep = [];
  for (const p of parts) {
    const start = src.indexOf(p, pos);
    pos = start + p.length;
    if (DATE_PART_RE.test(p.trim())) unparsed(start, start + p.length);
    else keep.push(p.trim());
  }
  if (keep.length) session.title = keep.join(' - ');
}

/** A1/A2, B1/B2 on consecutive lines are one superset each. */
function mergeSlotLabels(session, src) {
  const out = [];
  for (const block of session.blocks) {
    const label = block.items.length === 1 ? block.items[0].label : null;
    const prev = out[out.length - 1];
    const prevLabel = prev && prev.slotGroup ? prev.slotGroup : null;
    if (label && /^[A-Z]\d$/.test(label)) {
      const letter = label[0];
      if (prevLabel && prevLabel.letter === letter && Number(label[1]) === prevLabel.last + 1) {
        prev.items.push(block.items[0]);
        prevLabel.last += 1;
        prev.span = span(prev.span[0], block.span[1]);
        prev.raw = src.slice(prev.span[0], prev.span[1]);
        continue;
      }
      block.slotGroup = { letter, last: Number(label[1]) };
    }
    out.push(block);
  }
  for (const b of out) {
    if (b.slotGroup) delete b.slotGroup;
    if (b.items.length > 1 && b.kind !== 'superset') {
      b.kind = 'superset'; b.style = 'superset'; b.grouped = true;
      const sets = b.items.map(it => it.segments[0]?.sets).filter(n => n != null);
      if (b.rounds == null && sets.length && sets.every(n => n === sets[0])) { b.rounds = sets[0]; b.roundsSource = 'inline'; }
    }
  }
  session.blocks = out;
}
