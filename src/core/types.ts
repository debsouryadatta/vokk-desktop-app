export type ProjectStatus =
  | "uploading"
  | "processing"
  | "ready"
  | "exporting"
  | "exported"
  | "error";

export type AutoEditPresetId =
  | "clean_explainer"
  | "bold_shorts"
  | "minimal_podcast"
  | "hype_launch";

export type ExportAspectRatio = "9:16" | "4:5" | "1:1" | "16:9";
export type ExportPresetId =
  | "shorts_1080p"
  | "vertical_720p"
  | "instagram_feed_1080p"
  | "square_1080p"
  | "youtube_1080p"
  | "youtube_720p";
export type DraftRegenerateTarget = "captions" | "broll" | "pacing" | "music" | "thumbnail";

export type CaptionBackgroundType = "pill" | "shadow" | "outline" | "none";
export type CaptionTextCase = "uppercase" | "title" | "lowercase";
export type CaptionAnimation = "pop" | "slide-up" | "fade" | "bounce" | "reveal";
export type CaptionAccentMode = "highlight" | "cursive" | "box" | "badge" | "underline" | "emoji";
export type CaptionLayoutStyle = "inline" | "mixed_script" | "word_boxes" | "stacked" | "badge" | "spotlight";
export type SceneTransition =
  | "cut"
  | "fade"
  | "slide"
  | "scale_pop"
  | "glow"
  | "burn"
  | "glitch"
  | "whip"
  | "zoom_blur"
  | "snap_zoom"
  | "motion_blur"
  | "light_leak"
  | "rgb_split"
  | "shutter"
  | "speed_ramp"
  | "datamosh"
  | "liquid_warp";
export type SceneVisualFilter =
  | "none"
  | "clean_pop"
  | "cinematic_warm"
  | "teal_orange"
  | "soft_glow"
  | "mono_noir"
  | "vhs";
export type BrollIntent = "none" | "context" | "example" | "proof" | "visual_break";

export type CaptionWord = {
  word: string;
  start: number;
  end: number;
  confidence?: number;
  highlight?: boolean;
  emoji?: string | null;
  line_break_after?: boolean;
  is_filler?: boolean;
};

export type CaptionChunk = {
  id: string;
  project_id: string;
  chunk_index: number;
  start_time: number;
  end_time: number;
  text: string;
  words: CaptionWord[];
  is_visible: boolean;
  is_filler: boolean;
  source: "transcript" | "ai" | "user";
};

export type CaptionStyle = {
  id: string;
  name: string;
  template_category: string;
  font_family: string;
  font_weight: number;
  font_style: "normal" | "italic";
  letter_spacing: number;
  color_main: string;
  color_highlight: string;
  color_shadow: string;
  stroke_width: number;
  background_type: CaptionBackgroundType;
  text_case: CaptionTextCase;
  animation: CaptionAnimation;
  accent_font_family: string | null;
  accent_mode: CaptionAccentMode;
  layout_style: CaptionLayoutStyle;
  style_tags: string[];
  safe_area_pct: number;
  max_words_per_chunk: number;
  max_lines: number;
  emoji_mode: boolean;
  is_builtin: boolean;
};

export type Project = {
  id: string;
  title: string;
  status: ProjectStatus;
  original_path: string | null;
  export_path: string | null;
  export_progress_pct: number;
  export_progress_label: string | null;
  thumbnail_path: string | null;
  duration_seconds: number | null;
  aspect_ratio: ExportAspectRatio;
  export_preset: ExportPresetId;
  auto_edit_preset: AutoEditPresetId;
  brand_kit_id: string | null;
  bg_music_path: string | null;
  bg_music_volume: number;
  caption_style_id: string | null;
  caption_position_x_pct: number;
  caption_position_pct: number;
  caption_font_size: number;
  created_at: string;
  error_message?: string | null;
  /** vokk-media:// URL for the generated thumbnail, resolved per session. */
  thumbnail_url?: string | null;
};

export type Transcript = {
  id: string;
  project_id: string;
  full_text: string;
  word_timestamps: CaptionWord[];
  language: string;
};

