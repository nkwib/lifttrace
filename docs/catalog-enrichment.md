# Exercise catalog

Workouts retain their source exercise ID. The picker shows one row per exercise with sources hidden (owner decision Q6 B): rows sharing a canonical UUID, and rows with the same folded source name until every duplicate is reviewed. A pick logs the first row of the group; every member ID stays addressable for history, favorites and programs. The add-exercise sheet reads `GET /api/exercises?view=picker`: lean rows (ids, name, search names, category, equipment, load and set type, thumbnail URLs) revalidated by ETag, with details loaded from `GET /api/exercises/:id` when opened. The API keeps the source name and URL columns and adds the requested locale's names, a display name, searchable aliases, normalized fields and media. Private aliases belong to the requesting account.

## Reviewed imports

To preview decisions, run the following command against a catalog database. The script opens the input read-only, applies the review to a temporary SQLite backup, reports approved row/field counts per pack, merge groups and what reached the canonical layer, then replays it to check idempotency. Repeat `--packs`, `--decisions` and `--review-page` once per pack, in order (the v1 pack, then a delta pack holding what v1 left undecided). Each pack is checked against its own decisions and review page; one mismatch applies nothing.

```sh
node server/scripts/enrichment-dry-run.js --db catalog.db --packs enrich/packs \
  --decisions enrich/review/owner-decisions/2026-12-08-decisions.json \
  --review-page enrich/review/owner-review.html
```

For opt-in application at startup and after catalog imports, point `EXERCISE_ENRICHMENT_DIR` at one directory per pack, in order and separated by `:` (`;` on Windows). Each directory contains the source JSONL files, `canonical-proposals.jsonl`, the matching `owner-review.html` and an exported `owner-decisions.json`; a directory without decisions yet is skipped. The review page supplies the independent pack ID and reviewed proposals. Only explicit owner decisions authorize changes. The audit rows retain the input hash, taxonomy, candidate, attribution and decision. The canonical layer retains the full laterality and measurement values. Legacy workout fields expose only modes the client understands.

## Media

An exercise can have several images and videos with different contributors and licences. `exercise_media` holds per-asset attribution and URL check results. It is a table rather than fields on `exercise_links` because a link is one row per source exercise while a wger exercise has many assets, each with its own author and licence, and because unlinked rows need credits too. It syncs and backs up like the other catalog tables. Free-db and ExerciseDB OSS assets are read directly from the existing source URL columns. Re-import wger once to populate attributed assets on an older installation.

Both APIs choose from live rows sharing the reviewed identity, excluding disabled sources and URLs marked dead.

- Still or thumbnail uses a free-db start image first, then a wger image. A complete free-db pair takes priority over an isolated start. Both frames of a pair come from the same source exercise.
- Animation uses the ExerciseDB OSS GIF. Video uses a wger video. Within each role the main asset wins, then the lowest exercise ID and asset ID break ties.
- Each selected URL includes its author when supplied, licence, source and link. The detail view displays credits alongside the media. Wger assets marked as generated are omitted. ExerciseDB OSS GIFs remain hotlinks.

Run `DB_PATH=/path/to/lifttrace.db node server/scripts/check-catalog-media.js` from cron. By default one run checks up to 100 URLs that have never been checked or were last checked at least seven days ago, one request per second. It requests a single byte, closes the response body and stops on HTTP 429. Only 404 and 410 mark a URL dead. Transient failures retain the previous status.
