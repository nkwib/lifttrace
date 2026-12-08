# Workout notation

The quick notation people type into a notes app, read offline into a neutral
structure. Code: `src/lib/workout-notation.js`. Tests:
`node --test scripts/workout-notation.test.js`.

```js
import { parseNotation, parseLine } from './src/lib/workout-notation.js';

const session = parseNotation(text, { dialect: { asap: 'amrap' }, defaultUnit: 'kg' });
const items = parseLine('Row 3x10 60kg'); // every line is an exercise: no title, no headers
```

The parser reads structure only. `item.name.text` is the exercise as written;
mapping it to a library exercise is a separate step. Nothing is sent anywhere,
no model is involved, and the same input always gives the same output.

## Rules

- **Never guess silently.** When the text leaves a choice open (`15x8`, `ASAP`,
  `b.c`, a bare `@8`), the most likely reading is applied and an entry is added
  to `item.ambiguities` with the span, the readings and the suggested one.
- **Never drop text.** What the grammar does not understand stays in an item's
  name, or goes to `session.unparsed` with its span.
- **No bar mass.** `20+20` is kept as `loadRaw`. Nothing is summed or adjusted.
- **A written unit wins.** `defaultUnit` only fills in loads with no unit, and
  then `unitWritten` is `false`.

## Output

```
Session { title, blocks, unparsed, version: '1' }
Block   { kind: single | superset | cardio, style, rounds, roundsSource: header | inline | session,
          grouped, items, raw, span, timeCapSeconds, scheme, partialRound }
Item    { raw, span, name: { text, span } | null, continuation, perSide, segments, tails, hints,
          ambiguities, notes, label, laterality }
Segment { kind: work | hold | amrap | distance | time, sets, reps, repsRange, approx, load, unit,
          unitWritten, loadRaw, seconds, meters, perSet, rpe, rir, tags }
Ambiguity { span, text, kind: sets_or_weight | dialect | unknown_token | grouping | unit,
            readings: [{ id, label }], suggested }
```

Spans are `[start, end)` offsets into the original text. `style`, `timeCapSeconds`,
`scheme`, `partialRound`, `notes`, `label`, `laterality`, `rpe`, `rir` and `tags` are additions
to the base contract. Fields are added, never renamed.

## Supported notation

### Sets, reps and loads

| Written | Read as |
| --- | --- |
| `Squat 5x5 100kg` | 5 sets of 5 at 100 kg |
| `6 lat machine @50` | 6 reps at 50 (count before the name, `@` is a load) |
| `Curl 3x12 17,5` | decimal comma accepted, `17.5` |
| `Bench 140x3x3` | weight x reps x sets |
| `Squat 3 sets of 5 at 100kg` | words between the numbers are glue |
| `Squat 3x8-10 80`, `~10`, `12-ish`, `10?` | rep range, or approximate reps |
| `Bench 60x10 80x8 100x6` | one set each (`perSet`) |
| `Curl 8/7/6 20kg` | one set each, reps 8, 7, 6 |
| `Dip 3x8 +10kg`, `Pull up 3x8 -25kg` | weighted (tail `weighted`), assisted (tail `assisted`) |
| `Barra 20+20`, `2 plates` | `loadRaw`, never summed |
| `Curl 3x12 2x30` | a pair of dumbbells, `loadRaw: '2x30'` |

`AxB` without a unit is the main ambiguity. A unit, a decimal, a separate
load, the magnitudes and the block's rounds decide the reading; when it is not
certain it is flagged as `sets_or_weight` with readings `sets_x_reps`,
`weight_x_reps`, `reps_x_weight`.

`@` is a load by default. It is an RPE when a load was already given before it
(`150x3 @8`) or when written `RPE 8`. `RIR 2` goes to `rir`. A bare `@N` with no
load known is a load when N is above 10 (`3x12 @14`). With N up to 10
(`Curl 3x12 @10`, `3x8 @8`) it is the `@` dialect (below): a load until the user
answers once, flagged `dialect` with readings `load` and `rpe`.

### Per side

`x lato`, `xlato`, `per leg`, `c/pierna`, `je Bein`, `e/s`, `dx/sx` set
`perSide`. `32kg each hand` is the load per implement and does not set it.
`singolo` and `monopodalico/a` also set `perSide` (the corpus annotates per-side reps there)
and add the tail `unilateral`.

`item.laterality` is `'unilateral'`, `'bilateral'` or absent (undefined), so consumers do not scan tails:
`unilateral` for per-side markers (`x lato`, `per side`, `each`), `singolo`, `monopodalico/a`, `un braccio`,
`single-arm`, `one-arm`; `bilateral` for `doppia` (default reading, see Dialects), `doppio`, `entrambe/i`, `both`.
Per-side wins when both appear. `each hand` (load per implement) leaves it unset.

### Time, holds, distance, cardio

