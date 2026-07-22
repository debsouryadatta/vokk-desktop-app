import type { CaptionStyle } from "../core/types.js";

export type RenderWord = {
  word: string;
  start: number;
  end: number;
};

export type RenderCaption = {
  text: string;
  startTime: number;
  endTime: number;
  words: RenderWord[];
};

export type RenderPlaybackSegment = {
  sourceStart: number;
  sourceEnd: number;
  outputStart: number;
  outputEnd: number;
};

/** Full-frame B-roll overlay on the output timeline (already cut-mapped). */
export type RenderBroll = {
  src: string;
  type: "video" | "image";
  startTime: number;
  endTime: number;
  /** Seconds into the clip at which this overlay window begins. */
  clipOffset: number;
};

export type VokkRenderProps = {
  videoSrc: string;
  musicSrc: string | null;
  musicVolume: number;
  captions: RenderCaption[];
  playbackSegments: RenderPlaybackSegment[];
  brolls: RenderBroll[];
  width: number;
  height: number;
  durationInFrames: number;
  fps: number;
  captionFontSize: number;
  captionPositionPct: number;
  captionPositionXPct: number;
  captionStyle: CaptionStyle | null;
};
