import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, Maximize2, Pause, Play, SeparatorVertical, Trash2, ZoomIn, ZoomOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { formatRulerTick, formatSeconds, formatTimecode } from "@/lib/format";
import { normalizeAppliedCuts } from "../../../../core/cuts";
import { useEditor } from "./EditorContext";

const FILM_HEIGHT = 56;
const WAVE_HEIGHT = 28;
const STRIP_HEIGHT = FILM_HEIGHT + WAVE_HEIGHT;
/** Zoom below 1 contracts the strip tighter than fit-to-panel (compact mode). */
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 9.5;
/** Default sits at the middle of the slider so both directions have room. */
const DEFAULT_ZOOM = (MIN_ZOOM + MAX_ZOOM) / 2;
/** Pixels of pointer travel before a press becomes a drag selection. */
const DRAG_THRESHOLD_PX = 5;
/** Snap radius in pixels for drag selection and cut-edge dragging. */
const SNAP_PX = 8;
const MIN_CUT_SECONDS = 0.05;

type TimelineSelection =
  | { type: "range"; start: number; end: number }
  | { type: "cut"; cutId: string; start: number; end: number };

type StagedRange = { start: number; end: number };

type EdgeDrag = {
  cutId: string;
  edge: "start" | "end";
  start: number;
  end: number;
};

/**
 * Submagic-style trim timeline: filmstrip + waveform with a draggable
 * playhead. Split at the playhead, then click a section (or drag a range) and
 * press Delete to mark it for removal; "Apply trims" commits every marked
 * range as one undoable step. Click a removed range to restore it, or drag
 * its edges to fine-tune the cut.
 */
