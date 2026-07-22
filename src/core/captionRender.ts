import type { CaptionStyle } from "./types.js";

/**
 * Shared caption rendering model. Both the renderer preview overlay and the
 * Remotion export composition derive their inline styles from here so the
 * exported video always matches what the editor shows.
 */

export type CaptionCss = {
  container: Record<string, string | number>;
  word: Record<string, string | number>;
  highlightedWord: Record<string, string | number>;
  /** Extra styling for accent words (mixed-script styles like Kelly 2). */
  accentWord: Record<string, string | number>;
};

const FONT_FALLBACK = 'Inter, "Helvetica Neue", Arial, sans-serif';
const SERIF_FALLBACK = '"EB Garamond", Georgia, serif';

/** Karaoke palettes for styles tagged multi-highlight (Hormozi look). */
const MULTI_HIGHLIGHT_COLORS = ["#3BF53B", "#FFE600", "#FF3B30", "#4DA6FF"];

function textTransform(style: CaptionStyle): string {
  if (style.text_case === "uppercase") return "uppercase";
  if (style.text_case === "lowercase") return "lowercase";
  return "capitalize";
}

function isLightColor(hex: string): boolean {
  const value = hex.replace("#", "");
  if (value.length < 6) return false;
  const r = parseInt(value.slice(0, 2), 16);
  const g = parseInt(value.slice(2, 4), 16);
  const b = parseInt(value.slice(4, 6), 16);
  return (r * 299 + g * 587 + b * 114) / 1000 > 150;
}

function contrastInk(hex: string): string {
  return isLightColor(hex) ? "#0A0A0A" : "#FFFFFF";
}

function isGradient(value: string): boolean {
  return value.includes("gradient(");
}

/** Layered text-shadow in em units so it scales with the font size. */
function shadowStack(style: CaptionStyle): string {
  const shadow = style.color_shadow;
  if (style.background_type === "none") return "none";
  if (style.style_tags.includes("soft-shadow")) {
    // Soft ambient drop (Kelly 2 / Daniel / Claire): readable without an outline.
    return `0 0 0.09em rgba(0,0,0,0.85), 0 0.05em 0.18em rgba(0,0,0,0.6)`;
  }
  if (style.style_tags.includes("mega-glow")) {
    // Heavy blurred black halo (Hormozi 1 / 2): many stacked wide shadows.
    return Array.from({ length: 6 }, (_, i) => `0 0 ${(0.28 + i * 0.035).toFixed(3)}em ${shadow}`).join(", ");
  }
  if (isLightColor(shadow)) {
    // Glow look (Luke / Sara / Michael / Tracy): soft halo plus a dark anchor.
    return `0 0 0.02em rgba(0,0,0,0.9), 0 0 0.18em ${shadow}, 0 0.06em 0.24em rgba(0,0,0,0.55)`;
  }
  // Hard outline + drop (Hormozi / Beast / Lewis).
  return [
    `-0.04em -0.04em 0 ${shadow}`,
    `0.04em -0.04em 0 ${shadow}`,
    `-0.04em 0.04em 0 ${shadow}`,
    `0.04em 0.04em 0 ${shadow}`,
    `0.05em 0.08em 0.1em ${shadow}`
  ].join(", ");
}

