-- B-roll overlays: full-frame stock or user media covering a source-time range.
CREATE TABLE IF NOT EXISTS brolls (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  start_time REAL NOT NULL DEFAULT 0,
  end_time REAL NOT NULL DEFAULT 0,
  asset_path TEXT NOT NULL,
  asset_type TEXT NOT NULL DEFAULT 'video',
  provider TEXT NOT NULL DEFAULT 'pexels',
  title TEXT,
  author TEXT,
  source_url TEXT,
  search_query TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_brolls_project ON brolls(project_id, start_time);
