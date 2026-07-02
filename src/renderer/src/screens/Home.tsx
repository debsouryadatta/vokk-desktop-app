import React, { useState } from "react";
import { Clapperboard, Film, Loader2, Plus, Trash2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { formatClock, formatDate } from "@/lib/format";
import { EXPORT_PRESETS } from "../../../core/constants";
import type { DesktopState } from "../../../shared/api";
import type { Project, ProjectStatus } from "../../../core";

type HomeProps = {
  state: DesktopState;
  creating: boolean;
  onImport: () => void;
  onCreateFromSample: (path: string, name: string) => void;
  onOpen: (projectId: string) => void;
  onDelete: (projectId: string) => void;
};

const STATUS_LABEL: Record<ProjectStatus, string> = {
  uploading: "Importing",
  processing: "Processing",
  ready: "Draft",
  exporting: "Exporting",
  exported: "Exported",
  error: "Error"
};

const IS_MAC = window.vokk.platform === "darwin";

export function Home({ state, creating, onImport, onCreateFromSample, onOpen, onDelete }: HomeProps) {
  const projects = state.projects;

  return (
    <div className="flex h-full flex-col">
      <header
        className={cn(
          "app-drag flex h-12 shrink-0 items-center gap-2 border-b border-border bg-card px-5",
          IS_MAC && "pl-[84px]"
        )}
      >
        <span className="flex size-6 items-center justify-center rounded-md bg-primary">
          <Clapperboard className="size-3.5 text-primary-foreground" />
        </span>
        <span className="text-[14px] font-bold tracking-tight">VOKK</span>
        <div className="flex-1" />
        <span className="text-xs font-medium text-muted-foreground">Local video editor</span>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto scrollbar-thin">
        <div className="mx-auto w-full max-w-5xl px-6 py-8">
          <div className="flex items-center justify-between">
            <h1 className="text-xl font-bold tracking-tight">Your projects</h1>
            <Button onClick={onImport} disabled={creating} className="font-semibold">
              {creating ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />} New project
            </Button>
          </div>

          <button
            type="button"
            onClick={onImport}
            disabled={creating}
            className={cn(
              "mt-5 flex w-full items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-border bg-card py-9 transition-colors",
              "hover:border-primary/50 hover:bg-primary/[0.03] disabled:pointer-events-none disabled:opacity-60"
            )}
          >
            <span className="flex size-10 items-center justify-center rounded-xl bg-secondary">
              <Upload className="size-5 text-muted-foreground" />
            </span>
            <span className="text-left">
              <span className="block text-sm font-semibold">Import a video</span>
              <span className="block text-xs text-muted-foreground">MP4, MOV or WebM — captions, scenes and trims stay on this Mac</span>
            </span>
          </button>

          {state.sampleVideos.length > 0 ? (
            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-medium text-muted-foreground">Try a sample:</span>
              {state.sampleVideos.slice(0, 4).map((sample) => (
                <button
                  key={sample.id}
                  type="button"
                  disabled={creating}
                  onClick={() => onCreateFromSample(sample.path, sample.name)}
                  className="rounded-md bg-secondary px-2 py-1 text-xs font-medium transition-colors hover:bg-accent disabled:opacity-60"
                >
                  {sample.name}
                </button>
              ))}
            </div>
          ) : null}

          {projects.length > 0 ? (
            <div className="mt-8 grid grid-cols-2 gap-4 lg:grid-cols-3 xl:grid-cols-4">
              {projects.map((project) => (
                <ProjectCard key={project.id} project={project} onOpen={onOpen} onDelete={onDelete} />
              ))}
            </div>
          ) : (
            <p className="mt-10 text-center text-sm text-muted-foreground">
              No projects yet — import a video to get started.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

function ProjectCard({
  project,
  onOpen,
  onDelete
}: {
  project: Project;
  onOpen: (projectId: string) => void;
  onDelete: (projectId: string) => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const preset = EXPORT_PRESETS.find((item) => item.id === project.export_preset);

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onOpen(project.id)}
      onKeyDown={(event) => event.key === "Enter" && onOpen(project.id)}
      className="group cursor-pointer overflow-hidden rounded-2xl border border-border bg-card transition-all hover:-translate-y-0.5 hover:shadow-pop"
    >
      <div className="relative flex aspect-video items-center justify-center overflow-hidden bg-[linear-gradient(135deg,#26272b,#3c3d44)]">
        {project.thumbnail_url ? (
          <img
            src={project.thumbnail_url}
            alt=""
            draggable={false}
            className="absolute inset-0 h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
          />
        ) : (
          <Film className="size-7 text-white/35" />
        )}
        {project.duration_seconds ? (
          <span className="absolute right-2 bottom-2 rounded-md bg-black/60 px-1.5 py-0.5 text-[11px] font-semibold text-white tabular-nums">
            {formatClock(project.duration_seconds)}
          </span>
        ) : null}
        <button
          type="button"
          aria-label={confirming ? "Confirm delete" : "Delete project"}
          onClick={(event) => {
            event.stopPropagation();
            if (confirming) onDelete(project.id);
            else {
              setConfirming(true);
              window.setTimeout(() => setConfirming(false), 2500);
            }
          }}
          className={cn(
            "absolute top-2 right-2 flex h-7 items-center justify-center rounded-lg px-1.5 text-white opacity-0 transition-all group-hover:opacity-100",
            confirming ? "bg-destructive text-xs font-semibold" : "bg-black/55 hover:bg-destructive"
          )}
        >
          {confirming ? "Delete?" : <Trash2 className="size-3.5" />}
        </button>
      </div>
      <div className="p-3">
        <p className="truncate text-sm font-semibold">{project.title}</p>
        <div className="mt-1.5 flex items-center gap-1.5">
          <StatusPill status={project.status} />
          <span className="text-xs text-muted-foreground">{preset?.aspectRatio ?? project.aspect_ratio}</span>
          <span className="flex-1" />
          <span className="text-xs text-muted-foreground">{formatDate(project.created_at)}</span>
        </div>
      </div>
    </div>
  );
}

function StatusPill({ status }: { status: ProjectStatus }) {
  return (
    <span
      className={cn(
        "rounded-md px-1.5 py-0.5 text-[11px] font-semibold",
        status === "exported" && "bg-success/10 text-success",
        status === "exporting" && "bg-primary/10 text-primary",
        status === "error" && "bg-destructive/10 text-destructive",
        (status === "ready" || status === "processing" || status === "uploading") && "bg-secondary text-muted-foreground"
      )}
    >
      {STATUS_LABEL[status]}
    </span>
  );
}