export function TrimTimeline() {
  const { bundle, mutate, notify, playback } = useEditor();
  const duration = playback.duration;
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const [viewportWidth, setViewportWidth] = useState(0);
  const [zoom, setZoom] = useState(DEFAULT_ZOOM);
  const [splits, setSplits] = useState<number[]>([]);
  const [staged, setStaged] = useState<StagedRange[]>([]);
  const [selection, setSelection] = useState<TimelineSelection | null>(null);
  const [edgeDrag, setEdgeDrag] = useState<EdgeDrag | null>(null);

  const contentWidth = Math.max(1, Math.round(viewportWidth * zoom));
  const pps = duration > 0 ? contentWidth / duration : 0;

  const appliedCuts = useMemo(
    () => (duration > 0 ? normalizeAppliedCuts(bundle.cuts, duration) : []),
    [bundle.cuts, duration]
  );

  const removedSeconds = useMemo(
    () => appliedCuts.reduce((total, cut) => total + (cut.end_time - cut.start_time), 0),
    [appliedCuts]
  );

  const segments = useMemo(() => {
    if (duration <= 0) return [];
    const bounds = new Set<number>([0, duration]);
    splits.forEach((split) => split > 0.01 && split < duration - 0.01 && bounds.add(split));
    appliedCuts.forEach((cut) => {
      bounds.add(cut.start_time);
      bounds.add(cut.end_time);
    });
    const sorted = [...bounds].sort((a, b) => a - b);
    const list: Array<{ start: number; end: number; removed: boolean }> = [];
    for (let index = 0; index < sorted.length - 1; index += 1) {
      const start = sorted[index];
      const end = sorted[index + 1];
      if (end - start < 0.01) continue;
      const mid = (start + end) / 2;
      const removed = appliedCuts.some((cut) => mid >= cut.start_time && mid < cut.end_time);
      list.push({ start, end, removed });
    }
    return list;
  }, [splits, appliedCuts, duration]);

  // Reset the local editing state when switching projects.
  useEffect(() => {
    setSplits([]);
    setStaged([]);
    setSelection(null);
    setZoom(DEFAULT_ZOOM);
  }, [bundle.project.id]);

  // Drop selections that mutations (or undo/redo) made stale.
  useEffect(() => {
    setSelection((current) => {
      if (!current) return current;
      if (current.type === "cut" && !bundle.cuts.some((cut) => cut.id === current.cutId && cut.is_applied)) return null;
      return current;
    });
  }, [bundle.cuts]);

  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) setViewportWidth(entry.contentRect.width);
    });
    observer.observe(scroller);
    return () => observer.disconnect();
  }, []);

  const bitmaps = useFilmstripBitmaps(bundle.videoUrl);
  const peaks = useWaveformPeaks(bundle.videoUrl);
  useFilmstripCanvas(contentRef, bitmaps, contentWidth, duration);
  useWaveformCanvas(contentRef, peaks, contentWidth);

  // Keep the playhead visible while playing.
  useEffect(() => {
    if (!playback.playing || duration <= 0) return;
    const scroller = scrollRef.current;
    if (!scroller) return;
    const x = (playback.currentTime / duration) * contentWidth;
    if (x < scroller.scrollLeft + 32 || x > scroller.scrollLeft + viewportWidth - 32) {
      scroller.scrollLeft = Math.max(0, x - viewportWidth * 0.3);
    }
  }, [playback.currentTime, playback.playing, contentWidth, viewportWidth, duration]);

  const timeAtClientX = useCallback(
    (clientX: number) => {
      const content = contentRef.current;
      if (!content || duration <= 0) return 0;
      const rect = content.getBoundingClientRect();
      return Math.min(duration, Math.max(0, ((clientX - rect.left) / rect.width) * duration));
    },
    [duration]
  );

  /** Snaps a time to nearby segment bounds, cut edges, or the playhead. */
  const snapTime = useCallback(
    (time: number) => {
      if (pps <= 0) return time;
      const radius = SNAP_PX / pps;
      const candidates: number[] = [0, duration, playback.currentTime];
      splits.forEach((split) => candidates.push(split));
      staged.forEach((range) => candidates.push(range.start, range.end));
      appliedCuts.forEach((cut) => candidates.push(cut.start_time, cut.end_time));
      let best = time;
      let bestDistance = radius;
      for (const candidate of candidates) {
        const distance = Math.abs(candidate - time);
        if (distance < bestDistance) {
          best = candidate;
          bestDistance = distance;
        }
      }
      return best;
    },
    [pps, duration, playback.currentTime, splits, staged, appliedCuts]
  );

  const scrub = useCallback(
    (event: React.PointerEvent) => {
      event.preventDefault();
      playback.seek(timeAtClientX(event.clientX));
      const onMove = (move: PointerEvent) => playback.seek(timeAtClientX(move.clientX));
      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    },
    [playback, timeAtClientX]
  );

  const addSplit = useCallback(
    (time: number) => {
      const rounded = Math.round(time * 100) / 100;
      if (rounded <= 0.01 || rounded >= duration - 0.01) return;
      setSplits((current) =>
        current.some((split) => Math.abs(split - rounded) < 0.05) ? current : [...current, rounded].sort((a, b) => a - b)
      );
    },
    [duration]
  );

  /**
   * Press on the strip: a drag selects an arbitrary range (with snapping), a
   * plain click selects the section under the pointer, and clicking a range
   * that is already marked for trimming unmarks it.
   */
  const handleStripPointerDown = useCallback(
    (event: React.PointerEvent) => {
      if (event.button !== 0) return;
      const downTime = timeAtClientX(event.clientX);
      const downX = event.clientX;

      let dragging = false;
      const onMove = (move: PointerEvent) => {
        if (!dragging && Math.abs(move.clientX - downX) < DRAG_THRESHOLD_PX) return;
        dragging = true;
        const moveTime = snapTime(timeAtClientX(move.clientX));
        const anchor = snapTime(downTime);
        setSelection({
          type: "range",
          start: Math.min(anchor, moveTime),
          end: Math.max(anchor, moveTime)
        });
      };
      const onUp = (up: PointerEvent) => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        if (dragging) {
          // Discard accidental slivers so Delete never removes a blink.
          setSelection((current) =>
            current?.type === "range" && current.end - current.start < MIN_CUT_SECONDS ? null : current
          );
          return;
        }
        const time = timeAtClientX(up.clientX);
        const stagedHit = staged.find((range) => time >= range.start && time < range.end);
        if (stagedHit) {
          setStaged((current) => current.filter((range) => range !== stagedHit));
          setSelection(null);
          return;
        }
        const segment = segments.find((item) => time >= item.start && time < item.end);
        if (!segment) return;
        if (segment.removed) {
          const cut = bundle.cuts.find((item) => item.is_applied && time >= item.start_time && time < item.end_time);
          if (cut) setSelection({ type: "cut", cutId: cut.id, start: segment.start, end: segment.end });
          return;
        }
        setSelection({ type: "range", start: segment.start, end: segment.end });
        playback.seek(time);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    },
    [segments, staged, bundle.cuts, playback, timeAtClientX, snapTime]
  );

  /** Drag a removed range's edge to fine-tune where the cut starts or ends. */
  const handleEdgePointerDown = useCallback(
    (event: React.PointerEvent, cutId: string, edge: "start" | "end") => {
      event.stopPropagation();
      event.preventDefault();
      const cut = bundle.cuts.find((item) => item.id === cutId);
      if (!cut) return;
      const initial: EdgeDrag = { cutId, edge, start: cut.start_time, end: cut.end_time };
      setEdgeDrag(initial);
      let latest = initial;
      const onMove = (move: PointerEvent) => {
        const time = snapTime(timeAtClientX(move.clientX));
        latest =
          edge === "start"
            ? { ...initial, start: Math.min(Math.max(0, time), initial.end - MIN_CUT_SECONDS) }
            : { ...initial, end: Math.max(Math.min(duration, time), initial.start + MIN_CUT_SECONDS) };
        setEdgeDrag(latest);
      };
      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        setEdgeDrag(null);
        if (Math.abs(latest.start - initial.start) < 0.005 && Math.abs(latest.end - initial.end) < 0.005) return;
        void mutate(() =>
          window.vokk.updateCut(bundle.project.id, cutId, { startTime: latest.start, endTime: latest.end })
        );
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    },
    [bundle.cuts, bundle.project.id, duration, mutate, snapTime, timeAtClientX]
  );

  const stagedSeconds = useMemo(
    () => staged.reduce((total, range) => total + (range.end - range.start), 0),
    [staged]
  );

  /**
   * Restores a removed range immediately; otherwise marks the selected range
   * for trimming. Marked ranges only become cuts when "Apply trims" runs.
   */
  const deleteSelection = useCallback(() => {
    if (!selection) return;
    if (selection.type === "cut") {
      const cutId = selection.cutId;
      setSelection(null);
      void mutate(() => window.vokk.deleteCut(bundle.project.id, cutId));
      return;
    }
    const { start, end } = selection;
    if (duration - removedSeconds - stagedSeconds - (end - start) < MIN_CUT_SECONDS) {
      notify("You can't remove the whole video.");
      return;
    }
    setSelection(null);
    setStaged((current) => {
      const merged = [...current, { start, end }].sort((a, b) => a.start - b.start);
      return merged.reduce<StagedRange[]>((out, range) => {
        const last = out.at(-1);
        if (last && range.start <= last.end + 0.01) last.end = Math.max(last.end, range.end);
        else out.push({ ...range });
        return out;
      }, []);
    });
  }, [selection, duration, removedSeconds, stagedSeconds, bundle.project.id, mutate, notify]);

  /** Commits every marked range as cuts in one batch (one undo entry). */
  const applyStaged = useCallback(() => {
    if (!staged.length) return;
    const ranges = staged;
    setStaged([]);
    setSplits([]);
    setSelection(null);
    void mutate(() =>
      window.vokk.createCuts(
        bundle.project.id,
        ranges.map((range) => ({
          startTime: range.start,
          endTime: range.end,
          transcriptExcerpt: "Timeline trim"
        }))
      )
    );
    notify(ranges.length === 1 ? "Trim applied" : `${ranges.length} trims applied`);
  }, [staged, bundle.project.id, mutate, notify]);

  // Delete/Backspace removes the selection; S splits at the playhead; Esc clears.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
      if (event.key === "s" || event.key === "S") {
        if (event.metaKey || event.ctrlKey || event.altKey) return;
        event.preventDefault();
        addSplit(playback.currentTime);
        return;
      }
      if (event.key === "Escape" && selection) {
        setSelection(null);
        return;
      }
      if (event.key !== "Delete" && event.key !== "Backspace") return;
      if (!selection) return;
      event.preventDefault();
      deleteSelection();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selection, deleteSelection, addSplit, playback.currentTime]);

  const applyZoom = useCallback(
    (next: number) => {
      const clamped = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next));
      const scroller = scrollRef.current;
      if (scroller && duration > 0 && viewportWidth > 0) {
        const centerTime = ((scroller.scrollLeft + viewportWidth / 2) / (viewportWidth * zoom)) * duration;
        window.requestAnimationFrame(() => {
          scroller.scrollLeft = Math.max(0, (centerTime / duration) * viewportWidth * clamped - viewportWidth / 2);
        });
      }
      setZoom(clamped);
    },
    [duration, viewportWidth, zoom]
  );

  const tickInterval = useMemo(() => {
    if (pps <= 0) return 1;
    for (const candidate of [0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300]) {
      if (candidate * pps >= 72) return candidate;
    }
    return 600;
  }, [pps]);

  const ticks = useMemo(() => {
    if (duration <= 0) return [];
    const list: number[] = [];
    for (let time = tickInterval; time < duration; time += tickInterval) list.push(time);
    return list;
  }, [duration, tickInterval]);

  const playheadX = duration > 0 ? (playback.currentTime / duration) * contentWidth : 0;

  /** Applied cuts as rendered, with any in-flight edge drag substituted in. */
  const renderedCuts = useMemo(() => {
    return bundle.cuts
      .filter((cut) => cut.is_applied)
      .map((cut) =>
        edgeDrag && edgeDrag.cutId === cut.id
          ? { id: cut.id, start_time: edgeDrag.start, end_time: edgeDrag.end }
          : { id: cut.id, start_time: cut.start_time, end_time: cut.end_time }
      );
  }, [bundle.cuts, edgeDrag]);

  return (
    <div className="rounded-2xl border border-border bg-card">
      <div className="flex items-center gap-1.5 px-3 py-2">
        <Tooltip delayDuration={350}>
          <TooltipTrigger asChild>
            <Button
              variant="outline"
              size="icon"
              aria-label="Split at playhead"
              className="shadow-btn"
              onClick={() => addSplit(playback.currentTime)}
            >
              <SeparatorVertical className="size-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Split at the playhead (S)</TooltipContent>
        </Tooltip>
        <Tooltip delayDuration={350}>
          <TooltipTrigger asChild>
            <Button
              variant="outline"
              size="icon"
              aria-label={selection?.type === "cut" ? "Restore removed section" : "Mark selected section for trimming"}
              className="shadow-btn disabled:opacity-40"
              disabled={!selection}
              onClick={deleteSelection}
            >
              <Trash2 className="size-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>
            {selection?.type === "cut" ? "Restore this removed section" : "Mark the selected section for trimming (⌫)"}
          </TooltipContent>
        </Tooltip>
        {staged.length > 0 ? (
          <Button className="ml-1 h-8" onClick={applyStaged}>
            <Check className="size-3.5" />
            Apply trims ({staged.length})
          </Button>
        ) : null}

        <div className="mx-2 h-5 w-px bg-border" />

        <Button
          variant="outline"
          size="icon"
          aria-label={playback.playing ? "Pause" : "Play"}
          className="rounded-full shadow-btn"
          onClick={playback.togglePlay}
        >
          {playback.playing ? <Pause className="size-4" /> : <Play className="size-4" />}
        </Button>
        <span className="ml-1.5 text-[13px] font-medium tabular-nums">
          {formatTimecode(playback.currentTime)}
          <span className="text-muted-foreground"> / {formatTimecode(duration)}</span>
        </span>
        {removedSeconds > 0.01 ? (
          <span className="ml-2 rounded-md bg-secondary px-1.5 py-0.5 text-[11px] font-semibold text-muted-foreground tabular-nums">
            Output {formatTimecode(Math.max(0, duration - removedSeconds))} · −{formatSeconds(removedSeconds)}
          </span>
        ) : null}

        <div className="flex-1" />

        <Button variant="ghost" size="icon-sm" aria-label="Zoom out" onClick={() => applyZoom(zoom - 1)}>
          <ZoomOut className="size-4" />
        </Button>
        <Slider
          value={[zoom]}
          min={MIN_ZOOM}
          max={MAX_ZOOM}
          step={0.25}
          onValueChange={([value]) => applyZoom(value)}
          aria-label="Timeline zoom"
          className="w-28"
        />
        <Button variant="ghost" size="icon-sm" aria-label="Zoom in" onClick={() => applyZoom(zoom + 1)}>
          <ZoomIn className="size-4" />
        </Button>
        <Button variant="outline" className="ml-1 h-8 shadow-btn" onClick={() => applyZoom(1)}>
          <Maximize2 className="size-3.5" /> Fit
        </Button>
      </div>

      <div ref={scrollRef} className="overflow-x-auto overflow-y-hidden px-3 pb-3 scrollbar-thin">
        {duration > 0 ? (
          <div ref={contentRef} className="relative" style={{ width: contentWidth }}>
            {/* Ruler */}
            <div className="relative h-5 cursor-ew-resize select-none" onPointerDown={scrub}>
              {ticks.map((time) => (
                <span
                  key={time}
                  className="absolute top-0 -translate-x-1/2 text-[10px] font-medium text-muted-foreground tabular-nums"
                  style={{ left: (time / duration) * contentWidth }}
                >
                  {formatRulerTick(time, tickInterval)}
                </span>
              ))}
            </div>

            {/* Strip */}
            <div
              className="relative cursor-pointer overflow-hidden rounded-lg"
              style={{ height: STRIP_HEIGHT }}
              onPointerDown={handleStripPointerDown}
            >
              <canvas data-role="filmstrip" className="block" style={{ width: contentWidth, height: FILM_HEIGHT }} />
              <canvas data-role="waveform" className="block" style={{ width: contentWidth, height: WAVE_HEIGHT }} />

              {/* Removed ranges */}
              {renderedCuts.map((cut) => {
                const left = (cut.start_time / duration) * contentWidth;
                const width = Math.max(6, ((cut.end_time - cut.start_time) / duration) * contentWidth);
                const isSelected = selection?.type === "cut" && selection.cutId === cut.id;
                return (
                  <div
                    key={cut.id}
                    className={cn(
                      "trim-removed-hatch absolute top-0 h-full",
                      "border-x-2 border-destructive/80 bg-destructive/10",
                      isSelected && "ring-2 ring-destructive ring-inset"
                    )}
                    style={{ left, width }}
                  >
                    {width >= 52 ? (
                      <span className="pointer-events-none absolute top-1 left-1/2 -translate-x-1/2 rounded bg-destructive px-1.5 py-0.5 text-[10px] font-bold text-white tabular-nums shadow-sm">
                        −{formatSeconds(cut.end_time - cut.start_time)}
                      </span>
                    ) : null}
                    {/* Edge handles */}
                    <div
                      className="absolute top-0 -left-1 h-full w-2.5 cursor-ew-resize"
                      onPointerDown={(event) => handleEdgePointerDown(event, cut.id, "start")}
                    >
                      <div className="absolute top-1/2 left-1 h-7 w-1 -translate-y-1/2 rounded-full bg-destructive shadow-sm" />
                    </div>
                    <div
                      className="absolute top-0 -right-1 h-full w-2.5 cursor-ew-resize"
                      onPointerDown={(event) => handleEdgePointerDown(event, cut.id, "end")}
                    >
                      <div className="absolute top-1/2 right-1 h-7 w-1 -translate-y-1/2 rounded-full bg-destructive shadow-sm" />
                    </div>
                  </div>
                );
              })}

              {/* Split boundaries */}
              {splits.map((split) => (
                <div
                  key={split}
                  className="pointer-events-none absolute top-0 h-full w-px bg-white/90"
                  style={{ left: (split / duration) * contentWidth }}
                >
                  <span className="absolute top-0 left-1/2 size-1.5 -translate-x-1/2 rounded-full bg-white" />
                </div>
              ))}

              {/* Ranges marked for trimming, pending Apply */}
              {staged.map((range, index) => {
                const left = (range.start / duration) * contentWidth;
                const width = Math.max(4, ((range.end - range.start) / duration) * contentWidth);
                return (
                  <div
                    key={`${range.start}-${range.end}-${index}`}
                    className="absolute top-0 h-full border-2 border-dashed border-primary bg-primary/20"
                    style={{ left, width }}
                  >
                    {width >= 88 ? (
                      <span className="pointer-events-none absolute top-1 left-1/2 -translate-x-1/2 rounded bg-primary px-1.5 py-0.5 text-[10px] font-bold whitespace-nowrap text-primary-foreground tabular-nums shadow-sm">
                        −{formatSeconds(range.end - range.start)} · pending
                      </span>
                    ) : null}
                  </div>
                );
              })}

              {/* Selection highlight */}
              {selection ? (
                <div
                  className={cn(
                    "pointer-events-none absolute top-0 h-full rounded-[4px] border-2",
                    selection.type === "cut" ? "border-destructive bg-destructive/10" : "border-primary bg-primary/15"
                  )}
                  style={{
                    left: (selection.start / duration) * contentWidth,
                    width: Math.max(3, ((selection.end - selection.start) / duration) * contentWidth)
                  }}
                >
                  {selection.type === "range" &&
                  ((selection.end - selection.start) / duration) * contentWidth >= 76 ? (
                    <span className="absolute -top-0.5 left-1/2 -translate-x-1/2 rounded-b bg-primary px-1.5 py-0.5 text-[10px] font-bold text-primary-foreground tabular-nums whitespace-nowrap">
                      {formatSeconds(selection.end - selection.start)} · ⌫ to mark
                    </span>
                  ) : null}
                </div>
              ) : null}

            </div>

            {/* Playhead */}
            <div
              className="absolute top-0 bottom-0 z-10 cursor-ew-resize"
              style={{ left: Math.min(contentWidth - 1, Math.max(0, playheadX)), width: 0 }}
              onPointerDown={scrub}
            >
              <div className="absolute top-0 bottom-0 -left-px w-0.5 bg-primary" />
              <div className="absolute -top-0.5 left-1/2 -translate-x-1/2 border-x-[5px] border-t-[7px] border-x-transparent border-t-primary" />
            </div>
          </div>
        ) : (
          <p className="py-8 text-center text-sm text-muted-foreground">Import a video to trim it on the timeline.</p>
        )}
      </div>
    </div>
  );
}

