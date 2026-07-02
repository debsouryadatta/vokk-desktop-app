import type {
  AutoEditPresetId,
  CaptionStyle,
  ExportAspectRatio,
  ExportPresetId,
  SceneTransition,
  SceneVisualFilter
} from "./types.js";

export const QUEUE_NAME = "vokk-jobs";
export const DEFAULT_FPS = 30;
export const SHORTS_WIDTH = 1080;
export const SHORTS_HEIGHT = 1920;

export const AUTO_EDIT_PRESETS: Array<{
  id: AutoEditPresetId;
  name: string;
  description: string;
  captionStyleId: string;
  zoomIntensity: "subtle" | "balanced" | "hype";
}> = [
  {
    id: "clean_explainer",
    name: "Clean Autopilot",
    description: "Readable captions, smart trims, useful B-roll, steady pacing.",
    captionStyleId: "clean-bold",
    zoomIntensity: "subtle"
  },
  {
    id: "bold_shorts",
    name: "Viral Punch",
    description: "High-contrast captions, stronger openings, punchier movement.",
    captionStyleId: "hormozi-3",
    zoomIntensity: "balanced"
  },
  {
    id: "minimal_podcast",
    name: "Founder Calm",
    description: "Quiet captions, low visual noise, polished talking-head flow.",
    captionStyleId: "karl-minimal",
    zoomIntensity: "subtle"
  },
  {
    id: "hype_launch",
    name: "Launch Energy",
    description: "Bigger captions, warmer highlights, faster visual changes.",
    captionStyleId: "jess-flame",
    zoomIntensity: "hype"
  }
];

export const EXPORT_PRESETS: Array<{
  id: ExportPresetId;
  name: string;
  aspectRatio: ExportAspectRatio;
  width: number;
  height: number;
}> = [
  { id: "shorts_1080p", name: "TikTok/Reels/Shorts", aspectRatio: "9:16", width: 1080, height: 1920 },
  { id: "vertical_720p", name: "Vertical HD", aspectRatio: "9:16", width: 720, height: 1280 },
  { id: "instagram_feed_1080p", name: "Instagram Feed", aspectRatio: "4:5", width: 1080, height: 1350 },
  { id: "square_1080p", name: "Square", aspectRatio: "1:1", width: 1080, height: 1080 },
  { id: "youtube_1080p", name: "YouTube Full HD", aspectRatio: "16:9", width: 1920, height: 1080 },
  { id: "youtube_720p", name: "YouTube HD", aspectRatio: "16:9", width: 1280, height: 720 }
];

export const SCENE_VISUAL_FILTERS: Array<{
  id: SceneVisualFilter;
  name: string;
  description: string;
  accentColor: string;
  cssFilter: string;
}> = [
  {
    id: "none",
    name: "Natural",
    description: "Keep the original camera look.",
    accentColor: "#a8a296",
    cssFilter: "none"
  },
  {
    id: "clean_pop",
    name: "Clean Pop",
    description: "Sharper contrast and social-video saturation.",
    accentColor: "#b6f36b",
    cssFilter: "contrast(1.08) saturate(1.18) brightness(1.02)"
  },
  {
    id: "cinematic_warm",
    name: "Cinematic Warm",
    description: "Warmer skin tones with a soft film curve.",
    accentColor: "#f6b15d",
    cssFilter: "sepia(0.16) saturate(1.16) contrast(1.04) brightness(1.02)"
  },
  {
    id: "teal_orange",
    name: "Teal/Orange",
    description: "Cool shadows, warmer highlights, extra separation.",
    accentColor: "#7dd3c7",
    cssFilter: "contrast(1.08) saturate(1.24) hue-rotate(-4deg)"
  },
  {
    id: "soft_glow",
    name: "Soft Glow",
    description: "Bright, glossy bloom for reveals and optimistic beats.",
    accentColor: "#d9ff8c",
    cssFilter: "brightness(1.08) contrast(1.03) saturate(1.1)"
  },
  {
    id: "mono_noir",
    name: "Mono Noir",
    description: "Black-and-white emphasis for stakes or contrast.",
    accentColor: "#f4f0e8",
    cssFilter: "grayscale(1) contrast(1.14) brightness(0.98)"
  },
  {
    id: "vhs",
    name: "VHS",
    description: "Retro color drift and scanline texture.",
    accentColor: "#f97352",
    cssFilter: "contrast(1.12) saturate(1.16) hue-rotate(5deg)"
  }
];

