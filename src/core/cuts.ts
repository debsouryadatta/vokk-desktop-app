import type { Cut } from "./types.js";

export type PlaybackSegment = {
  sourceStart: number;
  sourceEnd: number;
  outputStart: number;
  outputEnd: number;
  duration: number;
};

export function normalizeAppliedCuts(cuts: Cut[], durationSeconds: number): Array<Pick<Cut, "start_time" | "end_time">> {
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) return [];

  const sorted = cuts
    .filter((cut) => cut.is_applied)
    .map((cut) => ({
      start_time: clampTime(cut.start_time, durationSeconds),
      end_time: clampTime(cut.end_time, durationSeconds)
    }))
    .filter((cut) => cut.end_time - cut.start_time > 0.01)
    .sort((a, b) => a.start_time - b.start_time);

  return sorted.reduce<Array<Pick<Cut, "start_time" | "end_time">>>((merged, cut) => {
    const previous = merged.at(-1);
    if (!previous || cut.start_time > previous.end_time + 0.01) {
      merged.push(cut);
      return merged;
    }

    previous.end_time = Math.max(previous.end_time, cut.end_time);
    return merged;
  }, []);
}

export function buildPlaybackSegments(durationSeconds: number, cuts: Cut[]): PlaybackSegment[] {
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) return [];

  const segments: PlaybackSegment[] = [];
  const appliedCuts = normalizeAppliedCuts(cuts, durationSeconds);
  let sourceCursor = 0;
  let outputCursor = 0;

  for (const cut of appliedCuts) {
    if (cut.start_time > sourceCursor) {
      outputCursor = pushPlaybackSegment(segments, sourceCursor, cut.start_time, outputCursor);
    }
    sourceCursor = Math.max(sourceCursor, cut.end_time);
  }

  if (sourceCursor < durationSeconds) {
    pushPlaybackSegment(segments, sourceCursor, durationSeconds, outputCursor);
  }

  return segments;
}

export function sourceRangeToOutputSegments(
  segments: PlaybackSegment[],
  sourceStart: number,
  sourceEnd: number
): PlaybackSegment[] {
  if (sourceEnd <= sourceStart) return [];

  return segments
    .map((segment) => {
      const clippedSourceStart = Math.max(segment.sourceStart, sourceStart);
      const clippedSourceEnd = Math.min(segment.sourceEnd, sourceEnd);
      if (clippedSourceEnd <= clippedSourceStart) return null;

      const outputStart = segment.outputStart + (clippedSourceStart - segment.sourceStart);
      const duration = clippedSourceEnd - clippedSourceStart;
      return {
        sourceStart: clippedSourceStart,
        sourceEnd: clippedSourceEnd,
        outputStart,
        outputEnd: outputStart + duration,
        duration
      };
    })
    .filter((segment): segment is PlaybackSegment => Boolean(segment));
}

function pushPlaybackSegment(
  segments: PlaybackSegment[],
  sourceStart: number,
  sourceEnd: number,
  outputStart: number
) {
  const duration = sourceEnd - sourceStart;
  if (duration <= 0.01) return outputStart;

  segments.push({
    sourceStart,
    sourceEnd,
    outputStart,
    outputEnd: outputStart + duration,
    duration
  });

  return outputStart + duration;
}

function clampTime(time: number, durationSeconds: number) {
  if (!Number.isFinite(time)) return 0;
  return Math.min(durationSeconds, Math.max(0, time));
}
