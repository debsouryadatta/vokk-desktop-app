CREATE TABLE IF NOT EXISTS cuts (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  start_time REAL NOT NULL DEFAULT 0,
  end_time REAL NOT NULL DEFAULT 0,
  reason TEXT NOT NULL DEFAULT 'manual',
  transcript_excerpt TEXT,
  is_applied INTEGER NOT NULL DEFAULT 1,
  source TEXT NOT NULL DEFAULT 'user'
);

CREATE INDEX IF NOT EXISTS idx_cuts_project ON cuts(project_id, start_time);