export const SCENE_TRANSITIONS: Array<{
  id: SceneTransition;
  name: string;
  description: string;
  accentColor: string;
}> = [
  {
    id: "cut",
    name: "Cut",
    description: "No transition. Best for continuous thought.",
    accentColor: "#a8a296"
  },
  {
    id: "fade",
    name: "Legacy Fade",
    description: "Old soft blend. Hidden from new AI picks.",
    accentColor: "#f4f0e8"
  },
  {
    id: "slide",
    name: "Legacy Slide",
    description: "Old panel wipe. Hidden from new AI picks.",
    accentColor: "#7dd3c7"
  },
  {
    id: "scale_pop",
    name: "Scale Pop",
    description: "Quick punch-in flash for emphasis.",
    accentColor: "#b6f36b"
  },
  {
    id: "glow",
    name: "Glow",
    description: "Bright bloom flash for a reveal.",
    accentColor: "#d9ff8c"
  },
  {
    id: "burn",
    name: "Fire Burn",
    description: "Trending flame-edge flash for strong reveals and energy jumps.",
    accentColor: "#f97352"
  },
  {
    id: "glitch",
    name: "Glitch",
    description: "Digital jump for tech, AI, or surprise moments.",
    accentColor: "#ff6bcb"
  },
  {
    id: "whip",
    name: "Whip",
    description: "Fast motion streak for pacing jumps.",
    accentColor: "#7dd3c7"
  },
  {
    id: "zoom_blur",
    name: "Zoom Blur",
    description: "Radial rush into the next section.",
    accentColor: "#b6f36b"
  },
  {
    id: "snap_zoom",
    name: "Snap Zoom",
    description: "Fast punch zoom with a bright edge flash.",
    accentColor: "#f4f0e8"
  },
  {
    id: "motion_blur",
    name: "Motion Blur",
    description: "Directional blur swipe for modern Shorts pacing.",
    accentColor: "#7dd3c7"
  },
  {
    id: "speed_ramp",
    name: "Speed Ramp",
    description: "Velocity streaks for beat cuts, proof points, and big pivots.",
    accentColor: "#38bdf8"
  },
  {
    id: "light_leak",
    name: "Light Leak",
    description: "Film-style color wash for a premium reveal.",
    accentColor: "#ffd166"
  },
  {
    id: "rgb_split",
    name: "RGB Split",
    description: "Chromatic split for AI, code, and tool-call beats.",
    accentColor: "#ff6bcb"
  },
  {
    id: "datamosh",
    name: "Datamosh",
    description: "Blocky digital smear for AI, code, failure, and surprise moments.",
    accentColor: "#a78bfa"
  },
  {
    id: "liquid_warp",
    name: "Liquid Warp",
    description: "A stretchy portal-style warp for dramatic visual switches.",
    accentColor: "#22d3ee"
  },
  {
    id: "shutter",
    name: "Shutter",
    description: "Quick camera shutter blink for proof and example cuts.",
    accentColor: "#f4f0e8"
  }
];

export const FILLER_WORDS = new Set([
  "um",
  "uh",
  "erm",
  "hmm",
  "like",
  "basically",
  "actually",
  "you know",
  "i mean"
]);

type CaptionStyleSeed = Pick<
  CaptionStyle,
  "id" | "name" | "template_category" | "font_family" | "color_main" | "color_highlight" | "color_shadow"
> &
  Partial<Omit<CaptionStyle, "id" | "name" | "template_category" | "font_family" | "color_main" | "color_highlight" | "color_shadow">>;

const captionStyle = (style: CaptionStyleSeed): CaptionStyle => ({
  font_weight: 900,
  font_style: "normal",
  letter_spacing: 0,
  stroke_width: 0,
  background_type: "shadow",
  text_case: "uppercase",
  animation: "pop",
  accent_font_family: null,
  accent_mode: "highlight",
  layout_style: "inline",
  style_tags: ["trend"],
  safe_area_pct: 8,
  max_words_per_chunk: 4,
  max_lines: 2,
  emoji_mode: false,
  is_builtin: true,
  ...style
});

