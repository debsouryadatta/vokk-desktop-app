import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  Maximize,
  Minimize,
  Music2,
  Pause,
  Play,
  SeparatorVertical,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { formatClock } from "@/lib/format";
import { EXPORT_PRESETS } from "../../../../core/constants";
import { accentWordIndex, captionCssForStyle, highlightColorForWord } from "../../../../core/captionRender";
import { normalizeAppliedCuts } from "../../../../core/cuts";
import { useEditor } from "./EditorContext";
import type { CSSProperties } from "react";

const SPEEDS = [0.5, 1, 1.25, 1.5, 2];

type PreviewPanelProps = {
  onOpenAudio: () => void;
  onOpenTrim: () => void;
};

export function PreviewPanel({ onOpenAudio, onOpenTrim }: PreviewPanelProps) {
  const { bundle, playback } = useEditor();
  const preset = EXPORT_PRESETS.find((item) => item.id === bundle.project.export_preset) ?? EXPORT_PRESETS[0];
  const selectedTrack = bundle.musicTracks.find((track) => track.local_path === bundle.project.bg_music_path);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-2 px-4 py-3">
        <Button variant="outline" className="max-w-48 shadow-btn" onClick={onOpenAudio}>
          <Music2 className="size-4" />
          <span className="truncate">{selectedTrack ? selectedTrack.title : "Audio"}</span>
        </Button>
        <Button variant="outline" className="shadow-btn" onClick={onOpenTrim}>
          <SeparatorVertical className="size-4" /> Trim
        </Button>
        <div className="flex-1" />
        <span className="rounded-md bg-secondary px-2 py-1 text-xs font-semibold text-muted-foreground">
          {preset.aspectRatio}
        </span>
      </div>

      <VideoStage presetWidth={preset.width} presetHeight={preset.height} />

      <div className="shrink-0 px-4 pt-3 pb-4">
        <SeekBar />
        <div className="mt-2.5 flex items-center gap-1.5">
          <Button
            variant="outline"
            size="icon"
            aria-label={playback.playing ? "Pause" : "Play"}
            className="rounded-full shadow-btn"
            onClick={playback.togglePlay}
          >
            {playback.playing ? <Pause className="size-4" /> : <Play className="size-4" />}
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Back 1 second"
            onClick={() => playback.skip(-1)}
          >
            <SkipBack className="size-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Forward 1 second"
            onClick={() => playback.skip(1)}
          >
            <SkipForward className="size-4" />
          </Button>
          <span className="ml-1 text-[13px] font-medium tabular-nums">
            {formatClock(playback.currentTime)}
            <span className="text-muted-foreground"> / {formatClock(playback.duration)}</span>
          </span>
          <div className="flex-1" />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" className="h-8 gap-0.5 px-2 text-[13px] font-semibold">
                {playback.rate}× <ChevronDown className="size-3.5 text-muted-foreground" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-24">
              {SPEEDS.map((speed) => (
                <DropdownMenuItem key={speed} onSelect={() => playback.setRate(speed)}>
                  {speed}×
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={playback.muted ? "Unmute" : "Mute"}
            onClick={() => playback.setMuted(!playback.muted)}
          >
            {playback.muted ? <VolumeX className="size-4" /> : <Volume2 className="size-4" />}
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Full screen"
            onClick={() => {
              const stage = playback.stageRef.current;
              if (!stage) return;
              if (document.fullscreenElement) void document.exitFullscreen();
              else void stage.requestFullscreen().catch(() => undefined);
            }}
          >
            <Maximize className="size-4" />
          </Button>
        </div>
      </div>
    </div>
  );
}

function VideoStage({ presetWidth, presetHeight }: { presetWidth: number; presetHeight: number }) {
  const { bundle, playback } = useEditor();
  const [frameSize, setFrameSize] = useState({ width: 0, height: 0 });
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const [isFullscreen, setIsFullscreen] = useState(false);
  const ratio = presetWidth / presetHeight;

  useEffect(() => {
    const stage = playback.stageRef.current;
    if (!stage) return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setStageSize({ width: entry.contentRect.width, height: entry.contentRect.height });
      }
    });
    observer.observe(stage);
    return () => observer.disconnect();
  }, [playback.stageRef]);

  useEffect(() => {
    const onChange = () => setIsFullscreen(document.fullscreenElement === playback.stageRef.current);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, [playback.stageRef]);

  // The frame keeps the export aspect ratio in both modes; in fullscreen it is
  // letterboxed inside the stretched stage instead of cropping to the screen.
  useEffect(() => {
    if (!isFullscreen) {
      setFrameSize({ width: stageSize.width, height: stageSize.height });
      return;
    }
    const width = Math.min(stageSize.width, stageSize.height * ratio);
    setFrameSize({ width, height: width / ratio });
  }, [isFullscreen, stageSize, ratio]);

  const style = useMemo(() => {
    const selected = bundle.captionStyles.find((item) => item.id === bundle.project.caption_style_id);
    return selected ?? bundle.captionStyles[0];
  }, [bundle.captionStyles, bundle.project.caption_style_id]);
  const css = useMemo(() => (style ? captionCssForStyle(style) : null), [style]);

  const activeCaption = useMemo(
    () =>
      bundle.captions.find(
        (caption) =>
          caption.is_visible &&
          playback.currentTime >= caption.start_time &&
          playback.currentTime < caption.end_time
      ),
    [bundle.captions, playback.currentTime]
  );

  const words = useMemo(() => {
    if (!activeCaption) return [];
    if (activeCaption.words.length > 0) return activeCaption.words;
    const tokens = activeCaption.text.split(/\s+/).filter(Boolean);
    const step = (activeCaption.end_time - activeCaption.start_time) / Math.max(1, tokens.length);
    return tokens.map((word, index) => ({
      word,
      start: activeCaption.start_time + index * step,
      end: activeCaption.start_time + (index + 1) * step
    }));
  }, [activeCaption]);

  // Restore position and playing state when the media element reloads (the
  // bundle can hand out a new media URL after restores or storage changes).
  const handleLoadedMetadata = useCallback(() => {
    const video = playback.videoRef.current;
    const stable = playback.restoreRef.current;
    if (!video) return;
    if (
      stable.time > 0.1 &&
      Math.abs(video.currentTime - stable.time) > 0.2 &&
      (!Number.isFinite(video.duration) || stable.time < video.duration)
    ) {
      video.currentTime = stable.time;
    }
    if (stable.playing) void video.play().catch(() => undefined);
  }, [playback.videoRef, playback.restoreRef]);

  const captionScale = frameSize.height > 0 ? frameSize.height / presetHeight : 0;

  return (
    <div className="flex min-h-0 flex-1 items-center justify-center px-4">
      <div
        ref={playback.stageRef}
        className={cn(
          "relative overflow-hidden bg-black",
          isFullscreen ? "flex items-center justify-center" : "max-h-full rounded-xl"
        )}
        style={isFullscreen ? undefined : { aspectRatio: `${presetWidth} / ${presetHeight}`, height: "100%", maxWidth: "100%" }}
      >
        <div
          className="relative overflow-hidden"
          style={isFullscreen ? { width: frameSize.width, height: frameSize.height } : { width: "100%", height: "100%" }}
        >
          {bundle.videoUrl ? (
            <video
              ref={playback.videoRef}
              src={bundle.videoUrl}
              playsInline
              onLoadedMetadata={handleLoadedMetadata}
              onClick={playback.togglePlay}
              className="absolute inset-0 h-full w-full cursor-pointer object-cover"
            />
          ) : (
            <div className="absolute inset-0 flex items-center justify-center text-sm text-white/60">
              No video attached
            </div>
          )}
          {bundle.bgMusicUrl ? <audio ref={playback.musicRef} src={bundle.bgMusicUrl} loop /> : null}
          <BrollLayer />
          {activeCaption && css && captionScale > 0 ? (
            // Positioning lives on this wrapper and the entrance animation on the
            // inner element: CSS animations override `transform`, so animating the
            // same node would cancel the centering translate mid-flight and make
            // captions slide in from the side.
            <div
              className="pointer-events-none absolute"
              style={{
                left: `${bundle.project.caption_position_x_pct}%`,
                top: `${bundle.project.caption_position_pct}%`,
                width: "88%",
                transform: "translate(-50%, -50%)",
                fontSize: bundle.project.caption_font_size * captionScale,
                ...(css.container as CSSProperties)
              }}
            >
              <div
                key={activeCaption.id}
                className={
                  style.animation === "fade" || style.animation === "reveal"
                    ? "caption-anim-fade"
                    : style.animation === "slide-up"
                      ? "caption-anim-rise"
                      : "caption-anim-pop"
                }
              >
              {words.map((word, index) => {
                const wordActive = playback.currentTime >= word.start && playback.currentTime < word.end;
                const isReveal = style.animation === "reveal";
                const revealed = !isReveal || playback.currentTime >= word.start;
                const isAccent =
                  style.layout_style === "mixed_script" && index === accentWordIndex(words);
                const highlightCss: CSSProperties =
                  wordActive && !isReveal
                    ? {
                        ...(css.highlightedWord as CSSProperties),
                        // Karaoke palettes cycle per word unless the word sits on a box.
                        ...("backgroundColor" in css.highlightedWord
                          ? {}
                          : { color: highlightColorForWord(style, index) })
                      }
                    : {};
                return (
                  <span key={`${word.word}-${index}`}>
                    <span
                      style={{
                        display: "inline-block",
                        transition: isReveal ? "opacity 120ms ease-out, transform 120ms ease-out" : undefined,
                        ...(css.word as CSSProperties),
                        ...(isAccent ? (css.accentWord as CSSProperties) : {}),
                        ...highlightCss,
                        ...(isReveal
                          ? {
                              opacity: revealed ? 1 : 0,
                              transform: revealed ? "translateY(0)" : "translateY(0.18em)"
                            }
                          : {})
                      }}
                    >
                      {word.word}
                    </span>{" "}
                  </span>
                );
              })}
              </div>
            </div>
          ) : null}
        </div>
        {isFullscreen ? <FullscreenControls /> : null}
      </div>
    </div>
  );
}

