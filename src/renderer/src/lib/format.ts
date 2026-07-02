export function formatClock(seconds: number): string {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

/** Submagic-style timeline timecode with centiseconds: "00:04.25". */
export function formatTimecode(seconds: number): string {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${secs.toFixed(2).padStart(5, "0")}`;
}

/** Ruler tick label: "00:04", with one decimal for sub-second intervals. */
export function formatRulerTick(seconds: number, interval: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  if (interval < 1) {
    return `${String(mins).padStart(2, "0")}:${secs.toFixed(1).padStart(4, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(Math.round(secs)).padStart(2, "0")}`;
}

/** Submagic-style range chip label: "3.5 - 7.00". */
export function formatRange(start: number, end: number): string {
  return `${trimNumber(start)} - ${end.toFixed(2)}`;
}

export function trimNumber(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return String(rounded);
}

export function formatSeconds(value: number): string {
  return `${(Math.round(value * 100) / 100).toFixed(2)}s`;
}

export function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) return `${(mb / 1024).toFixed(1)} GB`;
  return `${mb.toFixed(1)} MB`;
}