export const BUILTIN_CAPTION_STYLES: CaptionStyle[] = [
  // ---- New ----
  captionStyle({
    id: "claire",
    name: "Claire",
    template_category: "New",
    font_family: "Inter",
    font_weight: 600,
    text_case: "title",
    color_main: "#FFFFFF",
    color_highlight: "#FFE600",
    color_shadow: "#000000",
    animation: "fade",
    max_words_per_chunk: 5,
    style_tags: ["new", "clean", "soft-shadow"]
  }),
  captionStyle({
    id: "michael",
    name: "Michael",
    template_category: "New",
    font_family: "Gabarito",
    font_weight: 600,
    color_main: "#FFFFFF",
    color_highlight: "#FFE600",
    color_shadow: "#FFFFFF",
    max_words_per_chunk: 4,
    style_tags: ["new", "glow"]
  }),
  captionStyle({
    id: "bob",
    name: "Bob",
    template_category: "New",
    font_family: "Caveat",
    font_weight: 700,
    text_case: "title",
    color_main: "#FFFFFF",
    color_highlight: "#FFE600",
    color_shadow: "#000000",
    animation: "pop",
    max_words_per_chunk: 4,
    style_tags: ["new", "handwritten", "soft-shadow"]
  }),
  captionStyle({
    id: "molly",
    name: "Molly",
    template_category: "New",
    font_family: "Inter",
    font_weight: 800,
    text_case: "title",
    background_type: "pill",
    color_main: "#0A0A0A",
    color_highlight: "#0A0A0A",
    color_shadow: "#FFFFFF",
    max_words_per_chunk: 4,
    style_tags: ["new", "boxed"]
  }),

  // ---- Trend ----
  captionStyle({
    id: "kelly-2",
    name: "Kelly 2",
    template_category: "Trend",
    font_family: "Archivo Black",
    font_weight: 400,
    text_case: "title",
    color_main: "#FFFFFF",
    color_highlight: "#FFFFFF",
    color_shadow: "#000000",
    animation: "reveal",
    layout_style: "mixed_script",
    accent_font_family: "EB Garamond",
    max_words_per_chunk: 5,
    max_lines: 3,
    style_tags: ["trend", "premium", "soft-shadow"]
  }),
  captionStyle({
    id: "hormozi-3",
    name: "Hormozi",
    template_category: "Trend",
    font_family: "Montserrat",
    font_weight: 900,
    letter_spacing: -0.01,
    color_main: "#FFFFFF",
    color_highlight: "#FFE600",
    color_shadow: "#000000",
    stroke_width: 1.5,
    max_words_per_chunk: 4,
    style_tags: ["trend", "bold"]
  }),
  captionStyle({
    id: "hormozi-1",
    name: "Hormozi 1",
    template_category: "Trend",
    font_family: "Montserrat",
    font_weight: 900,
    letter_spacing: -0.01,
    color_main: "#FFFFFF",
    color_highlight: "#3BF53B",
    color_shadow: "#000000",
    max_words_per_chunk: 4,
    style_tags: ["trend", "bold", "mega-glow", "multi-highlight"]
  }),
  captionStyle({
    id: "hormozi-2",
    name: "Hormozi 2",
    template_category: "Trend",
    font_family: "Montserrat",
    font_weight: 900,
    letter_spacing: -0.01,
    color_main: "#FFFFFF",
    color_highlight: "#3BF53B",
    color_shadow: "#000000",
    accent_mode: "box",
    max_words_per_chunk: 4,
    style_tags: ["trend", "bold", "mega-glow"]
  }),
  captionStyle({
    id: "hormozi-4",
    name: "Hormozi 4",
    template_category: "Trend",
    font_family: "Anton",
    font_weight: 400,
    letter_spacing: 0.01,
    color_main: "linear-gradient(180deg, #FFE95C 0%, #FFB300 100%)",
    color_highlight: "#FFFFFF",
    color_shadow: "#000000",
    stroke_width: 1.2,
    max_words_per_chunk: 4,
    style_tags: ["trend", "premium", "bold"]
  }),
  captionStyle({
    id: "jess-flame",
    name: "Jess",
    template_category: "Trend",
    font_family: "Montserrat",
    font_weight: 900,
    color_main: "linear-gradient(180deg, #FFB800 0%, #FF6A00 100%)",
    color_highlight: "#FFE600",
    color_shadow: "#FFFFFF",
    stroke_width: 0.8,
    max_words_per_chunk: 4,
    style_tags: ["trend", "premium"]
  }),
  captionStyle({
    id: "beast",
    name: "Beast",
    template_category: "Trend",
    font_family: "Bangers",
    font_weight: 400,
    letter_spacing: 0.02,
    color_main: "#FFFFFF",
    color_highlight: "#FFD400",
    color_shadow: "#000000",
    stroke_width: 2,
    max_words_per_chunk: 3,
    style_tags: ["trend", "bold"]
  }),
  captionStyle({
    id: "lewis",
    name: "Lewis",
    template_category: "Trend",
    font_family: "Gabarito",
    font_weight: 900,
    text_case: "title",
    color_main: "#FFFFFF",
    color_highlight: "#5EE0FF",
    color_shadow: "#000000",
    stroke_width: 1,
    max_words_per_chunk: 3,
    style_tags: ["trend"]
  }),
  captionStyle({
    id: "luke",
    name: "Luke",
    template_category: "Trend",
    font_family: "Montserrat",
    font_weight: 900,
    color_main: "#FFFFFF",
    color_highlight: "#B6F36B",
    color_shadow: "#FFFFFF",
    max_words_per_chunk: 3,
    style_tags: ["trend", "glow"]
  }),
  captionStyle({
    id: "ella",
    name: "Ella",
    template_category: "Trend",
    font_family: "Montserrat",
    font_weight: 900,
    color_main: "#FFFFFF",
    color_highlight: "#FF7AC6",
    color_shadow: "#FFFFFF",
    max_words_per_chunk: 3,
    style_tags: ["trend", "glow"]
  }),
  captionStyle({
    id: "dan",
    name: "Dan",
    template_category: "Trend",
    font_family: "Fira Sans Condensed",
    font_weight: 900,
    font_style: "italic",
    color_main: "#FFFFFF",
    color_highlight: "#FFE600",
    color_shadow: "#000000",
    max_words_per_chunk: 4,
    style_tags: ["trend", "bold", "mega-glow"]
  }),
  captionStyle({
    id: "doug",
    name: "Doug",
    template_category: "Trend",
    font_family: "Anton",
    font_weight: 400,
    letter_spacing: 0.01,
    color_main: "#FFFFFF",
    color_highlight: "#FFE600",
    color_shadow: "#000000",
    max_words_per_chunk: 4,
    style_tags: ["trend", "bold", "soft-shadow"]
  }),
  captionStyle({
    id: "carlos",
    name: "Carlos",
    template_category: "Trend",
    font_family: "Barlow",
    font_weight: 900,
    letter_spacing: 0.02,
    color_main: "#FFFFFF",
    color_highlight: "#5EE0FF",
    color_shadow: "#000000",
    max_words_per_chunk: 4,
    style_tags: ["trend", "soft-shadow"]
  }),
  captionStyle({
    id: "devin",
    name: "Devin",
    template_category: "Trend",
    font_family: "Rubik",
    font_weight: 900,
    color_main: "#FFFFFF",
    color_highlight: "#FFE600",
    color_shadow: "#000000",
    stroke_width: 1,
    max_words_per_chunk: 4,
    style_tags: ["trend", "bold"]
  }),
  captionStyle({
    id: "tracy",
    name: "Tracy",
    template_category: "Trend",
    font_family: "Gabarito",
    font_weight: 900,
    color_main: "#FFFFFF",
    color_highlight: "#FFE600",
    color_shadow: "#FFFFFF",
    max_words_per_chunk: 4,
    style_tags: ["trend", "glow"]
  }),
  captionStyle({
    id: "jack",
    name: "Jack",
    template_category: "Trend",
    font_family: "Inter",
    font_weight: 900,
    text_case: "title",
    color_main: "#FFFFFF",
    color_highlight: "#FFE600",
    color_shadow: "#FFFFFF",
    max_words_per_chunk: 4,
    style_tags: ["trend", "glow"]
  }),
  captionStyle({
    id: "mark",
    name: "Mark",
    template_category: "Trend",
    font_family: "Anton",
    font_weight: 400,
    letter_spacing: 0.02,
    background_type: "outline",
    color_main: "#FFFFFF",
    color_highlight: "#FFFFFF",
    color_shadow: "#FFFFFF",
    stroke_width: 1.2,
    max_words_per_chunk: 3,
    style_tags: ["trend", "premium", "outline"]
  }),
  captionStyle({
    id: "daniel",
    name: "Daniel",
    template_category: "Trend",
    font_family: "Archivo Black",
    font_weight: 400,
    text_case: "title",
    color_main: "#FFFFFF",
    color_highlight: "#FFE600",
    color_shadow: "#000000",
    max_words_per_chunk: 5,
    style_tags: ["trend", "premium", "soft-shadow"]
  }),
  captionStyle({
    id: "leon",
    name: "Leon",
    template_category: "Boxed",
    font_family: "Montserrat",
    font_weight: 900,
    background_type: "pill",
    color_main: "#FFFFFF",
    color_highlight: "#FFE600",
    color_shadow: "#FF5700",
    max_words_per_chunk: 3,
    style_tags: ["boxed", "trend"]
  }),
  captionStyle({
    id: "william",
    name: "William",
    template_category: "Boxed",
    font_family: "Rubik",
    font_weight: 900,
    background_type: "pill",
    color_main: "#111111",
    color_highlight: "#111111",
    color_shadow: "#FFDA18",
    max_words_per_chunk: 3,
    style_tags: ["boxed"]
  }),
  captionStyle({
    id: "dan-2",
    name: "Dan 2",
    template_category: "Boxed",
    font_family: "Anton",
    font_weight: 400,
    background_type: "pill",
    color_main: "#111111",
    color_highlight: "#111111",
    color_shadow: "#FDFD00",
    max_words_per_chunk: 3,
    style_tags: ["boxed", "bold"]
  }),
  captionStyle({
    id: "kendrick",
    name: "Kendrick",
    template_category: "Boxed",
    font_family: "Montserrat",
    font_weight: 800,
    text_case: "title",
    background_type: "pill",
    color_main: "#FFFFFF",
    color_highlight: "#13FD00",
    color_shadow: "#000000",
    max_words_per_chunk: 3,
    style_tags: ["boxed"]
  }),
  captionStyle({
    id: "laura",
    name: "Laura",
    template_category: "Boxed",
    font_family: "EB Garamond",
    font_weight: 800,
    text_case: "title",
    background_type: "pill",
    color_main: "#111111",
    color_highlight: "#111111",
    color_shadow: "#DAF434",
    max_words_per_chunk: 3,
    style_tags: ["boxed", "elegant"]
  }),
  captionStyle({
    id: "caleb",
    name: "Caleb",
    template_category: "Boxed",
    font_family: "Saira",
    font_weight: 600,
    text_case: "title",
    background_type: "pill",
    color_main: "#FFFFFF",
    color_highlight: "#5EE0FF",
    color_shadow: "#000000",
    animation: "fade",
    max_words_per_chunk: 4,
    style_tags: ["boxed", "clean"]
  }),
  captionStyle({
    id: "clean-bold",
    name: "Matt",
    template_category: "Clean",
    font_family: "Archivo Black",
    font_weight: 900,
    text_case: "title",
    color_main: "#FFFFFF",
    color_highlight: "#B6F36B",
    color_shadow: "#000000",
    max_words_per_chunk: 4,
    style_tags: ["clean"]
  }),
  captionStyle({
    id: "karl-minimal",
    name: "Karl",
    template_category: "Clean",
    font_family: "Gabarito",
    font_weight: 600,
    color_main: "#FFFFFF",
    color_highlight: "#FFE600",
    color_shadow: "#000000",
    animation: "fade",
    max_words_per_chunk: 5,
    style_tags: ["clean"]
  }),
  captionStyle({
    id: "iman",
    name: "Iman",
    template_category: "Clean",
    font_family: "Montserrat",
    font_weight: 300,
    text_case: "lowercase",
    letter_spacing: -0.02,
    background_type: "none",
    color_main: "#FFFFFF",
    color_highlight: "#FFFFFF",
    color_shadow: "#000000",
    animation: "fade",
    max_words_per_chunk: 5,
    style_tags: ["clean", "minimal"]
  }),
  captionStyle({
    id: "maya",
    name: "Maya",
    template_category: "Elegant",
    font_family: "DM Serif Display",
    font_weight: 400,
    text_case: "title",
    color_main: "#FEBD03",
    color_highlight: "#FFFFFF",
    color_shadow: "#FE3B03",
    max_words_per_chunk: 3,
    style_tags: ["elegant", "glow"]
  }),
  captionStyle({
    id: "sara",
    name: "Sara",
    template_category: "Elegant",
    font_family: "EB Garamond",
    font_weight: 800,
    text_case: "title",
    color_main: "#FFFFFF",
    color_highlight: "#FFE600",
    color_shadow: "#FFFFFF",
    animation: "fade",
    max_words_per_chunk: 4,
    style_tags: ["elegant", "glow"]
  })
];
