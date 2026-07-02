import React from "react";
import { CheckCircle2, CircleAlert, FolderOpen, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Progress } from "@/components/ui/progress";
import { EXPORT_PRESETS } from "../../../../core/constants";
import { normalizeAppliedCuts } from "../../../../core/cuts";
import { formatClock } from "@/lib/format";
import { useEditor } from "./EditorContext";

export type ExportPhase = "confirm" | "exporting" | "done" | "error";

type ExportDialogProps = {
  open: boolean;
  phase: ExportPhase;
  error: string | null;
  exportPath: string | null;
  onClose: () => void;
  onStart: () => void;
  onCancel: () => void;
};

export function ExportDialog({ open, phase, error, exportPath, onClose, onStart, onCancel }: ExportDialogProps) {
  const { bundle, playback } = useEditor();
  const project = bundle.project;
  const preset = EXPORT_PRESETS.find((item) => item.id === project.export_preset) ?? EXPORT_PRESETS[0];
  const appliedCuts = bundle.cuts.filter((cut) => cut.is_applied).length;
  const style = bundle.captionStyles.find((item) => item.id === project.caption_style_id) ?? bundle.captionStyles[0];
  const removedSeconds = normalizeAppliedCuts(bundle.cuts, playback.duration || Number.MAX_SAFE_INTEGER).reduce(
    (total, cut) => total + (cut.end_time - cut.start_time),
    0
  );
  const outputDuration = Math.max(0, playback.duration - removedSeconds);

  return (
    <Dialog open={open} onOpenChange={(next) => !next && phase !== "exporting" && onClose()}>
      <DialogContent showCloseButton={phase !== "exporting"}>
        {phase === "confirm" ? (
          <>
            <DialogTitle>Export video</DialogTitle>
            <DialogDescription>Rendered locally on this Mac — nothing leaves your computer.</DialogDescription>
            <dl className="mt-4 space-y-2.5 rounded-xl bg-secondary/60 p-4 text-sm">
              <SummaryRow label="Format">
                {preset.name} · {preset.width}×{preset.height}
              </SummaryRow>
              <SummaryRow label="Duration">
                {formatClock(outputDuration)}
                {removedSeconds > 0.05 ? ` (${formatClock(playback.duration)} before trims)` : ""}
              </SummaryRow>
              <SummaryRow label="Captions">
                {bundle.captions.filter((caption) => caption.is_visible).length} blocks · {style?.name ?? "Default"}
              </SummaryRow>
              <SummaryRow label="Trims">{appliedCuts === 0 ? "None" : `${appliedCuts} applied`}</SummaryRow>
              <SummaryRow label="Music">{project.bg_music_path ? "On" : "Off"}</SummaryRow>
            </dl>
            <div className="mt-5 flex justify-end gap-2">
              <Button variant="ghost" onClick={onClose}>
                Cancel
              </Button>
              <Button onClick={onStart} className="px-5 font-semibold">
                Export
              </Button>
            </div>
          </>
        ) : null}

        {phase === "exporting" ? (
          <>
            <DialogTitle className="flex items-center gap-2">
              <Loader2 className="size-4 animate-spin text-primary" /> Exporting video
            </DialogTitle>
            <DialogDescription>
              {project.export_progress_label ?? "Rendering frames"} — you can keep the app open in the background.
            </DialogDescription>
            <Progress value={project.export_progress_pct} className="mt-5" />
            <p className="mt-2 text-right text-sm font-semibold tabular-nums">{Math.round(project.export_progress_pct)}%</p>
            <div className="mt-3 flex justify-end">
              <Button variant="ghost" onClick={onCancel}>
                Cancel export
              </Button>
            </div>
          </>
        ) : null}

        {phase === "done" ? (
          <>
            <DialogTitle className="flex items-center gap-2">
              <CheckCircle2 className="size-5 text-success" /> Export complete
            </DialogTitle>
            <DialogDescription className="truncate">{exportPath}</DialogDescription>
            {project.error_message?.includes("fallback") ? (
              <p className="mt-3 rounded-lg bg-primary/10 px-3 py-2 text-xs font-medium text-primary">
                The full render failed, so this file is the original video without captions or trims.
                Check the app log for details, then try exporting again.
              </p>
            ) : null}
            <div className="mt-5 flex justify-end gap-2">
              <Button variant="ghost" onClick={onClose}>
                Close
              </Button>
              <Button
                variant="outline"
                className="shadow-btn"
                onClick={() => exportPath && void window.vokk.revealPath(exportPath)}
              >
                <FolderOpen className="size-4" /> Show in Finder
              </Button>
            </div>
          </>
        ) : null}

        {phase === "error" ? (
          <>
            <DialogTitle className="flex items-center gap-2">
              <CircleAlert className="size-5 text-destructive" /> Export failed
            </DialogTitle>
            <DialogDescription>{error ?? "Something went wrong while rendering."}</DialogDescription>
            <div className="mt-5 flex justify-end gap-2">
              <Button variant="ghost" onClick={onClose}>
                Close
              </Button>
              <Button onClick={onStart}>Try again</Button>
            </div>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function SummaryRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="text-right font-medium">{children}</dd>
    </div>
  );
}
