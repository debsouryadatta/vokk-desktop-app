import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EditorProvider, type Playback } from "@/components/editor/EditorContext";
import { TopBar } from "@/components/editor/TopBar";
import { EditPanel } from "@/components/editor/EditPanel";
import { PreviewPanel } from "@/components/editor/PreviewPanel";
import { AudioPanel } from "@/components/editor/AudioPanel";
import { TrimPanel } from "@/components/editor/TrimPanel";
import { TrimTimeline } from "@/components/editor/TrimTimeline";
import { ExportDialog, type ExportPhase } from "@/components/editor/ExportDialog";
import { normalizeAppliedCuts } from "../../../core/cuts";
import type { DesktopProjectBundle } from "../../../shared/api";

type EditorProps = {
  bundle: DesktopProjectBundle;
  setBundle: (bundle: DesktopProjectBundle) => void;
  onHome: () => void;
  notify: (message: string) => void;
};

type RightView = "player" | "audio";

export function Editor({ bundle, setBundle, onHome, notify }: EditorProps) {
  const [saving, setSaving] = useState(false);
  const [rightView, setRightView] = useState<RightView>("player");
  const [trimMode, setTrimMode] = useState(false);
  const playback = usePlayback(bundle);

  const mutate = useCallback(
    async (action: () => Promise<DesktopProjectBundle | null>) => {
      setSaving(true);
      try {
        const next = await action();
        if (next) setBundle(next);
      } catch (error) {
        notify(error instanceof Error ? error.message : "Something went wrong.");
      } finally {
        setSaving(false);
      }
    },
    [setBundle, notify]
  );

  const exporting = useExportFlow(bundle, setBundle, notify);
  const { undo, redo, canUndo, canRedo } = useUndoRedo(bundle, mutate);

  const context = useMemo(
    () => ({ bundle, saving, mutate, notify, playback, undo, redo, canUndo, canRedo }),
    [bundle, saving, mutate, notify, playback, undo, redo, canUndo, canRedo]
  );

  return (
    <EditorProvider value={context}>
      <div className="flex h-full flex-col">
        <TopBar onHome={onHome} onExport={exporting.openConfirm} exporting={exporting.phase === "exporting"} />
        <main className="grid min-h-0 flex-1 grid-cols-[minmax(380px,1.12fr)_minmax(380px,1fr)] gap-4 p-4 pb-0">
          {trimMode ? <TrimPanel onBack={() => setTrimMode(false)} /> : <EditPanel />}
          <section className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-border bg-card">
            {rightView === "player" ? (
              <PreviewPanel
                onOpenAudio={() => setRightView("audio")}
                onOpenTrim={() => setTrimMode((current) => !current)}
              />
            ) : null}
            {rightView === "audio" ? <AudioPanel onBack={() => setRightView("player")} /> : null}
          </section>
        </main>
        {trimMode ? (
          <div className="shrink-0 p-4">
            <TrimTimeline />
          </div>
        ) : (
          <div className="h-4 shrink-0" />
        )}
        <ExportDialog
          open={exporting.open}
          phase={exporting.phase}
          error={exporting.error}
          exportPath={exporting.exportPath}
          onClose={exporting.close}
          onStart={exporting.start}
          onCancel={exporting.cancel}
        />
      </div>
    </EditorProvider>
  );
}

/**
 * Multi-level undo/redo backed by the main-process history. Cmd/Ctrl+Z steps
 * back, Cmd/Ctrl+Shift+Z or Cmd/Ctrl+Y steps forward; text fields keep their
 * native undo behavior.
 */
function useUndoRedo(
  bundle: DesktopProjectBundle,
  mutate: (action: () => Promise<DesktopProjectBundle | null>) => Promise<void>
) {
  const canUndo = bundle.history?.canUndo ?? false;
  const canRedo = bundle.history?.canRedo ?? false;
  const projectId = bundle.project.id;

  const undo = useCallback(() => {
    if (!canUndo) return;
    void mutate(() => window.vokk.undo(projectId));
  }, [canUndo, mutate, projectId]);

  const redo = useCallback(() => {
    if (!canRedo) return;
    void mutate(() => window.vokk.redo(projectId));
  }, [canRedo, mutate, projectId]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key !== "z" && key !== "y") return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
      event.preventDefault();
      if (key === "y" || (key === "z" && event.shiftKey)) redo();
      else undo();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [undo, redo]);

  return { undo, redo, canUndo, canRedo };
}

