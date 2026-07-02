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

export type VokkRenderProps = {
  videoSrc: string;
  musicSrc: string | null;
  musicVolume: number;
  captions: RenderCaption[];
  playbackSegments: RenderPlaybackSegment[];
  width: number;
  height: number;
  durationInFrames: number;
  fps: number;
  captionFontSize: number;
  captionPositionPct: number;
  captionPositionXPct: number;
  captionStyle: CaptionStyle | null;
};
