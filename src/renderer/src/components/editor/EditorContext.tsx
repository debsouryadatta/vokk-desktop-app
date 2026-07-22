import React, { createContext, useContext } from "react";
import type { RefObject } from "react";
import type { DesktopProjectBundle } from "../../../../shared/api";

export type Playback = {
  videoRef: RefObject<HTMLVideoElement | null>;
  /** Background music element; playback keeps it in lockstep with the video. */
  musicRef: RefObject<HTMLAudioElement | null>;
  stageRef: RefObject<HTMLDivElement | null>;
  /** Last stable time/playing state, used to survive media element reloads. */
  restoreRef: RefObject<{ time: number; playing: boolean }>;
  currentTime: number;
  duration: number;
  playing: boolean;
  rate: number;
  muted: boolean;
  seek: (time: number) => void;
  togglePlay: () => void;
  setRate: (rate: number) => void;
  setMuted: (muted: boolean) => void;
  /** Jumps the playhead by a signed number of seconds. */
  skip: (seconds: number) => void;
};

export type EditorContextValue = {
  bundle: DesktopProjectBundle;
  saving: boolean;
  /** Runs a bundle-returning mutation, keeps `saving` accurate and swallows errors into a toast. */
  mutate: (action: () => Promise<DesktopProjectBundle | null>) => Promise<void>;
  notify: (message: string) => void;
  playback: Playback;
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
};

const EditorContext = createContext<EditorContextValue | null>(null);

export function EditorProvider({ value, children }: { value: EditorContextValue; children: React.ReactNode }) {
  return <EditorContext.Provider value={value}>{children}</EditorContext.Provider>;
}

export function useEditor(): EditorContextValue {
  const value = useContext(EditorContext);
  if (!value) throw new Error("useEditor must be used inside EditorProvider");
  return value;
}
