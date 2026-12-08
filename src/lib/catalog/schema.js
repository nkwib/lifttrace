export const catalogSchema = `
  CREATE TABLE IF NOT EXISTS canonical_exercises (
    uuid TEXT PRIMARY KEY NOT NULL, slug TEXT NOT NULL, movement TEXT, apparatus TEXT,
    equipment_norm TEXT, muscles_norm TEXT, load_type TEXT, set_type TEXT, enriched_at TEXT,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')), deleted_at TEXT
  );
  CREATE TABLE IF NOT EXISTS exercise_links (
    canonical_uuid TEXT NOT NULL, source TEXT NOT NULL, external_id TEXT NOT NULL,
    exercise_id INTEGER, revision TEXT, confidence REAL, reviewed_by TEXT,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')), deleted_at TEXT,
    PRIMARY KEY (source, external_id)
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_links_exercise ON exercise_links(exercise_id);
  CREATE INDEX IF NOT EXISTS idx_links_canonical ON exercise_links(canonical_uuid);
  CREATE TABLE IF NOT EXISTS exercise_names (
    id TEXT PRIMARY KEY NOT NULL, canonical_uuid TEXT, exercise_id INTEGER, locale TEXT NOT NULL,
    text TEXT NOT NULL, fold TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('name','alias','slang','abbr')),
    scope TEXT NOT NULL CHECK(scope IN ('global','user')), user_id INTEGER, source TEXT NOT NULL,
    author TEXT, license TEXT, license_url TEXT, source_url TEXT,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')), deleted_at TEXT,
    CHECK (exercise_id IS NOT NULL OR canonical_uuid IS NOT NULL),
    CHECK (scope = 'user' OR user_id IS NULL)
  );
  CREATE INDEX IF NOT EXISTS idx_names_exercise ON exercise_names(exercise_id);
  CREATE INDEX IF NOT EXISTS idx_names_canonical ON exercise_names(canonical_uuid);
  CREATE INDEX IF NOT EXISTS idx_names_fold ON exercise_names(fold);
  CREATE TABLE IF NOT EXISTS exercise_media (
    id TEXT PRIMARY KEY NOT NULL, exercise_id INTEGER NOT NULL, kind TEXT NOT NULL,
    url TEXT NOT NULL, source TEXT NOT NULL, source_url TEXT, author TEXT, license TEXT,
    license_url TEXT, is_main INTEGER NOT NULL DEFAULT 0, status TEXT, checked_at TEXT,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')), deleted_at TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_media_exercise ON exercise_media(exercise_id);
`;