/** Samples video frames once per source into ImageBitmaps for the filmstrip. */
function useFilmstripBitmaps(videoUrl: string | null) {
  const [bitmaps, setBitmaps] = useState<Array<{ time: number; bitmap: ImageBitmap }>>([]);

  useEffect(() => {
    setBitmaps([]);
    if (!videoUrl) return;
    let cancelled = false;
    const video = document.createElement("video");
    video.src = videoUrl;
    video.muted = true;
    video.preload = "auto";

    const waitFor = (eventName: string) =>
      new Promise<void>((resolve, reject) => {
        const onDone = () => {
          cleanup();
          resolve();
        };
        const onError = () => {
          cleanup();
          reject(new Error("video error"));
        };
        const cleanup = () => {
          video.removeEventListener(eventName, onDone);
          video.removeEventListener("error", onError);
        };
        video.addEventListener(eventName, onDone, { once: true });
        video.addEventListener("error", onError, { once: true });
      });

    const run = async () => {
      await waitFor("loadeddata");
      const duration = Number.isFinite(video.duration) ? video.duration : 0;
      if (!duration || cancelled) return;
      const count = Math.min(48, Math.max(10, Math.ceil(duration / 2)));
      const height = 96;
      const width = Math.max(2, Math.round((video.videoWidth / Math.max(1, video.videoHeight)) * height));
      const frames: Array<{ time: number; bitmap: ImageBitmap }> = [];
      for (let index = 0; index < count; index += 1) {
        if (cancelled) return;
        const time = ((index + 0.5) / count) * duration;
        video.currentTime = time;
        await waitFor("seeked");
        if (cancelled) return;
        try {
          const bitmap = await createImageBitmap(video, { resizeWidth: width, resizeHeight: height });
          frames.push({ time, bitmap });
          setBitmaps([...frames]);
        } catch {
          return;
        }
      }
    };

    void run().catch(() => undefined);
    return () => {
      cancelled = true;
      video.removeAttribute("src");
      video.load();
    };
  }, [videoUrl]);

  return bitmaps;
}