`45s`, `45"`, `10sec`, `1'30`, `1:30`, `5'`, `20 min` give `seconds`;
`1km`, `400m`, `2 miles` give `meters`. A segment with reps is never a hold.
`10sec isom` or `isometria` after a time makes a `hold`. `10x(20s on/40s off)`
is an interval (the rest goes to `notes`). `rec 90s` goes to `unparsed`.
A block of only time or distance is `cardio`. An item whose whole name is a clear cardio word
(`comba`, `cuerda`, `corda`, `jump rope`, `cyclette`, `bici`, `bike`, `vogatore`, `rower`, `remo`,
`ellittica`, `elliptical`, `tapis roulant`, `treadmill`, `camminata`, `walk`, `caminata`, `corsa`, `run`,
`nuoto`, `swim`, `assault bike`, `ski erg`) gets `hints.category: 'cardio'`, so `Comba 3x1min` is a cardio
block with `time` segments (not a `hold`). The whole name must match: `remo con barra` is not cardio.

A band colour (`elastico rosso`, `red band`) is kept out of the name: it goes to `notes` (kind `band`),
to `loadRaw` of the item's segments when they have no load, and `hints.equipment` is `band`.

### Failure and special sets

- AMRAP: `max`, `AMRAP`, `to failure`, `a cedimento`, `3xAMRAP`, `asap`.
  `3x15 45 ultima a cedimento` splits into 2 normal sets and a last set to
  failure (flagged `dialect` until learned, see the `last set` key below).
- Rest-pause: `rest pause 12+5+3` or `12+5+3 rest pause`, a list of mini-sets.
- Drop sets: `drop set 50/40/30`, a list of loads.
- `285x1+ (got 6)`: AMRAP-plus with the result.
- `top set`, `backoff`, `warm up`, `cool down`, `BBB` / `Boring But Big` go to `segment.tags`.
  A `BBB 5x10 135` line has no name, so it is a `continuation` item (own block) of the lift above, tagged `bbb`.
- `5/3/1 week 3` is a program name (note `program`), not a rep list.

### Layout

| Written | Read as |
| --- | --- |
| `Curl 3x10 + Row 3x10`, `... più ...` | superset (one block) |
| `Curl 3x10 20kg, Row 3x10 50kg` | separate lifts when each has its own sets, else a superset; flagged `grouping` either way, but only when two or more items are named (`8 push down 45, ASAP 35` is one exercise plus a continuation: no question) and no rounds / `N ss` header already groups them |
| `squat 3x5 275 bench 3x5 195` | two exercises with no separator |
| `tutti superset da 4` | every block below has 4 rounds (`roundsSource: session`) |
| `4 ss (` ... `)` | one superset of 4 rounds (`roundsSource: header`) |
| `A1.` / `A2.` lines | slot labels, merged into one superset per letter |
| `Squat` then `top set 150x3 @8` then `backoff 3x5 130` | one item, one segment per line |
| `Circuito x3`, `EMOM 10`, `AMRAP 12`, `WOD` | `style` circuit, emom, amrap, wod |
| `21-15-9` under a WOD | `scheme`, reps per round for each exercise |
| `fatti 6 giri + 3 pull up` | AMRAP result: `rounds` and `partialRound` |

When a superset has no header, the rounds come from the items' own sets
(`roundsSource: inline`) and the other items are read with those rounds.

An item with no name (`ASAP 35`, `kettle 20kg`, `5 sec isometria`) is a
`continuation` of the exercise before it.

The first line is the title when it has no numbers (`TRICIPITI GAMBE`,
`Mon 12/3 - Pull` gives `Pull`, and `Mon 12/3` goes to `unparsed`). Comments,
separators (`---`) and rest lines go to `unparsed`.

### Languages

Italian, English, German, Spanish and French words for sets, reps, units,
sides, rounds and rest are recognised. Exercise words are not translated.

## Dialects

Personal shorthand cannot be known in advance. It is parsed with a default
reading and flagged `dialect`; once the user answers, pass the answer back and
the question disappears.

| Token | Default reading | Learned values |
| --- | --- | --- |
| `asap` | AMRAP | `amrap` |
| `b.c`, `.b.c` | EZ bar (`bilanciere curvo`) | any equipment id, e.g. `ez_bar` |
| `Z lato` | per side (a typo for `x lato`) | `per_side`, `ez_bar` |
| `doppia` | both sides together (tail `bilateral`) | any tail |
| `@` (bare, N <= 10) | a load | `load`, `rpe` |
| `last set` | `ultima asap` / `ultima a cedimento`: only the last set to failure | `last_set_failure`, `all_sets` (every set to failure) |

```js
parseNotation(text, { dialect: { asap: 'amrap', 'z lato': 'per_side', 'last set': 'all_sets', '@': 'rpe' } });
```

Only a recognised value silences a question.

## Known gaps

- Rules were tuned on the corpus in `scripts/fixtures/workout-notation/`; the
  tests include fresh inputs, but a corpus score is not a generalisation claim.
