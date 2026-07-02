CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ready',
  original_path TEXT,
  export_path TEXT,
  export_progress_pct REAL NOT NULL DEFAULT 0,
  export_progress_label TEXT,
  thumbnail_path TEXT,
  duration_seconds REAL,
  aspect_ratio TEXT NOT NULL DEFAULT '9:16',
  export_preset TEXT NOT NULL DEFAULT 'shorts_1080p',
  auto_edit_preset TEXT NOT NULL DEFAULT 'clean_explainer',
  brand_kit_id TEXT,
  bg_music_path TEXT,
  bg_music_volume REAL NOT NULL DEFAULT 0.12,
  caption_style_id TEXT,
  caption_position_x_pct REAL NOT NULL DEFAULT 50,
  caption_position_pct REAL NOT NULL DEFAULT 55,
  caption_font_size INTEGER NOT NULL DEFAULT 62,
  error_message TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS captions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  chunk_index INTEGER NOT NULL,
  start_time REAL NOT NULL DEFAULT 0,
  end_time REAL NOT NULL DEFAULT 0,
  text TEXT NOT NULL,
  words TEXT NOT NULL DEFAULT '[]',
  is_visible INTEGER NOT NULL DEFAULT 1,
  is_filler INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'user'
);

CREATE INDEX IF NOT EXISTS idx_captions_project ON captions(project_id, chunk_index);

CREATE TABLE IF NOT EXISTS scenes (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  scene_index INTEGER NOT NULL,
  start_time REAL NOT NULL DEFAULT 0,
  end_time REAL NOT NULL DEFAULT 0,
  summary TEXT NOT NULL,
  needs_broll INTEGER NOT NULL DEFAULT 0,
  broll_keyword TEXT,
  broll_asset_path TEXT,
  visual_filter TEXT NOT NULL DEFAULT 'none',
  transition_in TEXT NOT NULL DEFAULT 'cut',
  transition_out TEXT NOT NULL DEFAULT 'cut'
);

CREATE INDEX IF NOT EXISTS idx_scenes_project ON scenes(project_id, scene_index);

CREATE TABLE IF NOT EXISTS music_tracks (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  artist TEXT NOT NULL,
  category TEXT NOT NULL,
  duration_seconds REAL,
  local_path TEXT NOT NULL,
  source_url TEXT,
  description TEXT,
  energy TEXT,
  voice_fit TEXT,
  tone TEXT NOT NULL DEFAULT '[]',
  best_for TEXT NOT NULL DEFAULT '[]',
  avoid_for TEXT NOT NULL DEFAULT '[]',
  selection_keywords TEXT NOT NULL DEFAULT '[]',
  is_favorite INTEGER NOT NULL DEFAULT 0,
  is_bundled INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS codex_edit_plans (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  status TEXT NOT NULL,
  summary TEXT,
  actions TEXT NOT NULL DEFAULT '[]',
  raw_text TEXT,
  error_message TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_codex_edit_plans_project ON codex_edit_plans(project_id, created_at DESC);
