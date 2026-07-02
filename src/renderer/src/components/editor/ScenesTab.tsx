import React, { useMemo } from "react";
import { RotateCcw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { formatSeconds } from "@/lib/format";
import { useEditor } from "./EditorContext";
import { TimeRangePopover } from "./TimeRangePopover";
import type { CaptionChunk, CaptionWord, Cut } from "../../../../core";

export type SceneGroup = {
  id: string;
  start: number;
  end: number;
  words: CaptionWord[];
};

const MAX_SCENE_SECONDS = 5;

export function buildSceneGroups(captions: CaptionChunk[]): SceneGroup[] {
  const scenes: SceneGroup[] = [];
  let current: SceneGroup | null = null;

  for (const caption of captions) {
    const words: CaptionWord[] =
      caption.words.length > 0
        ? caption.words
        : evenWords(caption.text, caption.start_time, caption.end_time);
    if (!current || caption.end_time - current.start > MAX_SCENE_SECONDS) {
      current = { id: caption.id, start: caption.start_time, end: caption.end_time, words: [...words] };
      scenes.push(current);
    } else {
      current.end = Math.max(current.end, caption.end_time);
      current.words.push(...words);
    }
  }
  return scenes;
}

function evenWords(text: string, start: number, end: number): CaptionWord[] {
  const tokens = text.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];
  const step = (end - start) / tokens.length;
  return tokens.map((word, index) => ({
    word,
    start: start + index * step,
    end: start + (index + 1) * step
  }));
}

export function ScenesTab() {
  const { bundle } = useEditor();
  const scenes = useMemo(() => buildSceneGroups(bundle.captions), [bundle.captions]);

  if (scenes.length === 0) {
    return (
      <div className="flex h-full items-center justify-center px-8 text-center text-sm text-muted-foreground">
        Scenes appear once your video has captions.
      </div>
    );
  }

  return (
    <div className="flex flex-col p-4 pt-2">
      {scenes.map((scene, index) => (
        <React.Fragment key={scene.id}>
          {index > 0 ? <div className="mx-auto my-1 h-4 w-px bg-border" /> : null}
          <SceneCard scene={scene} />
        </React.Fragment>
      ))}
      <div className="h-2" />
    </div>
  );
}

function appliedCutsInRange(cuts: Cut[], start: number, end: number): Cut[] {
  return cuts.filter((cut) => cut.is_applied && cut.end_time > start + 0.01 && cut.start_time < end - 0.01);
}

function SceneCard({ scene }: { scene: SceneGroup }) {
  const { bundle, mutate, playback } = useEditor();
  const isActive = playback.currentTime >= scene.start && playback.currentTime < scene.end;
  const sceneCuts = appliedCutsInRange(bundle.cuts, scene.start, scene.end);
  const trimmedSeconds = sceneCuts.reduce(
    (total, cut) => total + (Math.min(cut.end_time, scene.end) - Math.max(cut.start_time, scene.start)),
    0
  );
  const fullyTrimmed = trimmedSeconds >= scene.end - scene.start - 0.05;

  // The visible (kept) range drives the trim popover values.
  const keptStart = sceneCuts.reduce(
    (start, cut) => (cut.start_time <= start + 0.01 ? Math.max(start, cut.end_time) : start),
    scene.start
  );
  const keptEnd = sceneCuts.reduce(
    (end, cut) => (cut.end_time >= end - 0.01 ? Math.min(end, cut.start_time) : end),
    scene.end
  );

  function trimScene(nextStart: number, nextEnd: number) {
    void mutate(async () => {
      let latest = null;
      if (nextStart > scene.start + 0.05) {
        latest = await window.vokk.createCut(bundle.project.id, {
          startTime: scene.start,
          endTime: nextStart,
          transcriptExcerpt: "Scene trim"
        });
      }
      if (nextEnd < scene.end - 0.05) {
        latest = await window.vokk.createCut(bundle.project.id, {
          startTime: nextEnd,
          endTime: scene.end,
          transcriptExcerpt: "Scene trim"
        });
      }
      return latest ?? (await window.vokk.getProjectBundle(bundle.project.id));
    });
  }

  function restoreScene() {
    void mutate(async () => {
      let latest = null;
      for (const cut of sceneCuts) {
        latest = await window.vokk.deleteCut(bundle.project.id, cut.id);
      }
      return latest ?? (await window.vokk.getProjectBundle(bundle.project.id));
    });
  }

  function deleteScene() {
    void mutate(() =>
      window.vokk.createCut(bundle.project.id, {
        startTime: scene.start,
        endTime: scene.end,
        transcriptExcerpt: "Scene removed"
      })
    );
  }

  return (
    <div
      className={cn(
        "group rounded-xl px-3 py-3 transition-colors",
        isActive ? "bg-secondary" : "hover:bg-secondary/55",
        fullyTrimmed && "opacity-55"
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <TimeRangePopover
            heading="Scene duration"
            start={keptStart}
            end={keptEnd}
            minStart={scene.start}
            maxEnd={scene.end}
            disabled={fullyTrimmed}
            onSubmit={trimScene}
          />
          {trimmedSeconds > 0.05 ? (
            <button
              type="button"
              onClick={restoreScene}
              className="flex items-center gap-1 rounded-[5px] bg-primary/10 px-1.5 py-0.5 text-xs font-medium text-primary transition-colors hover:bg-primary/15"
            >
              <RotateCcw className="size-3" />
              {fullyTrimmed ? "Scene removed · Restore" : `${formatSeconds(trimmedSeconds)} trimmed · Restore`}
            </button>
          ) : null}
        </div>
        {!fullyTrimmed ? (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Remove scene"
            className="text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:text-destructive"
            onClick={deleteScene}
          >
            <Trash2 className="size-4" />
          </Button>
        ) : null}
      </div>
      <p className="mt-1.5 text-[15px] leading-7 font-medium">
        {scene.words.map((word, index) => {
          const wordActive = playback.currentTime >= word.start && playback.currentTime < word.end;
          return (
            <React.Fragment key={`${word.word}-${index}`}>
              <button
                type="button"
                onClick={() => playback.seek(word.start)}
                className={cn(
                  "rounded-[4px] px-0.5 transition-colors hover:bg-primary/15",
                  wordActive && "bg-primary text-primary-foreground hover:bg-primary"
                )}
              >
                {word.word}
              </button>{" "}
            </React.Fragment>
          );
        })}
      </p>
    </div>
  );
}