/** Decodes the source audio into peak buckets for the waveform band. */
function useWaveformPeaks(videoUrl: string | null) {
  const [peaks, setPeaks] = useState<Float32Array | null>(null);

  useEffect(() => {
    setPeaks(null);
    if (!videoUrl) return;
    let cancelled = false;

    const run = async () => {
      const response = await fetch(videoUrl);
      const length = Number(response.headers.get("content-length") ?? 0);
      if (length > 250 * 1024 * 1024) return;
      const buffer = await response.arrayBuffer();
      if (cancelled) return;
      const context = new AudioContext();
      try {
        const audio = await context.decodeAudioData(buffer);
        if (cancelled) return;
        const channel = audio.getChannelData(0);
        const buckets = 2400;
        const step = Math.max(1, Math.floor(channel.length / buckets));
        const result = new Float32Array(buckets);
        for (let index = 0; index < buckets; index += 1) {
          let max = 0;
          const start = index * step;
          const end = Math.min(channel.length, start + step);
          for (let position = start; position < end; position += 16) {
            const value = Math.abs(channel[position]);
            if (value > max) max = value;
          }
          result[index] = max;
        }
        setPeaks(result);
      } finally {
        void context.close().catch(() => undefined);
      }
    };

    void run().catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [videoUrl]);

  return peaks;
}

function useFilmstripCanvas(
  contentRef: React.RefObject<HTMLDivElement | null>,
  bitmaps: Array<{ time: number; bitmap: ImageBitmap }>,
  contentWidth: number,
  duration: number
) {
  useEffect(() => {
    const canvas = contentRef.current?.querySelector<HTMLCanvasElement>('canvas[data-role="filmstrip"]');
    if (!canvas || contentWidth <= 1) return;
    const scale = Math.min(window.devicePixelRatio || 1, 28000 / contentWidth);
    canvas.width = Math.round(contentWidth * scale);
    canvas.height = Math.round(FILM_HEIGHT * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.scale(scale, scale);
    ctx.fillStyle = "#202126";
    ctx.fillRect(0, 0, contentWidth, FILM_HEIGHT);
    if (!bitmaps.length || duration <= 0) return;

    const tileWidth = 80;
    for (let x = 0; x < contentWidth; x += tileWidth) {
      const centerTime = ((x + tileWidth / 2) / contentWidth) * duration;
      const nearest = bitmaps.reduce((best, item) =>
        Math.abs(item.time - centerTime) < Math.abs(best.time - centerTime) ? item : best
      );
      const bitmap = nearest.bitmap;
      const width = Math.min(tileWidth, contentWidth - x);
      const targetRatio = width / FILM_HEIGHT;
      const sourceRatio = bitmap.width / bitmap.height;
      let sx = 0;
      let sy = 0;
      let sw = bitmap.width;
      let sh = bitmap.height;
      if (sourceRatio > targetRatio) {
        sw = bitmap.height * targetRatio;
        sx = (bitmap.width - sw) / 2;
      } else {
        sh = bitmap.width / targetRatio;
        sy = (bitmap.height - sh) / 2;
      }
      ctx.drawImage(bitmap, sx, sy, sw, sh, x, 0, width, FILM_HEIGHT);
    }
  }, [contentRef, bitmaps, contentWidth, duration]);
}

function useWaveformCanvas(
  contentRef: React.RefObject<HTMLDivElement | null>,
  peaks: Float32Array | null,
  contentWidth: number
) {
  useEffect(() => {
    const canvas = contentRef.current?.querySelector<HTMLCanvasElement>('canvas[data-role="waveform"]');
    if (!canvas || contentWidth <= 1) return;
    const scale = Math.min(window.devicePixelRatio || 1, 28000 / contentWidth);
    canvas.width = Math.round(contentWidth * scale);
    canvas.height = Math.round(WAVE_HEIGHT * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.scale(scale, scale);
    ctx.fillStyle = "#dbeafe";
    ctx.fillRect(0, 0, contentWidth, WAVE_HEIGHT);
    if (!peaks) return;

    ctx.fillStyle = "rgba(37, 99, 235, 0.55)";
    const mid = WAVE_HEIGHT / 2;
    for (let x = 0; x < contentWidth; x += 2) {
      const bucket = Math.min(peaks.length - 1, Math.floor((x / contentWidth) * peaks.length));
      const magnitude = Math.max(0.04, Math.min(1, peaks[bucket] * 1.6));
      const barHeight = magnitude * (WAVE_HEIGHT - 6);
      ctx.fillRect(x, mid - barHeight / 2, 1.4, barHeight);
    }
  }, [contentRef, peaks, contentWidth]);
}
