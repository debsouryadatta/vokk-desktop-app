import React, { useMemo, useState } from "react";
import { ArrowLeft, AudioLines, Plus, RotateCcw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { normalizeAppliedCuts } from "../../../../core/cuts";
import { formatRange, formatSeconds, formatClock } from "@/lib/format";
import { useEditor } from "./EditorContext";
import type { CaptionChunk, Cut } from "../../../../core";

/** Word gaps longer than this count as removable silence. */
const SILENCE_GAP_SECONDS = 0.45;
/** Breathing room kept on each side of a detected silence. */
const SILENCE_PADDING_SECONDS = 0.06;

/**
 * Finds pauses between spoken words (and between captions) that are long
 * enough to trim, skipping ranges that already overlap an existing cut.
 */
function detectSilences(captions: CaptionChunk[], cuts: Cut[], duration: number) {
  const words = captions
    .filter((caption) => caption.is_visible)
    .flatMap((caption) =>
      caption.words.length > 0 ? caption.words : [{ word: caption.text, start: caption.start_time, end: caption.end_time }]
    )
    .filter((word) => Number.isFinite(word.start) && Number.isFinite(word.end))
    .sort((a, b) => a.start - b.start);
  if (!words.length) return [];

  const gaps: Array<{ start: number; end: number }> = [];
  let spokenEnd = words[0].end;
  for (const word of words.slice(1)) {
    if (word.start - spokenEnd >= SILENCE_GAP_SECONDS + SILENCE_PADDING_SECONDS * 2) {
      gaps.push({ start: spokenEnd + SILENCE_PADDING_SECONDS, end: word.start - SILENCE_PADDING_SECONDS });
    }
    spokenEnd = Math.max(spokenEnd, word.end);
  }
  if (duration > 0 && duration - spokenEnd >= SILENCE_GAP_SECONDS + SILENCE_PADDING_SECONDS * 2) {
    gaps.push({ start: spokenEnd + SILENCE_PADDING_SECONDS, end: duration - 0.02 });
  }

  const applied = normalizeAppliedCuts(cuts, duration || Number.MAX_SAFE_INTEGER);
  return gaps.filter(
    (gap) => !applied.some((cut) => gap.start < cut.end_time && gap.end > cut.start_time)
  );
}

export function TrimPanel({ onBack }: { onBack: () => void }) {
  const { bundle, mutate, notify, playback } = useEditor();
  const duration = playback.duration;
  const [startText, setStartText] = useState("");
  const [endText, setEndText] = useState("");
  const [confirmingReset, setConfirmingReset] = useState(false);

  const cuts = useMemo(
    () => [...bundle.cuts].sort((a, b) => a.start_time - b.start_time),
    [bundle.cuts]
  );
  const removedSeconds = useMemo(
    () =>
      normalizeAppliedCuts(bundle.cuts, duration || Number.MAX_SAFE_INTEGER).reduce(
        (total, cut) => total + (cut.end_time - cut.start_time),
        0
      ),
    [bundle.cuts, duration]
  );
  const silences = useMemo(
    () => detectSilences(bundle.captions, bundle.cuts, duration),
    [bundle.captions, bundle.cuts, duration]
  );

  function removeSilences() {
    if (!silences.length) return;
    const total = silences.reduce((sum, gap) => sum + (gap.end - gap.start), 0);
    void mutate(() =>
      window.vokk.createCuts(
        bundle.project.id,
        silences.map((gap) => ({
          startTime: gap.start,
          endTime: gap.end,
          transcriptExcerpt: "Silence",
          reason: "silence" as const
        }))
      )
    );
    notify(`Removed ${silences.length} silence${silences.length === 1 ? "" : "s"} · ${formatSeconds(total)}`);
  }

  function addTrim() {
    const start = Number(startText);
    const end = Number(endText);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return;
    setStartText("");
    setEndText("");
    void mutate(() =>
      window.vokk.createCut(bundle.project.id, { startTime: start, endTime: end, transcriptExcerpt: "Manual trim" })
    );
  }

  function resetAll() {
    if (!confirmingReset) {
      setConfirmingReset(true);
      window.setTimeout(() => setConfirmingReset(false), 2500);
      return;
    }
    setConfirmingReset(false);
    void mutate(async () => {
      let next = null;
      for (const cut of bundle.cuts) {
        next = await window.vokk.deleteCut(bundle.project.id, cut.id);
      }
      return next;
    });
    notify("All trims removed");
  }

  return (
    <section className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-border bg-card">
      <div className="flex shrink-0 items-center gap-2 px-4 py-3">
        <Button variant="ghost" size="icon-sm" aria-label="Back to captions" onClick={onBack}>
          <ArrowLeft className="size-4" />
        </Button>
        <h2 className="text-[15px] font-semibold">Trim video</h2>
        <div className="flex-1" />
        <Button
          variant="outline"
          className="shadow-btn disabled:opacity-50"
          disabled={silences.length === 0}
          onClick={removeSilences}
        >
          <AudioLines className="size-3.5" />
          {silences.length > 0 ? `Remove silences (${silences.length})` : "No silences"}
        </Button>
        {cuts.length > 0 ? (
          <Button
            variant={confirmingReset ? "destructive" : "outline"}
            className={confirmingReset ? "" : "shadow-btn"}
            onClick={resetAll}
          >
            <RotateCcw className="size-3.5" /> {confirmingReset ? "Remove all trims?" : "Reset"}
          </Button>
        ) : null}
      </div>

      <div className="mx-4 rounded-xl bg-secondary/60 px-3.5 py-3 text-[13px] leading-5 text-muted-foreground">
        Use the timeline below: <span className="font-semibold text-foreground">split at the playhead</span> (S), then{" "}
        <span className="font-semibold text-foreground">click a section</span> and press{" "}
        <span className="font-semibold text-foreground">Delete</span> to mark it. Press{" "}
        <span className="font-semibold text-foreground">Apply trims</span> to remove every marked section. Click a
        removed section to restore it.
      </div>

      <div className="mx-4 mt-3 flex items-end gap-2 rounded-xl bg-secondary/60 p-3">
        <label className="flex-1 text-xs font-medium text-muted-foreground">
          Start (s)
          <Input
            value={startText}
            onChange={(event) => setStartText(event.target.value)}
            placeholder="0.0"
            inputMode="decimal"
            className="mt-1 h-8 bg-card"
          />
        </label>
        <label className="flex-1 text-xs font-medium text-muted-foreground">
          End (s)
          <Input
            value={endText}
            onChange={(event) => setEndText(event.target.value)}
            onKeyDown={(event) => event.key === "Enter" && addTrim()}
            placeholder="2.5"
            inputMode="decimal"
            className="mt-1 h-8 bg-card"
          />
        </label>
        <Button variant="outline" className="h-8 shadow-btn" onClick={addTrim}>
          <Plus className="size-3.5" /> Trim range
        </Button>
      </div>

      <div className="mx-4 mt-3 flex items-center justify-between text-xs font-medium text-muted-foreground">
        <span>
          {formatClock(Math.max(0, duration - removedSeconds))} kept · {formatSeconds(removedSeconds)} removed
        </span>
        <span>{cuts.length === 1 ? "1 trim" : `${cuts.length} trims`}</span>
      </div>

      <div className="mt-2 min-h-0 flex-1 overflow-y-auto px-4 pb-4 scrollbar-thin">
        {cuts.length === 0 ? (
          <p className="px-1 pt-6 text-center text-sm text-muted-foreground">
            No trims yet. Select a section on the timeline below to remove it.
          </p>
        ) : (
          <div className="space-y-1.5">
            {cuts.map((cut) => (
              <div key={cut.id} className="group flex items-center gap-3 rounded-xl px-3 py-2.5 transition-colors hover:bg-secondary/55">
                <Switch
                  checked={cut.is_applied}
                  aria-label="Apply trim"
                  onCheckedChange={(checked) =>
                    void mutate(() => window.vokk.updateCut(bundle.project.id, cut.id, { isApplied: checked }))
                  }
                />
                <button
                  type="button"
                  className="min-w-0 flex-1 text-left"
                  onClick={() => playback.seek(Math.max(0, cut.start_time - 0.5))}
                >
                  <p className="text-sm font-medium tabular-nums">{formatRange(cut.start_time, cut.end_time)}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {formatSeconds(cut.end_time - cut.start_time)} removed
                    {cut.transcript_excerpt ? ` · ${cut.transcript_excerpt}` : ""}
                  </p>
                </button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Delete trim"
                  className="text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:text-destructive"
                  onClick={() => void mutate(() => window.vokk.deleteCut(bundle.project.id, cut.id))}
                >
                  <Trash2 className="size-4" />
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