/**
 * Full-frame B-roll overlay between the base video and the captions. Videos
 * loop muted in cover mode and follow the main transport.
 */
function BrollLayer() {
  const { bundle, playback } = useEditor();
  const brollVideoRef = useRef<HTMLVideoElement | null>(null);
  const active = useMemo(
    () =>
      bundle.brolls.find(
        (broll) =>
          Boolean(broll.asset_url) &&
          playback.currentTime >= broll.start_time &&
          playback.currentTime < broll.end_time
      ) ?? null,
    [bundle.brolls, playback.currentTime]
  );

  const alignBrollTime = useCallback(
    (element: HTMLVideoElement, broll: { start_time: number }) => {
      const clipLength = Number.isFinite(element.duration) && element.duration > 0 ? element.duration : 0;
      const offset = Math.max(0, playback.currentTime - broll.start_time);
      element.currentTime = clipLength > 0 ? offset % clipLength : offset;
    },
    [playback.currentTime]
  );

  // Follow the transport: play/pause with the main video and stay roughly in
  // sync after seeks (quarter-second buckets keep this cheap).
  const playing = playback.playing;
  const timeBucket = Math.round(playback.currentTime * 4);
  useEffect(() => {
    const element = brollVideoRef.current;
    if (!element || !active || active.asset_type !== "video") return;
    const clipLength = Number.isFinite(element.duration) && element.duration > 0 ? element.duration : 0;
    if (clipLength > 0) {
      const expected = (playback.currentTime - active.start_time) % clipLength;
      if (Math.abs(element.currentTime - expected) > 0.4) element.currentTime = Math.max(0, expected);
    }
    if (playing && element.paused) void element.play().catch(() => undefined);
    else if (!playing && !element.paused) element.pause();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active?.id, playing, timeBucket]);

  if (!active?.asset_url) return null;

  return active.asset_type === "image" ? (
    <img
      key={active.id}
      src={active.asset_url}
      alt=""
      className="pointer-events-none absolute inset-0 h-full w-full object-cover"
    />
  ) : (
    <video
      key={active.id}
      ref={brollVideoRef}
      src={active.asset_url}
      muted
      loop
      playsInline
      onLoadedMetadata={(event) => {
        alignBrollTime(event.currentTarget, active);
        if (playback.playing) void event.currentTarget.play().catch(() => undefined);
      }}
      className="pointer-events-none absolute inset-0 h-full w-full object-cover"
    />
  );
}

