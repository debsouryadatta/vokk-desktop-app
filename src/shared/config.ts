/**
 * Global desktop project config — committed defaults, not secrets.
 * API keys (AssemblyAI, Pexels) are collected in the UI and stored locally.
 * Codex auth stays with the user's own `codex login`.
 *
 * Smoke tests may still inject a temporary VOKK_HOME / remote-debugging port
 * when spawning the app; that is process spawn isolation, not dotenv.
 */
export type VokkDesktopConfig = {
  /** Directory name under the user home when `homePath` is null. */
  homeDirName: string;
  /** Absolute data-directory override. null = `~/<homeDirName>`. */
  homePath: string | null;
  /** Packaged .app path relative to the project root (audit scripts). */
  packagedApp: string;
  /** Packaged binary path relative to the project root (packaged smoke). */
  packagedExecutable: string;
};

export const vokkConfig: VokkDesktopConfig = {
  homeDirName: ".vokk",
  homePath: null,
  packagedApp: "release/mac-arm64/VOKK.app",
  packagedExecutable: "release/mac-arm64/VOKK.app/Contents/MacOS/VOKK"
};