export function captionCssForStyle(style: CaptionStyle): CaptionCss {
  const isPill = style.background_type === "pill";
  const isOutline = style.background_type === "outline";
  const gradientMain = isGradient(style.color_main);

  const container: Record<string, string | number> = {
    fontFamily: `"${style.font_family}", ${FONT_FALLBACK}`,
    fontWeight: style.font_weight,
    fontStyle: style.font_style,
    letterSpacing: `${style.letter_spacing}em`,
    textTransform: textTransform(style),
    color: gradientMain ? "#FFFFFF" : style.color_main,
    lineHeight: 1.22,
    textAlign: "center"
  };

  const word: Record<string, string | number> = {};
  const highlightedWord: Record<string, string | number> = {
    color: style.color_highlight
  };
  const accentWord: Record<string, string | number> = {};

  if (isPill) {
    word.backgroundColor = style.color_shadow;
    word.borderRadius = "0.16em";
    word.padding = "0.04em 0.22em";
    word.boxDecorationBreak = "clone";
    word.WebkitBoxDecorationBreak = "clone";
    highlightedWord.borderRadius = "0.16em";
    highlightedWord.padding = "0.04em 0.22em";
    highlightedWord.boxDecorationBreak = "clone";
    highlightedWord.WebkitBoxDecorationBreak = "clone";
    if (style.color_main === style.color_highlight) {
      // Boxed styles with a single ink color pop by inverting the active word.
      highlightedWord.backgroundColor = style.color_main;
      highlightedWord.color = style.color_shadow;
    } else {
      // Kendrick-style: the active word moves onto its own colored box.
      highlightedWord.backgroundColor = style.color_highlight;
      highlightedWord.color = contrastInk(style.color_highlight);
    }
  } else if (isOutline) {
    // Hollow letters (Mark): stroke only, the active word gets filled.
    container.color = "transparent";
    container.WebkitTextStroke = `${Math.max(0.5, style.stroke_width) * 0.045}em ${style.color_shadow}`;
    (container as Record<string, string>).paintOrder = "stroke fill";
    container.textShadow = "0 0.06em 0.3em rgba(0,0,0,0.45)";
    highlightedWord.color = style.color_highlight;
  } else {
    container.textShadow = shadowStack(style);
    if (style.stroke_width > 0) {
      container.WebkitTextStroke = `${style.stroke_width * 0.045}em ${style.color_shadow}`;
      (container as Record<string, string>).paintOrder = "stroke fill";
    }
  }

  if (gradientMain) {
    // Gradient ink (Hormozi 4 / Jess): clip the gradient to the glyphs per
    // word. Text-shadow would bleed through the transparent fill, so depth
    // comes from a drop-shadow filter on the rendered pixels instead.
    container.textShadow = "none";
    word.backgroundImage = style.color_main;
    word.WebkitBackgroundClip = "text";
    word.backgroundClip = "text";
    word.color = "transparent";
    word.filter = isLightColor(style.color_shadow)
      ? `drop-shadow(0 0 0.1em ${style.color_shadow}) drop-shadow(0 0.04em 0.08em rgba(0,0,0,0.45))`
      : "drop-shadow(0 0.05em 0.1em rgba(0,0,0,0.6))";
    highlightedWord.backgroundImage = "none";
    highlightedWord.WebkitBackgroundClip = "text";
    highlightedWord.backgroundClip = "text";
  }

  if (style.accent_mode === "box" && !isPill) {
    // The active word pops onto a colored box while the rest stays bare.
    highlightedWord.backgroundColor = style.color_highlight;
    highlightedWord.color = contrastInk(style.color_highlight);
    highlightedWord.borderRadius = "0.14em";
    highlightedWord.padding = "0.02em 0.18em";
    highlightedWord.textShadow = "none";
    highlightedWord.WebkitTextStroke = "0";
  }

  if (style.layout_style === "mixed_script") {
    // Kelly 2: emphasized words switch to an elegant italic serif.
    accentWord.fontFamily = style.accent_font_family
      ? `"${style.accent_font_family}", ${SERIF_FALLBACK}`
      : SERIF_FALLBACK;
    accentWord.fontStyle = "italic";
    accentWord.fontWeight = 700;
    accentWord.textTransform = "none";
    accentWord.letterSpacing = "0em";
  }

  return { container, word, highlightedWord, accentWord };
}

/** Words to display for a caption at a moment in time, with active flag. */
export type TimedWord = {
  word: string;
  start: number;
  end: number;
  highlight?: boolean;
};

export function activeWordIndex(words: TimedWord[], time: number): number {
  for (let i = words.length - 1; i >= 0; i -= 1) {
    if (time >= words[i].start) return i;
  }
  return -1;
}

const ACCENT_STOPWORDS = new Set([
  "about",
  "after",
  "again",
  "because",
  "before",
  "being",
  "between",
  "could",
  "every",
  "going",
  "really",
  "should",
  "their",
  "there",
  "these",
  "thing",
  "things",
  "those",
  "through",
  "where",
  "which",
  "while",
  "would",
  "your",
  "youre"
]);

/**
 * Picks the word that mixed-script styles render in the accent font. Words
 * flagged `highlight` win; otherwise the longest content word is chosen so the
 * emphasis lands deterministically in preview and export.
 */
export function accentWordIndex(words: TimedWord[]): number {
  if (!words.length) return -1;
  const flagged = words.findIndex((word) => word.highlight);
  if (flagged >= 0) return flagged;
  let best = -1;
  let bestLength = 0;
  words.forEach((word, index) => {
    const clean = word.word.toLowerCase().replace(/[^a-z]/g, "");
    if (clean.length < 5 || ACCENT_STOPWORDS.has(clean)) return;
    if (clean.length > bestLength) {
      best = index;
      bestLength = clean.length;
    }
  });
  return best;
}

/** Highlight color for the active word, cycling for multi-highlight styles. */
export function highlightColorForWord(style: CaptionStyle, wordIndex: number): string {
  if (!style.style_tags.includes("multi-highlight")) return style.color_highlight;
  return MULTI_HIGHLIGHT_COLORS[wordIndex % MULTI_HIGHLIGHT_COLORS.length];
}
