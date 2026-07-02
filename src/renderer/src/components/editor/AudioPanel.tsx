import React, { useMemo, useRef, useState } from "react";
import { ArrowLeft, Check, Music2, Pause, Play, Search, VolumeX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Slider } from "@/components/ui/slider";
import { cn } from "@/lib/utils";
import { formatClock } from "@/lib/format";
import { useEditor } from "./EditorContext";

export function AudioPanel({ onBack }: { onBack: () => void }) {
  const { bundle, mutate } = useEditor();
  const [category, setCategory] = useState("All");
  const [query, setQuery] = useState("");
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const tracks = bundle.musicTracks;
  const selectedPath = bundle.project.bg_music_path;
  const categories = useMemo(
    () => ["All", ...Array.from(new Set(tracks.map((track) => track.category))).sort()],
    [tracks]
  );
  const visible = useMemo(
    () =>
      tracks.filter((track) => {
        if (category !== "All" && track.category !== category) return false;
        if (!query.trim()) return true;
        const haystack = `${track.title} ${track.artist}`.toLowerCase();
        return haystack.includes(query.trim().toLowerCase());
      }),
    [tracks, category, query]
  );

  function selectTrack(path: string | null) {
    setPreviewPlaying(false);
    audioRef.current?.pause();
    void mutate(() => window.vokk.updateProject(bundle.project.id, { bgMusicPath: path }));
  }

  function togglePreview() {
    const audio = audioRef.current;
    if (!audio) return;
    if (previewPlaying) {
      audio.pause();
      setPreviewPlaying(false);
    } else {
      void audio.play().then(() => setPreviewPlaying(true)).catch(() => setPreviewPlaying(false));
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-2 px-4 py-3">
        <Button variant="ghost" size="icon-sm" aria-label="Back to preview" onClick={onBack}>
          <ArrowLeft className="size-4" />
        </Button>
        <h2 className="text-[15px] font-semibold">Edit audio</h2>
      </div>

      <div className="shrink-0 px-4">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search music"
            className="h-9 bg-card pl-8"
          />
        </div>
        <div className="mt-2.5 flex flex-wrap gap-1">
          {categories.map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => setCategory(item)}
              className={cn(
                "rounded-md px-2.5 py-1 text-[13px] font-medium capitalize transition-colors",
                category === item
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:bg-secondary hover:text-foreground"
              )}
            >
              {item}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-3 min-h-0 flex-1 overflow-y-auto px-4 pb-4 scrollbar-thin">
        <button
          type="button"
          onClick={() => selectTrack(null)}
          className={cn(
            "mb-2 flex w-full items-center gap-3 rounded-xl border border-transparent bg-secondary/60 px-3 py-2.5 text-left transition-colors hover:bg-secondary",
            !selectedPath && "border-primary/60 bg-primary/5"
          )}
        >
          <span className="flex size-8 items-center justify-center rounded-lg bg-card shadow-btn">
            <VolumeX className="size-4 text-muted-foreground" />
          </span>
          <span className="flex-1 text-sm font-medium">No music</span>
          {!selectedPath ? <Check className="size-4 text-primary" /> : null}
        </button>

        <div className="grid grid-cols-1 gap-2 2xl:grid-cols-2">
          {visible.map((track) => {
            const selected = track.local_path === selectedPath;
            return (
              <div
                key={track.id}
                role="button"
                tabIndex={0}
                onClick={() => !selected && selectTrack(track.local_path)}
                onKeyDown={(event) => event.key === "Enter" && !selected && selectTrack(track.local_path)}
                className={cn(
                  "flex cursor-pointer items-center gap-3 rounded-xl border border-transparent bg-secondary/60 px-3 py-2.5 transition-colors hover:bg-secondary",
                  selected && "border-primary/60 bg-primary/5"
                )}
              >
                {selected && bundle.bgMusicUrl ? (
                  <Button
                    variant="outline"
                    size="icon-sm"
                    aria-label={previewPlaying ? "Pause preview" : "Play preview"}
                    className="shrink-0 rounded-full shadow-btn"
                    onClick={(event) => {
                      event.stopPropagation();
                      togglePreview();
                    }}
                  >
                    {previewPlaying ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
                  </Button>
                ) : (
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-card shadow-btn">
                    <Music2 className="size-3.5 text-muted-foreground" />
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{track.title}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {track.artist}
                    {track.duration_seconds ? ` · ${formatClock(track.duration_seconds)}` : ""}
                  </p>
                </div>
                {selected ? <Check className="size-4 shrink-0 text-primary" /> : null}
              </div>
            );
          })}
        </div>
      </div>

      {selectedPath ? (
        <div className="shrink-0 border-t border-border px-4 py-3.5">
          <MusicVolume />
          {bundle.bgMusicUrl ? (
            <audio
              ref={audioRef}
              src={bundle.bgMusicUrl}
              loop
              onEnded={() => setPreviewPlaying(false)}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function MusicVolume() {
  const { bundle, mutate } = useEditor();
  const [volume, setVolume] = useState<number | null>(null);
  const value = volume ?? Math.round(bundle.project.bg_music_volume * 100);

  return (
    <div className="flex items-center gap-3">
      <span className="w-24 shrink-0 text-[13px] font-medium text-muted-foreground">Music volume</span>
      <Slider
        value={[value]}
        min={0}
        max={100}
        step={1}
        onValueChange={([next]) => setVolume(next)}
        onValueCommit={([next]) => {
          setVolume(null);
          void mutate(() => window.vokk.updateProject(bundle.project.id, { bgMusicVolume: next / 100 }));
        }}
      />
      <span className="w-12 shrink-0 text-right text-[13px] font-medium tabular-nums">{value}%</span>
    </div>
  );
}