export type Scene = {
  id: string;
  project_id: string;
  scene_index: number;
  start_time: number;
  end_time: number;
  summary: string;
  needs_broll: boolean;
  broll_keyword: string | null;
  broll_search_query: string | null;
  broll_intent: BrollIntent;
  broll_reason: string | null;
  broll_start_time: number | null;
  broll_end_time: number | null;
  broll_asset_path: string | null;
  broll_asset_url?: string | null;
  broll_asset_type: "video" | "image" | "gif" | "none" | null;
  broll_layout: "rounded" | "square" | "fullscreen";
  broll_position_x: number;
  broll_position_y: number;
  broll_zoom: "none" | "in" | "out" | "ken_burns";
  broll_start_frame: number;
  visual_filter: SceneVisualFilter;
  transition_in: SceneTransition;
  transition_out: SceneTransition;
  ai_confidence: number | null;
  source: "ai" | "user";
};

export type StockAssetProvider = "pexels" | "local";

/** Full-frame B-roll (stock or user media) covering a source-time range. */
export type Broll = {
  id: string;
  project_id: string;
  start_time: number;
  end_time: number;
  asset_path: string;
  asset_type: "video" | "image";
  provider: StockAssetProvider;
  title: string | null;
  author: string | null;
  source_url: string | null;
  search_query: string | null;
  /** vokk-media:// URL for the local asset, resolved per session. */
  asset_url?: string | null;
};

export type StockAsset = {
  id: string;
  type: "video" | "image";
  provider: StockAssetProvider;
  title: string;
  thumbnail_url: string | null;
  preview_url: string | null;
  download_url: string;
  duration_seconds: number | null;
  width: number | null;
  height: number | null;
  author: string | null;
  source_url: string | null;
};

export type Overlay = {
  id: string;
  project_id: string;
  type: "text" | "image" | "gif" | "sticker" | "logo";
  start_time: number;
  end_time: number;
  text: string | null;
  asset_path: string | null;
  position_x: number;
  position_y: number;
  scale: number;
  rotation: number;
  animation: CaptionAnimation;
  style_json: Record<string, unknown>;
  source: "ai" | "user" | "brand";
};

export type Cut = {
  id: string;
  project_id: string;
  start_time: number;
  end_time: number;
  reason: "silence" | "bad_take" | "manual" | "text_delete";
  transcript_excerpt: string | null;
  is_applied: boolean;
  source: "ai" | "user";
};

export type ZoomKeyframe = {
  id: string;
  project_id: string;
  start_time: number;
  end_time: number;
  scale_from: number;
  scale_to: number;
  position_x: number;
  position_y: number;
  source: "ai" | "user";
};

export type BrandKit = {
  id: string;
  name: string;
  font_family: string;
  color_primary: string;
  color_highlight: string;
  logo_path: string | null;
  default_caption_style_id: string | null;
  default_export_preset: ExportPresetId;
  settings_json: Record<string, unknown>;
  created_at: string;
};

export type MusicTrack = {
  id: string;
  title: string;
  artist: string;
  category: string;
  duration_seconds: number | null;
  local_path: string;
  source_url: string | null;
  description: string | null;
  energy: string | null;
  voice_fit: string | null;
  tone: string[];
  best_for: string[];
  avoid_for: string[];
  selection_keywords: string[];
  is_favorite: boolean;
  is_bundled: boolean;
};

export type ProjectBundle = {
  project: Project;
  transcript: Transcript | null;
  captions: CaptionChunk[];
  captionStyles: CaptionStyle[];
  scenes: Scene[];
  overlays: Overlay[];
  cuts: Cut[];
  brolls: Broll[];
  zooms: ZoomKeyframe[];
  musicTracks: MusicTrack[];
  waveformUrl: string | null;
  videoUrl: string | null;
  bgMusicUrl: string | null;
  exportUrl: string | null;
  thumbnailUrl: string | null;
  thumbnailFrameCount: number;
  stockBrollAvailable: boolean;
};

export type ProcessVideoJob = {
  projectId: string;
};

export type RenderExportJob = {
  projectId: string;
};