function usePlayback(bundle: DesktopProjectBundle): Playback {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const musicRef = useRef<HTMLAudioElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const restoreRef = useRef({ time: 0, playing: false });
  const [currentTime, setCurrentTime] = useState(0);
  const [metaDuration, setMetaDuration] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [rate, setRateState] = useState(1);
  const [muted, setMutedState] = useState(false);

  const musicVolumeRef = useRef(bundle.project.bg_music_volume);
  musicVolumeRef.current = bundle.project.bg_music_volume;

  const duration = useMemo(() => {
    return Math.max(
      Number(bundle.project.duration_seconds ?? 0),
      metaDuration,
      ...bundle.captions.map((caption) => caption.end_time),
      ...bundle.cuts.map((cut) => cut.end_time)
    );
  }, [bundle.project.duration_seconds, metaDuration, bundle.captions, bundle.cuts]);

  const appliedCuts = useMemo(
    () => normalizeAppliedCuts(bundle.cuts, duration || Number.MAX_SAFE_INTEGER),
    [bundle.cuts, duration]
  );
  const appliedCutsRef = useRef(appliedCuts);
  appliedCutsRef.current = appliedCuts;

  // Keep React state in sync with the media element and skip applied cuts.
  useEffect(() => {
    restoreRef.current = { time: 0, playing: false };
    let frame = 0;
    const tick = () => {
      const video = videoRef.current;
      if (video) {
        const time = video.currentTime;
        const mediaDuration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : Infinity;
        if (!video.paused) {
          const cut = appliedCutsRef.current.find(
            (item) => time >= item.start_time && time < item.end_time - 0.02
          );
          if (cut) {
            const target = cut.end_time + 0.01;
            // A cut that reaches the end of the media means playback is done.
            if (target >= mediaDuration - 0.05) video.pause();
            else video.currentTime = target;
          }
        }
        setCurrentTime(video.currentTime);
        setPlaying(!video.paused && !video.ended);
        if (Number.isFinite(video.duration) && video.duration > 0) setMetaDuration(video.duration);
        // Only remember state while the element actually has media loaded, so
        // a src swap (which resets to 0 / paused) does not clobber the memory.
        if (video.readyState >= 2) {
          restoreRef.current = {
            time: video.currentTime,
            playing: !video.paused && !video.ended
          };
        }

        // Background music shadows the video: same transport, own loop position.
        const music = musicRef.current;
        if (music) {
          const active = !video.paused && !video.ended;
          music.muted = video.muted;
          if (music.playbackRate !== video.playbackRate) music.playbackRate = video.playbackRate;
          const volume = Math.min(1, Math.max(0, musicVolumeRef.current));
          if (Math.abs(music.volume - volume) > 0.005) music.volume = volume;
          if (active && music.paused) {
            const loopLength = Number.isFinite(music.duration) && music.duration > 0 ? music.duration : 0;
            if (loopLength > 0) music.currentTime = video.currentTime % loopLength;
            void music.play().catch(() => undefined);
          } else if (!active && !music.paused) {
            music.pause();
          }
        }
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [bundle.project.id]);

  const seek = useCallback((time: number) => {
    const video = videoRef.current;
    const mediaDuration = video && Number.isFinite(video.duration) && video.duration > 0 ? video.duration : Infinity;
    const clamped = Math.min(Math.max(0, time), mediaDuration - 0.01);
    if (video) video.currentTime = clamped;
    setCurrentTime(clamped);
  }, []);

  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      const mediaDuration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : Infinity;
      // Restart from the top when playback already reached the end.
      if (video.ended || video.currentTime >= mediaDuration - 0.05) {
        const firstCut = appliedCutsRef.current[0];
        video.currentTime = firstCut && firstCut.start_time <= 0.05 ? firstCut.end_time + 0.01 : 0;
      }
      void video.play().catch(() => undefined);
    } else {
      video.pause();
    }
  }, []);

  const setRate = useCallback((next: number) => {
    setRateState(next);
    if (videoRef.current) videoRef.current.playbackRate = next;
  }, []);

  const setMuted = useCallback((next: boolean) => {
    setMutedState(next);
    if (videoRef.current) videoRef.current.muted = next;
  }, []);

  const skip = useCallback(
    (seconds: number) => {
      const video = videoRef.current;
      if (!video) return;
      seek(video.currentTime + seconds);
    },
    [seek]
  );

  // Space bar toggles playback anywhere outside a text field.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code !== "Space") return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
      event.preventDefault();
      togglePlay();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [togglePlay]);

  return {
    videoRef,
    musicRef,
    stageRef,
    restoreRef,
    currentTime,
    duration,
    playing,
    rate,
    muted,
    seek,
    togglePlay,
    setRate,
    setMuted,
    skip
  };
}

function useExportFlow(
  bundle: DesktopProjectBundle,
  setBundle: (bundle: DesktopProjectBundle) => void,
  notify: (message: string) => void
) {
  const [open, setOpen] = useState(false);
  const [phase, setPhase] = useState<ExportPhase>("confirm");
  const [error, setError] = useState<string | null>(null);
  const [exportPath, setExportPath] = useState<string | null>(null);
  const projectId = bundle.project.id;

  // Poll progress into the bundle while exporting so the dialog live-updates.
  useEffect(() => {
    if (phase !== "exporting") return;
    const interval = window.setInterval(() => {
      void window.vokk.getState().then((state) => {
        const project = state.projects.find((item) => item.id === projectId);
        if (project) setBundle({ ...bundle, project });
      });
    }, 800);
    return () => window.clearInterval(interval);
  }, [phase, projectId, bundle, setBundle]);

  const start = useCallback(() => {
    setPhase("exporting");
    setError(null);
    window.vokk
      .exportProject(projectId)
      .then((result) => {
        setExportPath(result.exportPath);
        setBundle({ ...bundle, project: result.project });
        setPhase("done");
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : "Export failed.");
        setPhase("error");
      });
  }, [projectId, bundle, setBundle]);

  const cancel = useCallback(() => {
    void window.vokk
      .cancelExport(projectId)
      .then((next) => {
        if (next) setBundle(next);
      })
      .catch(() => undefined);
    setOpen(false);
    setPhase("confirm");
    notify("Export cancelled");
  }, [projectId, setBundle, notify]);

  return {
    open,
    phase,
    error,
    exportPath,
    openConfirm: () => {
      setPhase("confirm");
      setOpen(true);
    },
    start,
    cancel,
    close: () => {
      setOpen(false);
      setPhase("confirm");
    }
  };
}