/** Overlay controls shown while the stage element is fullscreen. */
function FullscreenControls() {
  const { playback } = useEditor();

  return (
    <div className="absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-black/75 to-transparent px-6 pt-10 pb-5 opacity-0 transition-opacity duration-200 hover:opacity-100 focus-within:opacity-100">
      <Slider
        value={[Math.min(playback.currentTime, playback.duration || 0)]}
        min={0}
        max={Math.max(0.1, playback.duration)}
        step={0.01}
        onValueChange={([value]) => playback.seek(value)}
        aria-label="Seek"
        className="[&_[data-slot=slider-range]]:bg-white [&_[data-slot=slider-track]]:bg-white/25"
      />
      <div className="mt-3 flex items-center gap-2">
        <Button
          variant="ghost"
          size="icon"
          aria-label={playback.playing ? "Pause" : "Play"}
          className="rounded-full bg-white/15 text-white hover:bg-white/25 hover:text-white"
          onClick={playback.togglePlay}
        >
          {playback.playing ? <Pause className="size-4" /> : <Play className="size-4" />}
        </Button>
        <span className="ml-1 text-[13px] font-medium text-white tabular-nums">
          {formatClock(playback.currentTime)}
          <span className="text-white/60"> / {formatClock(playback.duration)}</span>
        </span>
        <div className="flex-1" />
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={playback.muted ? "Unmute" : "Mute"}
          className="text-white hover:bg-white/20 hover:text-white"
          onClick={() => playback.setMuted(!playback.muted)}
        >
          {playback.muted ? <VolumeX className="size-4" /> : <Volume2 className="size-4" />}
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Exit full screen"
          className="text-white hover:bg-white/20 hover:text-white"
          onClick={() => void document.exitFullscreen()}
        >
          <Minimize className="size-4" />
        </Button>
      </div>
    </div>
  );
}

function SeekBar() {
  const { bundle, playback } = useEditor();
  const applied = useMemo(
    () => (playback.duration > 0 ? normalizeAppliedCuts(bundle.cuts, playback.duration) : []),
    [bundle.cuts, playback.duration]
  );

  return (
    <div className="relative">
      {applied.length > 0 ? (
        <div className="pointer-events-none absolute inset-x-0 top-1/2 z-10 h-1 -translate-y-1/2">
          {applied.map((cut, index) => (
            <div
              key={index}
              className="absolute h-full rounded-full bg-primary/60"
              style={{
                left: `${(cut.start_time / playback.duration) * 100}%`,
                width: `${((cut.end_time - cut.start_time) / playback.duration) * 100}%`
              }}
            />
          ))}
        </div>
      ) : null}
      <Slider
        value={[Math.min(playback.currentTime, playback.duration || 0)]}
        min={0}
        max={Math.max(0.1, playback.duration)}
        step={0.01}
        onValueChange={([value]) => playback.seek(value)}
        aria-label="Seek"
        className="[&_[data-slot=slider-range]]:bg-foreground/70 [&_[data-slot=slider-track]]:bg-input"
      />
    </div>
  );
}
