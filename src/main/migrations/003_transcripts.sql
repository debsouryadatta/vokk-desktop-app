CREATE TABLE IF NOT EXISTS transcripts (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  full_text TEXT NOT NULL,
  word_timestamps TEXT NOT NULL DEFAULT '[]',
  language TEXT NOT NULL DEFAULT 'en',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_transcripts_project ON transcripts(project_id, created_at DESC);
