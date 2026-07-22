import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { DatabaseSync } from "node:sqlite";
import {
  AUTO_EDIT_PRESETS,
  BUILTIN_CAPTION_STYLES,
  EXPORT_PRESETS
} from "../core/constants";
import { vokkConfig } from "../shared/config";
import type {
  AutoEditPresetId,
  Broll,
  CaptionChunk,
  CaptionStyle,
  CaptionWord,
  Cut,
  ExportPresetId,
  MusicTrack,
  Project,
  Scene,
  StockAssetProvider,
  Transcript
} from "../core";
import type {
  CodexEditPlan,
  CreateCaptionInput,
  CreateCutInput,
  CreateProjectInput,
  DesktopSettings,
  DesktopProjectBundle,
  DesktopState,
  ImportTranscriptInput,
  LocalExportItem,
  SampleVideo,
  StorageStats,
  UpdateCaptionInput,
  UpdateCutInput,
  UpdateProjectInput
} from "../shared/api";
import type { CancelSignal } from "@remotion/renderer";
import initialSchemaSql from "./migrations/001_initial_schema.sql?raw";
import cutsSchemaSql from "./migrations/002_cuts.sql?raw";
import transcriptsSchemaSql from "./migrations/003_transcripts.sql?raw";
import brollsSchemaSql from "./migrations/004_brolls.sql?raw";

const execFileAsync = promisify(execFile);

type MediaUrlResolver = (filePath: string | null | undefined) => string | null;

type SnapshotRow = Record<string, string | number | null>;

/** Raw editable rows for a project, used by the undo/redo history. */
export type EditSnapshot = {
  project: {
    title: string;
    bg_music_path: string | null;
    bg_music_volume: number;
    caption_font_size: number;
    caption_position_pct: number;
    caption_style_id: string | null;
  };
  captions: SnapshotRow[];
  scenes: SnapshotRow[];
  cuts: SnapshotRow[];
  brolls: SnapshotRow[];
  transcripts: SnapshotRow[];
};

type MusicManifest = {
  categories?: Array<{
    id: string;
    label?: string;
    tracks?: Array<{
      title?: string;
      artist?: string;
      category?: string;
      local_path?: string;
      source_url?: string;
      mood?: string[];
      length?: string;
    }>;
  }>;
};

const migrations = [
  {
    version: 1,
    name: "initial_schema",
    sql: initialSchemaSql
  },
  {
    version: 2,
    name: "cuts",
    sql: cutsSchemaSql
  },
  {
    version: 3,
    name: "transcripts",
    sql: transcriptsSchemaSql
  },
  {
    version: 4,
    name: "brolls",
    sql: brollsSchemaSql
  }
];

export class LocalStore {
  private db: DatabaseSync;
  readonly settings: DesktopSettings;
  readonly repoRoot: string;

  constructor(private appName = "vokk") {
    this.repoRoot = findRepoRoot();
    this.settings = {
      vokkHome: resolveVokkHome(),
      codexPath: null,
      logPath: "",
      exportsPath: ""
    };
    this.settings.logPath = path.join(this.settings.vokkHome, "logs", "app.log");
    this.settings.exportsPath = path.join(this.settings.vokkHome, "exports");
    ensureVokkDirs(this.settings.vokkHome);
    seedVokkHome(this.settings.vokkHome, this.repoRoot);
    this.db = new DatabaseSync(path.join(this.settings.vokkHome, "db", "vokk.sqlite"));
    runMigrations(this.db, path.join(this.settings.vokkHome, "db", "migrations"));
    this.settings.codexPath = this.getSetting("codexPath");
    this.seedMusic();
  }

  close() {
    this.db.close();
  }

  getState(mediaUrl: MediaUrlResolver = () => null): DesktopState {
    this.backfillMissingThumbnails();
    return {
      settings: this.settings,
      storage: this.getStorageStats(),
      projects: this.listProjects().map((project) => ({
        ...project,
        thumbnail_url: mediaUrl(project.thumbnail_path)
      })),
      sampleVideos: this.listSampleVideos(),
      exports: this.listExports()
    };
  }

  getAssemblyAiKey(): string | null {
    return this.getSetting("assemblyAiKey");
  }

  setAssemblyAiKey(key: string | null) {
    if (key) this.setSetting("assemblyAiKey", key);
    else this.deleteSetting("assemblyAiKey");
  }

  getCodexPath() {
    return this.settings.codexPath;
  }

  setCodexPath(codexPath: string | null) {
    if (codexPath) {
      this.setSetting("codexPath", codexPath);
      this.settings.codexPath = codexPath;
    } else {
      this.deleteSetting("codexPath");
      this.settings.codexPath = null;
    }
  }

  listProjects(): Project[] {
    const rows = this.db.prepare("SELECT * FROM projects ORDER BY created_at DESC LIMIT 100").all();
    return rows.map((row) => this.mapProject(row));
  }

  getProject(projectId: string): Project | null {
    const row = this.db.prepare("SELECT * FROM projects WHERE id = ?").get(projectId);
    return row ? this.mapProject(row) : null;
  }

  createProject(input: CreateProjectInput): Project {
    const preset = AUTO_EDIT_PRESETS.find((item) => item.id === input.autoEditPreset) ?? AUTO_EDIT_PRESETS[0];
    const exportPreset = EXPORT_PRESETS.find((item) => item.id === input.exportPreset) ?? EXPORT_PRESETS[0];
    const id = randomUUID();
    const title = cleanTitle(input.title ?? (input.sourcePath ? path.basename(input.sourcePath, path.extname(input.sourcePath)) : ""));
    const dirs = this.projectDirs(id);
    const createdAt = new Date().toISOString();
    let originalPath: string | null = null;
    let durationSeconds: number | null = null;
    let thumbnailPath: string | null = null;
    let status: Project["status"] = "ready";
    let errorMessage: string | null = null;

    if (input.sourcePath) {
      try {
        durationSeconds = probeVideoDuration(input.sourcePath, this.repoRoot);
        originalPath = copySourceVideo(input.sourcePath, dirs.originalDir);
        thumbnailPath = this.generateThumbnail(originalPath, dirs.cacheDir, durationSeconds);
      } catch (error) {
        status = "error";
        errorMessage = error instanceof Error ? error.message : "Could not import video.";
      }
    }

    this.db
      .prepare(
        `INSERT INTO projects (
          id, title, status, original_path, thumbnail_path, aspect_ratio, export_preset, auto_edit_preset,
          duration_seconds, brand_kit_id, caption_style_id, caption_position_x_pct, caption_position_pct,
          caption_font_size, error_message, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        title || "Untitled Cut",
        status,
        originalPath,
        thumbnailPath,
        exportPreset.aspectRatio,
        exportPreset.id,
        preset.id,
        durationSeconds,
        "default",
        preset.captionStyleId,
        50,
        55,
        62,
        errorMessage,
        createdAt
      );

    this.seedDraft(id, title || "Untitled Cut");
    return this.getProject(id)!;
  }

  updateProject(projectId: string, input: UpdateProjectInput): DesktopProjectBundle | null {
    const current = this.getProject(projectId);
    if (!current) return null;
    const nextBgMusicPath =
      input.bgMusicPath === undefined ? current.bg_music_path : this.validateMusicPath(input.bgMusicPath);

    const nextCaptionStyleId =
      input.captionStyleId === undefined ? current.caption_style_id : this.validateCaptionStyleId(input.captionStyleId);

    const next = {
      title: input.title ?? current.title,
      bgMusicPath: nextBgMusicPath,
      bgMusicVolume: input.bgMusicVolume === undefined ? current.bg_music_volume : clamp(input.bgMusicVolume, 0, 1),
      captionFontSize: input.captionFontSize === undefined ? current.caption_font_size : Math.round(clamp(input.captionFontSize, 34, 96)),
      captionPositionPct: input.captionPositionPct === undefined ? current.caption_position_pct : Math.round(clamp(input.captionPositionPct, 24, 82)),
      captionStyleId: nextCaptionStyleId
    };
    const draftChanged =
      next.bgMusicPath !== current.bg_music_path ||
      next.bgMusicVolume !== current.bg_music_volume ||
      next.captionFontSize !== current.caption_font_size ||
      next.captionPositionPct !== current.caption_position_pct ||
      next.captionStyleId !== current.caption_style_id;

    this.db
      .prepare(
        `UPDATE projects
         SET title = ?, bg_music_path = ?, bg_music_volume = ?, caption_font_size = ?, caption_position_pct = ?, caption_style_id = ?
         WHERE id = ?`
      )
      .run(next.title, next.bgMusicPath, next.bgMusicVolume, next.captionFontSize, next.captionPositionPct, next.captionStyleId, projectId);
    if (draftChanged) this.markProjectDraftChanged(projectId);

    return this.getProjectBundle(projectId, () => null);
  }

  private validateCaptionStyleId(styleId: string): string {
    const style = BUILTIN_CAPTION_STYLES.find((item) => item.id === styleId);
    if (!style) throw new Error("Caption style is not in the VOKK library.");
    return style.id;
  }

  private validateMusicPath(filePath: string | null) {
    if (filePath === null) return null;
    if (typeof filePath !== "string" || filePath.trim() !== filePath || filePath.length === 0) {
      throw new Error("Music track is not in the VOKK library.");
    }
    const row = this.db.prepare("SELECT local_path FROM music_tracks WHERE local_path = ?").get(filePath) as { local_path?: string } | undefined;
    if (!row?.local_path || !fs.existsSync(row.local_path)) {
      throw new Error("Music track is not in the VOKK library.");
    }
    return row.local_path;
  }

  updateCaption(projectId: string, captionId: string, input: UpdateCaptionInput): DesktopProjectBundle | null {
    const caption = this.db
      .prepare("SELECT id, start_time, end_time, text, words FROM captions WHERE id = ? AND project_id = ?")
      .get(captionId, projectId) as
      | { id: string; start_time: number; end_time: number; text: string; words: string }
      | undefined;
    if (!caption) return null;

    const nextText = input.text === undefined ? caption.text : cleanCaptionText(input.text);
    if (input.text !== undefined && !nextText) throw new Error("Caption text cannot be empty.");

    let range = { startTime: caption.start_time, endTime: caption.end_time };
    if (input.startTime !== undefined || input.endTime !== undefined) {
      range = normalizeCaptionRange(input.startTime ?? caption.start_time, input.endTime ?? caption.end_time);
    }
    const timingChanged = range.startTime !== caption.start_time || range.endTime !== caption.end_time;
    const textChanged = nextText !== caption.text;
    const existingWords = parseJson<CaptionWord[]>(String(caption.words ?? "[]"), []);
    const words =
      textChanged || timingChanged
        ? JSON.stringify(
            rebalanceCaptionWords(
              existingWords,
              nextText,
              { start: caption.start_time, end: caption.end_time },
              { start: range.startTime, end: range.endTime }
            )
          )
        : null;

    if (textChanged || timingChanged) {
      this.db
        .prepare("UPDATE captions SET text = ?, start_time = ?, end_time = ?, words = ?, source = 'user' WHERE id = ? AND project_id = ?")
        .run(nextText, range.startTime, range.endTime, words, captionId, projectId);
    }
    if (input.isVisible !== undefined) {
      this.db
        .prepare("UPDATE captions SET is_visible = ? WHERE id = ? AND project_id = ?")
        .run(input.isVisible ? 1 : 0, captionId, projectId);
    }
    this.markProjectDraftChanged(projectId);
    return this.getProjectBundle(projectId, () => null);
  }

  createCaption(projectId: string, input: CreateCaptionInput): DesktopProjectBundle | null {
    if (!this.getProject(projectId)) return null;
    const text = cleanCaptionText(input.text);
    if (!text) throw new Error("Caption text cannot be empty.");

    const captions = this.getCaptions(projectId);
    const afterIndex = input.afterCaptionId ? captions.findIndex((caption) => caption.id === input.afterCaptionId) : captions.length - 1;
    if (input.afterCaptionId && afterIndex < 0) return null;
    const previous = afterIndex >= 0 ? captions[afterIndex] : null;
    const next = afterIndex >= 0 ? captions[afterIndex + 1] ?? null : captions[0] ?? null;
    const inferredStart = previous ? previous.end_time : 0;
    const inferredEnd = next && next.start_time - inferredStart >= 0.5 ? next.start_time : inferredStart + 2.4;
    const range = normalizeCaptionRange(input.startTime ?? inferredStart, input.endTime ?? inferredEnd);
    const chunkIndex = previous ? previous.chunk_index + 1 : 0;
    const id = randomUUID();

    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db.prepare("UPDATE captions SET chunk_index = chunk_index + 1 WHERE project_id = ? AND chunk_index >= ?").run(projectId, chunkIndex);
      this.db.prepare("UPDATE scenes SET scene_index = scene_index + 1 WHERE project_id = ? AND scene_index >= ?").run(projectId, chunkIndex);
      this.db
        .prepare(
          `INSERT INTO captions (
            id, project_id, chunk_index, start_time, end_time, text, words, is_visible, is_filler, source
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, 0, 'user')`
        )
        .run(id, projectId, chunkIndex, range.startTime, range.endTime, text, JSON.stringify(wordsForCaption(text, range.startTime, range.endTime)));
      this.db
        .prepare(
          `INSERT INTO scenes (
            id, project_id, scene_index, start_time, end_time, summary, needs_broll, visual_filter, transition_in, transition_out
          ) VALUES (?, ?, ?, ?, ?, ?, 0, 'none', 'cut', 'cut')`
        )
        .run(randomUUID(), projectId, chunkIndex, range.startTime, range.endTime, text);
      this.reindexTimeline(projectId);
      this.markProjectDraftChanged(projectId);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }

    return this.getProjectBundle(projectId, () => null);
  }

  deleteCaption(projectId: string, captionId: string): DesktopProjectBundle | null {
    if (!this.getProject(projectId)) return null;
    const captions = this.getCaptions(projectId);
    const caption = captions.find((item) => item.id === captionId);
    if (!caption) return null;

    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db.prepare("DELETE FROM captions WHERE id = ? AND project_id = ?").run(captionId, projectId);
      this.db.prepare("DELETE FROM scenes WHERE project_id = ? AND scene_index = ?").run(projectId, caption.chunk_index);
      this.reindexTimeline(projectId);
      this.markProjectDraftChanged(projectId);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }

    return this.getProjectBundle(projectId, () => null);
  }

  mergeCaptionWithNext(projectId: string, captionId: string): DesktopProjectBundle | null {
    if (!this.getProject(projectId)) return null;
    const captions = this.getCaptions(projectId);
    const index = captions.findIndex((caption) => caption.id === captionId);
    if (index < 0) return null;
    const current = captions[index];
    const next = captions[index + 1];
    if (!next) throw new Error("There is no next caption to merge.");

    const text = cleanCaptionText(`${current.text} ${next.text}`);
    const endTime = Math.max(current.end_time, next.end_time);
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db
        .prepare("UPDATE captions SET end_time = ?, text = ?, words = ?, source = 'user' WHERE id = ? AND project_id = ?")
        .run(endTime, text, JSON.stringify(wordsForCaption(text, current.start_time, endTime)), current.id, projectId);
      this.db.prepare("DELETE FROM captions WHERE id = ? AND project_id = ?").run(next.id, projectId);
      this.db
        .prepare("UPDATE scenes SET end_time = ?, summary = ? WHERE project_id = ? AND scene_index = ?")
        .run(endTime, text, projectId, current.chunk_index);
      this.db.prepare("DELETE FROM scenes WHERE project_id = ? AND scene_index = ?").run(projectId, next.chunk_index);
      this.reindexTimeline(projectId);
      this.markProjectDraftChanged(projectId);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }

    return this.getProjectBundle(projectId, () => null);
  }

  createCut(projectId: string, input: CreateCutInput): DesktopProjectBundle | null {
    if (!this.getProject(projectId)) return null;
    const cut = normalizeCutRange(input.startTime, input.endTime);
    const excerpt = normalizeOptionalExcerpt(input.transcriptExcerpt ?? null);
    this.db
      .prepare(
        `INSERT INTO cuts (
          id, project_id, start_time, end_time, reason, transcript_excerpt, is_applied, source
        ) VALUES (?, ?, ?, ?, 'manual', ?, 1, 'user')`
      )
      .run(randomUUID(), projectId, cut.startTime, cut.endTime, excerpt);
    this.markProjectDraftChanged(projectId);
    return this.getProjectBundle(projectId, () => null);
  }

  updateCut(projectId: string, cutId: string, input: UpdateCutInput): DesktopProjectBundle | null {
    const current = this.getCut(projectId, cutId);
    if (!current) return null;
    const nextRange = normalizeCutRange(input.startTime ?? current.start_time, input.endTime ?? current.end_time);
    const nextExcerpt =
      input.transcriptExcerpt === undefined ? current.transcript_excerpt : normalizeOptionalExcerpt(input.transcriptExcerpt);
    const nextApplied = input.isApplied === undefined ? current.is_applied : input.isApplied;
    this.db
      .prepare(
        `UPDATE cuts
         SET start_time = ?, end_time = ?, transcript_excerpt = ?, is_applied = ?
         WHERE id = ? AND project_id = ?`
      )
      .run(nextRange.startTime, nextRange.endTime, nextExcerpt, nextApplied ? 1 : 0, cutId, projectId);
    this.markProjectDraftChanged(projectId);
    return this.getProjectBundle(projectId, () => null);
  }

  deleteCut(projectId: string, cutId: string): DesktopProjectBundle | null {
    if (!this.getProject(projectId)) return null;
    this.db.prepare("DELETE FROM cuts WHERE id = ? AND project_id = ?").run(cutId, projectId);
    this.markProjectDraftChanged(projectId);
    return this.getProjectBundle(projectId, () => null);
  }

  createCuts(projectId: string, inputs: CreateCutInput[]): DesktopProjectBundle | null {
    if (!this.getProject(projectId)) return null;
    if (!inputs.length) return this.getProjectBundle(projectId, () => null);
    const insert = this.db.prepare(
      `INSERT INTO cuts (
        id, project_id, start_time, end_time, reason, transcript_excerpt, is_applied, source
      ) VALUES (?, ?, ?, ?, ?, ?, 1, 'user')`
    );
    this.db.exec("BEGIN IMMEDIATE");
    try {
      for (const input of inputs) {
        const cut = normalizeCutRange(input.startTime, input.endTime);
        insert.run(
          randomUUID(),
          projectId,
          cut.startTime,
          cut.endTime,
          input.reason === "silence" ? "silence" : "manual",
          normalizeOptionalExcerpt(input.transcriptExcerpt ?? null)
        );
      }
      this.markProjectDraftChanged(projectId);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
    return this.getProjectBundle(projectId, () => null);
  }

  getPexelsKey(): string | null {
    return this.getSetting("pexelsKey")?.trim() || null;
  }

  setPexelsKey(key: string | null) {
    if (key) this.setSetting("pexelsKey", key);
    else this.deleteSetting("pexelsKey");
  }

  /** Destination path for a downloaded/copied B-roll asset inside the project dir. */
  newBrollAssetPath(projectId: string, fileName: string) {
    if (!this.getProject(projectId)) throw new Error("Project not found.");
    const safeName = fileName.replace(/[^a-zA-Z0-9._-]+/g, "-").slice(-120);
    const brollDir = path.join(this.projectDirs(projectId).assetsDir, "brolls");
    fs.mkdirSync(brollDir, { recursive: true });
    return this.assertInsideVokk(path.join(brollDir, `${randomUUID().slice(0, 8)}-${safeName}`));
  }

  /** Copies a user-chosen media file into the project and infers its type. */
  importLocalBrollFile(projectId: string, sourcePath: string): { assetPath: string; assetType: "video" | "image" } {
    const resolved = path.resolve(sourcePath);
    if (!fs.existsSync(resolved)) throw new Error("The selected file does not exist.");
    const ext = path.extname(resolved).toLowerCase();
    const videoExts = [".mp4", ".mov", ".webm", ".m4v"];
    const imageExts = [".jpg", ".jpeg", ".png", ".gif", ".webp"];
    if (!videoExts.includes(ext) && !imageExts.includes(ext)) {
      throw new Error("Choose a video (mp4, mov, webm) or image (jpg, png, gif, webp) file.");
    }
    const stat = fs.statSync(resolved);
    if (stat.size > 800 * 1024 * 1024) throw new Error("B-roll file is larger than the 800 MB limit.");
    const destination = this.newBrollAssetPath(projectId, path.basename(resolved));
    fs.copyFileSync(resolved, destination);
    return { assetPath: destination, assetType: videoExts.includes(ext) ? "video" : "image" };
  }

  /** One B-roll per moment: inserting clears any existing overlap first. */
  createBroll(
    projectId: string,
    input: {
      startTime: number;
      endTime: number;
      assetPath: string;
      assetType: "video" | "image";
      provider: StockAssetProvider;
      title?: string | null;
      author?: string | null;
      sourceUrl?: string | null;
      searchQuery?: string | null;
    }
  ): DesktopProjectBundle | null {
    if (!this.getProject(projectId)) return null;
    const range = normalizeCutRange(input.startTime, input.endTime);
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db
        .prepare("DELETE FROM brolls WHERE project_id = ? AND start_time < ? AND end_time > ?")
        .run(projectId, range.endTime, range.startTime);
      this.db
        .prepare(
          `INSERT INTO brolls (
            id, project_id, start_time, end_time, asset_path, asset_type, provider,
            title, author, source_url, search_query, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          randomUUID(),
          projectId,
          range.startTime,
          range.endTime,
          input.assetPath,
          input.assetType,
          input.provider,
          input.title ?? null,
          input.author ?? null,
          input.sourceUrl ?? null,
          input.searchQuery ?? null,
          new Date().toISOString()
        );
      this.markProjectDraftChanged(projectId);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
    return this.getProjectBundle(projectId, () => null);
  }

  removeBroll(projectId: string, brollId: string): DesktopProjectBundle | null {
    if (!this.getProject(projectId)) return null;
    // The asset file stays on disk so undo can bring the row back.
    this.db.prepare("DELETE FROM brolls WHERE id = ? AND project_id = ?").run(brollId, projectId);
    this.markProjectDraftChanged(projectId);
    return this.getProjectBundle(projectId, () => null);
  }

  getBrolls(projectId: string): Broll[] {
    return this.db
      .prepare("SELECT * FROM brolls WHERE project_id = ? ORDER BY start_time ASC")
      .all(projectId)
      .map((row) => this.mapBroll(row));
  }

  /**
   * Captures every user-editable row for a project so undo/redo can restore
   * it wholesale. Raw rows round-trip through SQLite untouched.
   */
  captureEditSnapshot(projectId: string): EditSnapshot | null {
    const project = this.db
      .prepare(
        `SELECT title, bg_music_path, bg_music_volume, caption_font_size, caption_position_pct, caption_style_id
         FROM projects WHERE id = ?`
      )
      .get(projectId) as EditSnapshot["project"] | undefined;
    if (!project) return null;
    return {
      project,
      captions: this.db.prepare("SELECT * FROM captions WHERE project_id = ?").all(projectId) as EditSnapshot["captions"],
      scenes: this.db.prepare("SELECT * FROM scenes WHERE project_id = ?").all(projectId) as EditSnapshot["scenes"],
      cuts: this.db.prepare("SELECT * FROM cuts WHERE project_id = ?").all(projectId) as EditSnapshot["cuts"],
      brolls: this.db.prepare("SELECT * FROM brolls WHERE project_id = ?").all(projectId) as EditSnapshot["brolls"],
      transcripts: this.db.prepare("SELECT * FROM transcripts WHERE project_id = ?").all(projectId) as EditSnapshot["transcripts"]
    };
  }

  /** Restores a snapshot captured by {@link captureEditSnapshot} in one transaction. */
  restoreEditSnapshot(projectId: string, snapshot: EditSnapshot): DesktopProjectBundle | null {
    if (!this.getProject(projectId)) return null;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db
        .prepare(
          `UPDATE projects
           SET title = ?, bg_music_path = ?, bg_music_volume = ?, caption_font_size = ?, caption_position_pct = ?, caption_style_id = ?
           WHERE id = ?`
        )
        .run(
          snapshot.project.title,
          snapshot.project.bg_music_path,
          snapshot.project.bg_music_volume,
          snapshot.project.caption_font_size,
          snapshot.project.caption_position_pct,
          snapshot.project.caption_style_id,
          projectId
        );
      for (const table of ["captions", "scenes", "cuts", "brolls", "transcripts"] as const) {
        this.db.prepare(`DELETE FROM ${table} WHERE project_id = ?`).run(projectId);
        for (const row of snapshot[table] ?? []) {
          const columns = Object.keys(row);
          this.db
            .prepare(`INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`)
            .run(...columns.map((column) => row[column] as string | number | null));
        }
      }
      this.markProjectDraftChanged(projectId);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
    return this.getProjectBundle(projectId, () => null);
  }

  importTranscript(projectId: string, input: ImportTranscriptInput): DesktopProjectBundle | null {
    const project = this.getProject(projectId);
    if (!project) return null;

    const parsed = parseTranscriptText(input.text);
    if (!parsed.length) throw new Error("Transcript must include at least one caption line.");

    const captions = parsed.slice(0, 200);
    const deleteCaptions = this.db.prepare("DELETE FROM captions WHERE project_id = ?");
    const deleteScenes = this.db.prepare("DELETE FROM scenes WHERE project_id = ?");
    const insertCaption = this.db.prepare(
      `INSERT INTO captions (
        id, project_id, chunk_index, start_time, end_time, text, words, is_visible, is_filler, source
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, 0, 'transcript')`
    );
    const insertScene = this.db.prepare(
      `INSERT INTO scenes (
        id, project_id, scene_index, start_time, end_time, summary, needs_broll, visual_filter, transition_in, transition_out
      ) VALUES (?, ?, ?, ?, ?, ?, 0, 'none', 'cut', 'cut')`
    );

    this.db.exec("BEGIN IMMEDIATE");
    try {
      deleteCaptions.run(projectId);
      deleteScenes.run(projectId);
      captions.forEach((caption, index) => {
        const words = caption.text.split(/\s+/).filter(Boolean);
        const duration = Math.max(0.8, caption.end - caption.start);
        const wordDuration = duration / Math.max(1, words.length);
        const timedWords = words.map((word, wordIndex) => ({
          word,
          start: roundTime(caption.start + wordIndex * wordDuration),
          end: roundTime(caption.start + (wordIndex + 1) * wordDuration)
        }));
        insertCaption.run(
          randomUUID(),
          projectId,
          index,
          caption.start,
          caption.end,
          caption.text,
          JSON.stringify(timedWords)
        );
        insertScene.run(randomUUID(), projectId, index, caption.start, caption.end, caption.text);
      });
      this.markProjectDraftChanged(projectId);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }

    return this.getProjectBundle(projectId, () => null);
  }

  deleteProject(projectId: string): boolean {
    const project = this.getProject(projectId);
    if (!project) return false;
    const result = this.db.prepare("DELETE FROM projects WHERE id = ?").run(projectId);
    if (project.export_path) this.removeProjectExport(project.export_path);
    const dir = this.safeProjectDir(projectId);
    fs.rmSync(dir, { recursive: true, force: true });
    return result.changes > 0;
  }

  async exportProject(
    projectId: string,
    options: { cancelSignal?: CancelSignal; abortSignal?: AbortSignal } = {}
  ): Promise<{ project: Project; exportPath: string }> {
    const project = this.getProject(projectId);
    if (!project?.original_path || !fs.existsSync(project.original_path)) {
      throw new Error("The original video is missing.");
    }

    const exportPath = this.exportPathForProject(project);
    const tempExportPath = this.tempExportPathForProject(project);
    this.db
      .prepare(
        "UPDATE projects SET status = ?, export_progress_pct = ?, export_progress_label = ?, error_message = NULL WHERE id = ?"
      )
      .run("exporting", 8, "Preparing local export", projectId);

    try {
      const { renderProjectWithRemotion } = await import("./remotionRender");
      await renderProjectWithRemotion({
        repoRoot: this.repoRoot,
        project,
        captions: this.getCaptions(projectId),
        cuts: this.getCuts(projectId),
        brolls: this.getBrolls(projectId),
        outputPath: tempExportPath,
        cancelSignal: options.cancelSignal,
        onProgress: (progress) => {
          if (options.abortSignal?.aborted) return;
          this.db
            .prepare("UPDATE projects SET export_progress_pct = ?, export_progress_label = ? WHERE id = ? AND status = ?")
            .run(Math.max(8, Math.round(progress * 100)), "Rendering with Remotion", projectId, "exporting");
        }
      });
      this.commitExport(tempExportPath, exportPath);
      this.db
        .prepare(
          "UPDATE projects SET status = ?, export_path = ?, export_progress_pct = ?, export_progress_label = ? WHERE id = ?"
        )
        .run("exported", exportPath, 100, "Export complete", projectId);
      return { project: this.getProject(projectId)!, exportPath };
    } catch (error) {
      if (options.abortSignal?.aborted) throw error;
      await remuxOrCopy(project.original_path, tempExportPath, options.abortSignal);
      this.commitExport(tempExportPath, exportPath);
      this.db
        .prepare(
          "UPDATE projects SET status = ?, export_path = ?, export_progress_pct = ?, export_progress_label = ?, error_message = ? WHERE id = ?"
        )
        .run(
          "exported",
          exportPath,
          100,
          "Export complete using FFmpeg fallback",
          error instanceof Error ? `Remotion fallback used: ${error.message}` : "Remotion fallback used.",
          projectId
        );
      return { project: this.getProject(projectId)!, exportPath };
    } finally {
      fs.rmSync(tempExportPath, { force: true });
    }
  }

  markExportCancelled(projectId: string) {
    const project = this.getProject(projectId);
    if (!project) return null;
    this.db
      .prepare(
        `UPDATE projects
         SET status = ?, export_progress_pct = ?, export_progress_label = ?, error_message = NULL
         WHERE id = ?`
      )
      .run("ready", 0, "Export cancelled", projectId);
    return this.getProjectBundle(projectId, () => null);
  }

  getProjectBundle(projectId: string, mediaUrl: MediaUrlResolver): DesktopProjectBundle | null {
    const project = this.getProject(projectId);
    if (!project) return null;

    const captions = this.getCaptions(projectId);
    const scenes = this.db
      .prepare("SELECT * FROM scenes WHERE project_id = ? ORDER BY scene_index ASC")
      .all(projectId)
      .map((row) => this.mapScene(row));

    return {
      project,
      transcript: this.getTranscript(projectId),
      captions,
      captionStyles: BUILTIN_CAPTION_STYLES,
      scenes,
      overlays: [],
      cuts: this.getCuts(projectId),
      brolls: this.getBrolls(projectId).map((broll) => ({
        ...broll,
        asset_url: mediaUrl(broll.asset_path)
      })),
      zooms: [],
      musicTracks: this.getMusicTracks(),
      waveformUrl: null,
      videoUrl: mediaUrl(project.original_path),
      bgMusicUrl: mediaUrl(project.bg_music_path),
      exportUrl: mediaUrl(project.export_path),
      thumbnailUrl: mediaUrl(project.thumbnail_path),
      thumbnailFrameCount: 0,
      stockBrollAvailable: Boolean(this.getPexelsKey()),
      editPlan: this.getLatestCodexEditPlan(projectId)
    };
  }

  getCodexPlanContext(projectId: string) {
    const project = this.getProject(projectId);
    if (!project) throw new Error("Project not found.");
    return {
      project: {
        id: project.id,
        title: project.title,
        status: project.status,
        aspectRatio: project.aspect_ratio,
        exportPreset: project.export_preset,
        autoEditPreset: project.auto_edit_preset,
        hasMusic: Boolean(project.bg_music_path),
        captionFontSize: project.caption_font_size,
        captionPositionPct: project.caption_position_pct
      },
      captions: this.getCaptions(projectId).map((caption) => ({
        start: caption.start_time,
        end: caption.end_time,
        text: caption.text
      })),
      scenes: this.db
        .prepare("SELECT scene_index, start_time, end_time, summary, needs_broll FROM scenes WHERE project_id = ? ORDER BY scene_index ASC")
        .all(projectId)
    };
  }

  createCodexEditPlan(projectId: string): CodexEditPlan {
    if (!this.getProject(projectId)) throw new Error("Project not found.");
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    this.db
      .prepare(
        "INSERT INTO codex_edit_plans (id, project_id, status, actions, created_at) VALUES (?, ?, 'running', '[]', ?)"
      )
      .run(id, projectId, createdAt);
    return this.getCodexEditPlan(id)!;
  }

  completeCodexEditPlan(planId: string, rawText: string): CodexEditPlan {
    const parsed = parseCodexPlan(rawText);
    this.db
      .prepare(
        "UPDATE codex_edit_plans SET status = 'ready', summary = ?, actions = ?, raw_text = ?, error_message = NULL WHERE id = ?"
      )
      .run(parsed.summary, JSON.stringify(parsed.actions), rawText, planId);
    return this.getCodexEditPlan(planId)!;
  }

  failCodexEditPlan(planId: string, errorMessage: string): CodexEditPlan {
    this.db
      .prepare("UPDATE codex_edit_plans SET status = 'error', error_message = ? WHERE id = ?")
      .run(errorMessage, planId);
    return this.getCodexEditPlan(planId)!;
  }

  getMusicTracks(): MusicTrack[] {
    const rows = this.db.prepare("SELECT * FROM music_tracks ORDER BY category ASC, title ASC").all();
    return rows.map((row) => this.mapMusicTrack(row));
  }

  private getLatestCodexEditPlan(projectId: string): CodexEditPlan | null {
    const row = this.db
      .prepare("SELECT * FROM codex_edit_plans WHERE project_id = ? ORDER BY created_at DESC LIMIT 1")
      .get(projectId);
    return row ? this.mapCodexEditPlan(row) : null;
  }

  private getCodexEditPlan(planId: string): CodexEditPlan | null {
    const row = this.db.prepare("SELECT * FROM codex_edit_plans WHERE id = ?").get(planId);
    return row ? this.mapCodexEditPlan(row) : null;
  }

  private getCaptions(projectId: string) {
    return this.db
      .prepare("SELECT * FROM captions WHERE project_id = ? ORDER BY chunk_index ASC")
      .all(projectId)
      .map((row) => this.mapCaption(row));
  }

  private getCuts(projectId: string) {
    return this.db
      .prepare("SELECT * FROM cuts WHERE project_id = ? ORDER BY start_time ASC, end_time ASC")
      .all(projectId)
      .map((row) => this.mapCut(row));
  }

  private reindexTimeline(projectId: string) {
    this.getCaptions(projectId).forEach((caption, index) => {
      this.db.prepare("UPDATE captions SET chunk_index = ? WHERE id = ? AND project_id = ?").run(index, caption.id, projectId);
    });
    this.db
      .prepare("SELECT id FROM scenes WHERE project_id = ? ORDER BY scene_index ASC, start_time ASC, end_time ASC")
      .all(projectId)
      .forEach((row, index) => {
        this.db.prepare("UPDATE scenes SET scene_index = ? WHERE id = ? AND project_id = ?").run(index, String((row as { id: string }).id), projectId);
      });
  }

  private getCut(projectId: string, cutId: string) {
    const row = this.db.prepare("SELECT * FROM cuts WHERE id = ? AND project_id = ?").get(cutId, projectId);
    return row ? this.mapCut(row) : null;
  }

  listSampleVideos(): SampleVideo[] {
    const samplesDir = path.join(this.settings.vokkHome, "samples");
    if (!fs.existsSync(samplesDir)) return [];

    return fs
      .readdirSync(samplesDir)
      .filter((name) => /\.(mp4|mov|m4v|webm)$/i.test(name))
      .map((name) => path.join(samplesDir, name))
      .sort()
      .map((filePath, index) => ({
        id: `sample-${index + 1}`,
        name: path.basename(filePath),
        path: filePath,
        sizeBytes: fs.statSync(filePath).size
      }));
  }

  assertInsideVokk(filePath: string) {
    const resolved = path.resolve(filePath);
    const home = path.resolve(this.settings.vokkHome);
    if (resolved !== home && !resolved.startsWith(`${home}${path.sep}`)) {
      throw new Error("Path is outside the VOKK home.");
    }
    return resolved;
  }

  getStorageStats(): StorageStats {
    const projectsRoot = path.join(this.settings.vokkHome, "projects");
    const exportsRoot = path.join(this.settings.vokkHome, "exports");
    const dbPath = path.join(this.settings.vokkHome, "db", "vokk.sqlite");
    const backups = listBackups(this.settings.vokkHome);
    return {
      vokkHome: this.settings.vokkHome,
      totalBytes: directorySize(this.settings.vokkHome),
      projectCount: fs.existsSync(projectsRoot) ? fs.readdirSync(projectsRoot).length : 0,
      exportCount: countFiles(exportsRoot),
      backupCount: backups.length,
      latestBackupPath: backups[0]?.path ?? null,
      dbBytes: fs.existsSync(dbPath) ? fs.statSync(dbPath).size : 0
    };
  }

  listExports(): LocalExportItem[] {
    const exportsRoot = path.join(this.settings.vokkHome, "exports");
    if (!fs.existsSync(exportsRoot)) return [];

    const projectsByExportPath = new Map(
      this.listProjects()
        .filter((project) => project.export_path)
        .map((project) => [path.resolve(project.export_path!), project])
    );

    return fs
      .readdirSync(exportsRoot)
      .filter((fileName) => /\.mp4$/i.test(fileName))
      .map((fileName) => path.join(exportsRoot, fileName))
      .filter((filePath) => fs.existsSync(filePath) && !fs.lstatSync(filePath).isSymbolicLink())
      .map((filePath) => {
        const stat = fs.statSync(filePath);
        const project = projectsByExportPath.get(path.resolve(filePath)) ?? null;
        return {
          id: path.basename(filePath),
          name: path.basename(filePath),
          path: filePath,
          sizeBytes: stat.size,
          createdAt: stat.birthtime.toISOString(),
          projectId: project?.id ?? null,
          projectTitle: project?.title ?? null
        } satisfies LocalExportItem;
      })
      .sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt))
      .slice(0, 50);
  }

  createBackup() {
    const backupsDir = path.join(this.settings.vokkHome, "backups");
    fs.mkdirSync(backupsDir, { recursive: true });
    const backupPath = path.join(backupsDir, `vokk-${backupTimestamp()}.sqlite`);
    this.assertInsideVokk(backupPath);
    this.copyCurrentDatabaseToBackup(backupPath);
    return {
      backupPath,
      bytes: fs.statSync(backupPath).size
    };
  }

  restoreLatestBackup() {
    const latestBackup = listBackups(this.settings.vokkHome)[0];
    if (!latestBackup) throw new Error("No local SQLite backup is available.");
    return this.restoreBackup(latestBackup.path);
  }

  private restoreBackup(backupPath: string) {
    const backupsDir = path.join(this.settings.vokkHome, "backups");
    const resolvedBackupPath = path.resolve(backupPath);
    if (!resolvedBackupPath.startsWith(`${path.resolve(backupsDir)}${path.sep}`) || path.extname(resolvedBackupPath) !== ".sqlite") {
      throw new Error("Backup must be a VOKK SQLite backup inside .vokk/backups.");
    }
    if (!fs.existsSync(resolvedBackupPath)) throw new Error("Backup file is missing.");
    this.validateBackupDatabase(resolvedBackupPath);

    const dbPath = path.join(this.settings.vokkHome, "db", "vokk.sqlite");
    const safetyBackupPath = path.join(backupsDir, `pre-restore-${backupTimestamp()}.sqlite`);
    this.assertInsideVokk(safetyBackupPath);
    this.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    this.db.close();

    try {
      if (fs.existsSync(dbPath)) this.copyDatabaseFileToValidatedBackup(dbPath, safetyBackupPath);
      removeSqliteSidecars(dbPath);
      fs.copyFileSync(resolvedBackupPath, dbPath);
      this.db = new DatabaseSync(dbPath);
      runMigrations(this.db, path.join(this.settings.vokkHome, "db", "migrations"));
      this.settings.codexPath = this.getSetting("codexPath");
      this.seedMusic();
    } catch (error) {
      if (fs.existsSync(safetyBackupPath)) {
        removeSqliteSidecars(dbPath);
        fs.copyFileSync(safetyBackupPath, dbPath);
      }
      this.db = new DatabaseSync(dbPath);
      runMigrations(this.db, path.join(this.settings.vokkHome, "db", "migrations"));
      this.settings.codexPath = this.getSetting("codexPath");
      throw error;
    }

    return {
      backupPath: resolvedBackupPath,
      safetyBackupPath,
      bytes: fs.statSync(resolvedBackupPath).size
    };
  }

  private copyCurrentDatabaseToBackup(backupPath: string) {
    this.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    const dbPath = path.join(this.settings.vokkHome, "db", "vokk.sqlite");
    this.copyDatabaseFileToValidatedBackup(dbPath, backupPath);
  }

  private copyDatabaseFileToValidatedBackup(dbPath: string, backupPath: string) {
    const resolvedBackupPath = this.assertInsideVokk(backupPath);
    const tempBackupPath = this.assertInsideVokk(`${resolvedBackupPath}.part`);
    try {
      fs.rmSync(tempBackupPath, { force: true });
      fs.copyFileSync(dbPath, tempBackupPath);
      this.validateBackupDatabase(tempBackupPath);
      fs.rmSync(resolvedBackupPath, { force: true });
      fs.renameSync(tempBackupPath, resolvedBackupPath);
    } finally {
      removeSqliteSidecars(tempBackupPath);
      fs.rmSync(tempBackupPath, { force: true });
    }
  }

  private validateBackupDatabase(backupPath: string) {
    const backupDb = new DatabaseSync(backupPath, { readOnly: true });
    try {
      const tables = backupDb.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('projects', 'settings', 'local_migrations')").all();
      if (tables.length < 3) throw new Error("Backup does not look like a VOKK desktop database.");
      readUserVersion(backupDb);
    } finally {
      backupDb.close();
      removeSqliteSidecars(backupPath);
    }
  }

  cleanupStorage() {
    const cacheRoot = path.join(this.settings.vokkHome, "cache");
    const tmpRoot = path.join(this.settings.vokkHome, "tmp");
    const projectsRoot = path.join(this.settings.vokkHome, "projects");
    let bytesFreed = directorySize(cacheRoot) + directorySize(tmpRoot);

    fs.rmSync(cacheRoot, { recursive: true, force: true });
    fs.rmSync(tmpRoot, { recursive: true, force: true });
    fs.mkdirSync(cacheRoot, { recursive: true });
    fs.mkdirSync(tmpRoot, { recursive: true });

    if (fs.existsSync(projectsRoot)) {
      for (const projectId of fs.readdirSync(projectsRoot)) {
        const projectCache = path.join(projectsRoot, projectId, "cache");
        bytesFreed += directorySize(projectCache);
        fs.rmSync(projectCache, { recursive: true, force: true });
        fs.mkdirSync(projectCache, { recursive: true });
      }
    }

    return { bytesFreed };
  }


  /** Extracts a poster frame with the bundled FFmpeg. Returns null when FFmpeg is unavailable. */
  private generateThumbnail(videoPath: string, cacheDir: string, durationSeconds: number | null): string | null {
    const ffmpegPath = findFfmpegSync(this.repoRoot);
    if (!ffmpegPath) return null;
    const seekSeconds = Math.min(1, Math.max(0, (durationSeconds ?? 0) * 0.1));
    const thumbnailPath = path.join(cacheDir, "thumbnail.jpg");
    try {
      fs.mkdirSync(cacheDir, { recursive: true });
      execFileSync(
        ffmpegPath,
        ["-y", "-ss", seekSeconds.toFixed(2), "-i", videoPath, "-frames:v", "1", "-vf", "scale=480:-2", "-q:v", "4", thumbnailPath],
        { timeout: 20000, stdio: ["ignore", "ignore", "pipe"] }
      );
      return fs.existsSync(thumbnailPath) ? thumbnailPath : null;
    } catch {
      return null;
    }
  }

  private thumbnailBackfillFailures = new Set<string>();

  /** Older projects were imported before thumbnails existed; fill a few in per state refresh. */
  private backfillMissingThumbnails() {
    const rows = this.db
      .prepare("SELECT id, original_path, duration_seconds FROM projects WHERE thumbnail_path IS NULL AND original_path IS NOT NULL LIMIT 8")
      .all() as Array<{ id: string; original_path: string; duration_seconds: number | null }>;
    for (const row of rows) {
      if (this.thumbnailBackfillFailures.has(row.id)) continue;
      if (!fs.existsSync(row.original_path)) continue;
      const thumbnailPath = this.generateThumbnail(
        row.original_path,
        path.join(this.safeProjectDir(row.id), "cache"),
        row.duration_seconds
      );
      if (thumbnailPath) {
        this.db.prepare("UPDATE projects SET thumbnail_path = ? WHERE id = ?").run(thumbnailPath, row.id);
      } else {
        // Don't retry a failing source on every state refresh; each attempt blocks on FFmpeg.
        this.thumbnailBackfillFailures.add(row.id);
      }
    }
  }

  /**
   * Extracts a small mono MP3 for AssemblyAI upload. Falls back to the original
   * video when FFmpeg is unavailable (AssemblyAI accepts video files too).
   */
  prepareTranscriptionAudio(projectId: string): { path: string; isTemporary: boolean } {
    const project = this.getProject(projectId);
    if (!project?.original_path || !fs.existsSync(project.original_path)) {
      throw new Error("The original video is missing.");
    }
    const ffmpegPath = findFfmpegSync(this.repoRoot);
    if (!ffmpegPath) return { path: project.original_path, isTemporary: false };

    const tmpDir = path.join(this.settings.vokkHome, "tmp", "transcribe");
    fs.mkdirSync(tmpDir, { recursive: true });
    const audioPath = path.join(tmpDir, `${projectId}-${randomUUID()}.mp3`);
    try {
      execFileSync(
        ffmpegPath,
        ["-y", "-i", project.original_path, "-vn", "-ac", "1", "-ar", "16000", "-b:a", "64k", audioPath],
        { timeout: 180000, stdio: ["ignore", "ignore", "pipe"] }
      );
      if (fs.existsSync(audioPath)) return { path: audioPath, isTemporary: true };
    } catch {
      fs.rmSync(audioPath, { force: true });
    }
    return { path: project.original_path, isTemporary: false };
  }

  /** Replaces captions/scenes with AssemblyAI word-level output and stores the transcript. */
  applyGeneratedTranscript(
    projectId: string,
    transcript: { fullText: string; words: CaptionWord[]; language: string }
  ): DesktopProjectBundle | null {
    const project = this.getProject(projectId);
    if (!project) return null;

    const style =
      BUILTIN_CAPTION_STYLES.find((item) => item.id === project.caption_style_id) ?? BUILTIN_CAPTION_STYLES[0];
    const chunks = chunkTranscriptWords(transcript.words, style.max_words_per_chunk);
    if (!chunks.length) throw new Error("Transcription produced no captions.");

    const insertCaption = this.db.prepare(
      `INSERT INTO captions (
        id, project_id, chunk_index, start_time, end_time, text, words, is_visible, is_filler, source
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, 0, 'transcript')`
    );
    const insertScene = this.db.prepare(
      `INSERT INTO scenes (
        id, project_id, scene_index, start_time, end_time, summary, needs_broll, visual_filter, transition_in, transition_out
      ) VALUES (?, ?, ?, ?, ?, ?, 0, 'none', 'cut', 'cut')`
    );

    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db.prepare("DELETE FROM captions WHERE project_id = ?").run(projectId);
      this.db.prepare("DELETE FROM scenes WHERE project_id = ?").run(projectId);
      this.db.prepare("DELETE FROM transcripts WHERE project_id = ?").run(projectId);
      chunks.forEach((chunk, index) => {
        insertCaption.run(
          randomUUID(),
          projectId,
          index,
          chunk.start,
          chunk.end,
          chunk.text,
          JSON.stringify(chunk.words)
        );
        insertScene.run(randomUUID(), projectId, index, chunk.start, chunk.end, chunk.text);
      });
      this.db
        .prepare(
          "INSERT INTO transcripts (id, project_id, full_text, word_timestamps, language, created_at) VALUES (?, ?, ?, ?, ?, ?)"
        )
        .run(
          randomUUID(),
          projectId,
          transcript.fullText.slice(0, 100000),
          JSON.stringify(transcript.words),
          transcript.language,
          new Date().toISOString()
        );
      this.markProjectDraftChanged(projectId);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }

    return this.getProjectBundle(projectId, () => null);
  }

  private getTranscript(projectId: string): Transcript | null {
    const row = this.db
      .prepare("SELECT * FROM transcripts WHERE project_id = ? ORDER BY created_at DESC LIMIT 1")
      .get(projectId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      id: String(row.id),
      project_id: String(row.project_id),
      full_text: String(row.full_text),
      word_timestamps: parseJson(String(row.word_timestamps ?? "[]"), []),
      language: String(row.language ?? "en")
    };
  }

  private getSetting(key: string) {
    const row = this.db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value?: string } | undefined;
    return row?.value ?? null;
  }

  private setSetting(key: string, value: string) {
    this.db
      .prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .run(key, value);
  }

  private deleteSetting(key: string) {
    this.db.prepare("DELETE FROM settings WHERE key = ?").run(key);
  }

  private markProjectDraftChanged(projectId: string) {
    this.db
      .prepare(
        `UPDATE projects
         SET status = CASE WHEN status = 'exported' THEN 'ready' ELSE status END,
             export_path = NULL,
             export_progress_pct = 0,
             export_progress_label = NULL,
             error_message = NULL
         WHERE id = ?`
      )
      .run(projectId);
  }

  private seedDraft(projectId: string, title: string) {
    const lines = [
      "I really hope this video has been helpful.",
      "Keep the idea tight, useful, and easy to follow.",
      "Export the clean cut when the draft feels right."
    ];
    const insertCaption = this.db.prepare(
      `INSERT INTO captions (
        id, project_id, chunk_index, start_time, end_time, text, words, is_visible, is_filler, source
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, 0, 'user')`
    );
    const insertScene = this.db.prepare(
      `INSERT INTO scenes (
        id, project_id, scene_index, start_time, end_time, summary, needs_broll, visual_filter, transition_in, transition_out
      ) VALUES (?, ?, ?, ?, ?, ?, 0, 'none', 'cut', 'cut')`
    );

    lines.forEach((text, index) => {
      const start = index * 4;
      const end = start + 3.6;
      insertCaption.run(randomUUID(), projectId, index, start, end, text, "[]");
      insertScene.run(randomUUID(), projectId, index, start, end, index === 0 ? title : text);
    });
  }

  private seedMusic() {
    this.pruneMissingMusicTracks();
    const existing = this.db.prepare("SELECT COUNT(*) AS count FROM music_tracks").get() as { count: number };
    if (existing.count > 0) return;

    const musicDir = path.join(this.settings.vokkHome, "music");
    if (!fs.existsSync(musicDir)) return;

    const manifestPath = path.join(musicDir, "manifest.json");
    const insert = this.db.prepare(
      `INSERT OR REPLACE INTO music_tracks (
        id, title, artist, category, duration_seconds, local_path, source_url,
        description, energy, voice_fit, tone, best_for, avoid_for, selection_keywords,
        is_favorite, is_bundled
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1)`
    );

    if (!fs.existsSync(manifestPath)) {
      for (const localPath of listMusicFiles(musicDir)) {
        insert.run(
          slug(path.basename(localPath, path.extname(localPath))),
          titleFromFileName(localPath),
          "Local",
          "Local",
          0,
          localPath,
          null,
          null,
          null,
          null,
          JSON.stringify([]),
          JSON.stringify([]),
          JSON.stringify([]),
          JSON.stringify([])
        );
      }
      return;
    }

    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as MusicManifest;
    for (const category of manifest.categories ?? []) {
      for (const track of category.tracks ?? []) {
        if (!track.local_path || !track.title) continue;
        const localPath = path.join(musicDir, musicManifestRelativePath(track.local_path));
        if (!fs.existsSync(localPath)) continue;
        insert.run(
          slug(`${category.id}-${track.title}`),
          track.title,
          track.artist ?? "Unknown",
          category.label ?? track.category ?? category.id,
          parseDuration(track.length),
          localPath,
          track.source_url ?? null,
          null,
          null,
          null,
          JSON.stringify(track.mood ?? []),
          JSON.stringify([]),
          JSON.stringify([]),
          JSON.stringify(track.mood ?? [])
        );
      }
    }
  }

  private pruneMissingMusicTracks() {
    const rows = this.db.prepare("SELECT id, local_path FROM music_tracks").all() as Array<{ id: string; local_path: string | null }>;
    const remove = this.db.prepare("DELETE FROM music_tracks WHERE id = ?");
    for (const row of rows) {
      if (!row.local_path || !fs.existsSync(row.local_path)) remove.run(row.id);
    }
  }

  private projectDirs(projectId: string) {
    const root = this.safeProjectDir(projectId);
    const dirs = {
      root,
      originalDir: path.join(root, "original"),
      assetsDir: path.join(root, "assets"),
      cacheDir: path.join(root, "cache"),
      exportsDir: path.join(root, "exports"),
      logsDir: path.join(root, "logs")
    };
    for (const dir of Object.values(dirs)) fs.mkdirSync(dir, { recursive: true });
    return dirs;
  }

  private exportPathForProject(project: Project) {
    const exportsDir = path.join(this.settings.vokkHome, "exports");
    fs.mkdirSync(exportsDir, { recursive: true });
    const fileName = `${slug(project.title) || "vokk-export"}-${project.id.slice(0, 8)}.mp4`;
    const exportPath = path.join(exportsDir, fileName);
    return this.assertInsideVokk(exportPath);
  }

  private tempExportPathForProject(project: Project) {
    const tempExportsDir = path.join(this.settings.vokkHome, "tmp", "exports");
    fs.mkdirSync(tempExportsDir, { recursive: true });
    const fileName = `${slug(project.title) || "vokk-export"}-${project.id.slice(0, 8)}-${randomUUID()}.part.mp4`;
    return this.assertInsideVokk(path.join(tempExportsDir, fileName));
  }

  private commitExport(tempExportPath: string, exportPath: string) {
    this.assertInsideVokk(tempExportPath);
    this.assertInsideVokk(exportPath);
    fs.mkdirSync(path.dirname(exportPath), { recursive: true });
    fs.rmSync(exportPath, { force: true });
    fs.renameSync(tempExportPath, exportPath);
  }

  private removeProjectExport(exportPath: string) {
    const resolved = path.resolve(exportPath);
    const exportsDir = path.resolve(this.settings.vokkHome, "exports");
    if (resolved.startsWith(`${exportsDir}${path.sep}`)) {
      fs.rmSync(resolved, { force: true });
    }
  }

  private safeProjectDir(projectId: string) {
    const projectsRoot = path.join(this.settings.vokkHome, "projects");
    const projectDir = path.resolve(projectsRoot, projectId);
    if (!projectDir.startsWith(`${path.resolve(projectsRoot)}${path.sep}`)) {
      throw new Error("Unsafe project path.");
    }
    return projectDir;
  }

  private mapProject(row: unknown): Project {
    const item = row as Record<string, unknown>;
    return {
      id: String(item.id),
      title: String(item.title),
      status: item.status as Project["status"],
      original_path: nullableString(item.original_path),
      export_path: nullableString(item.export_path),
      export_progress_pct: Number(item.export_progress_pct ?? 0),
      export_progress_label: nullableString(item.export_progress_label),
      thumbnail_path: nullableString(item.thumbnail_path),
      duration_seconds: nullableNumber(item.duration_seconds),
      aspect_ratio: item.aspect_ratio as Project["aspect_ratio"],
      export_preset: item.export_preset as ExportPresetId,
      auto_edit_preset: item.auto_edit_preset as AutoEditPresetId,
      brand_kit_id: nullableString(item.brand_kit_id),
      bg_music_path: nullableString(item.bg_music_path),
      bg_music_volume: Number(item.bg_music_volume ?? 0.12),
      caption_style_id: nullableString(item.caption_style_id),
      caption_position_x_pct: Number(item.caption_position_x_pct ?? 50),
      caption_position_pct: Number(item.caption_position_pct ?? 55),
      caption_font_size: Number(item.caption_font_size ?? 62),
      created_at: String(item.created_at),
      error_message: nullableString(item.error_message)
    };
  }

  private mapCaption(row: unknown): CaptionChunk {
    const item = row as Record<string, unknown>;
    return {
      id: String(item.id),
      project_id: String(item.project_id),
      chunk_index: Number(item.chunk_index),
      start_time: Number(item.start_time),
      end_time: Number(item.end_time),
      text: String(item.text),
      words: parseJson(String(item.words ?? "[]"), []),
      is_visible: Boolean(item.is_visible),
      is_filler: Boolean(item.is_filler),
      source: item.source === "transcript" || item.source === "ai" ? item.source : "user"
    };
  }

  private mapScene(row: unknown): Scene {
    const item = row as Record<string, unknown>;
    return {
      id: String(item.id),
      project_id: String(item.project_id),
      scene_index: Number(item.scene_index),
      start_time: Number(item.start_time),
      end_time: Number(item.end_time),
      summary: String(item.summary),
      needs_broll: Boolean(item.needs_broll),
      broll_keyword: nullableString(item.broll_keyword),
      broll_search_query: null,
      broll_intent: "none",
      broll_reason: null,
      broll_start_time: null,
      broll_end_time: null,
      broll_asset_path: nullableString(item.broll_asset_path),
      broll_asset_url: null,
      broll_asset_type: null,
      broll_layout: "rounded",
      broll_position_x: 50,
      broll_position_y: 50,
      broll_zoom: "none",
      broll_start_frame: 0,
      visual_filter: item.visual_filter as Scene["visual_filter"],
      transition_in: item.transition_in as Scene["transition_in"],
      transition_out: item.transition_out as Scene["transition_out"],
      ai_confidence: null,
      source: "user"
    };
  }

  private mapBroll(row: unknown): Broll {
    const item = row as Record<string, unknown>;
    return {
      id: String(item.id),
      project_id: String(item.project_id),
      start_time: Number(item.start_time ?? 0),
      end_time: Number(item.end_time ?? 0),
      asset_path: String(item.asset_path),
      asset_type: item.asset_type === "image" ? "image" : "video",
      provider: item.provider === "local" ? "local" : "pexels",
      title: nullableString(item.title),
      author: nullableString(item.author),
      source_url: nullableString(item.source_url),
      search_query: nullableString(item.search_query)
    };
  }

  private mapCut(row: unknown): Cut {
    const item = row as Record<string, unknown>;
    return {
      id: String(item.id),
      project_id: String(item.project_id),
      start_time: Number(item.start_time ?? 0),
      end_time: Number(item.end_time ?? 0),
      reason: item.reason === "silence" || item.reason === "bad_take" || item.reason === "text_delete" ? item.reason : "manual",
      transcript_excerpt: nullableString(item.transcript_excerpt),
      is_applied: Boolean(item.is_applied),
      source: item.source === "ai" ? "ai" : "user"
    };
  }

  private mapMusicTrack(row: unknown): MusicTrack {
    const item = row as Record<string, unknown>;
    return {
      id: String(item.id),
      title: String(item.title),
      artist: String(item.artist),
      category: String(item.category),
      duration_seconds: nullableNumber(item.duration_seconds),
      local_path: String(item.local_path),
      source_url: nullableString(item.source_url),
      description: nullableString(item.description),
      energy: nullableString(item.energy),
      voice_fit: nullableString(item.voice_fit),
      tone: parseJson(String(item.tone ?? "[]"), []),
      best_for: parseJson(String(item.best_for ?? "[]"), []),
      avoid_for: parseJson(String(item.avoid_for ?? "[]"), []),
      selection_keywords: parseJson(String(item.selection_keywords ?? "[]"), []),
      is_favorite: Boolean(item.is_favorite),
      is_bundled: Boolean(item.is_bundled)
    };
  }

  private mapCodexEditPlan(row: unknown): CodexEditPlan {
    const item = row as Record<string, unknown>;
    return {
      id: String(item.id),
      projectId: String(item.project_id),
      status: item.status as CodexEditPlan["status"],
      summary: nullableString(item.summary),
      actions: parseJson(String(item.actions ?? "[]"), []),
      rawText: nullableString(item.raw_text),
      error: nullableString(item.error_message),
      createdAt: String(item.created_at)
    };
  }
}

function resolveVokkHome() {
  const smokeOverride = process.env.VOKK_HOME?.trim();
  if (smokeOverride) return path.resolve(smokeOverride);
  if (vokkConfig.homePath) return path.resolve(vokkConfig.homePath);
  return path.join(homeDir(), vokkConfig.homeDirName);
}

function homeDir() {
  return process.env.HOME || process.env.USERPROFILE || process.cwd();
}

function ensureVokkDirs(vokkHome: string) {
  for (const dir of ["config", "db", "projects", "music", "samples", "exports", "cache", "logs", "temp", "tmp", "backups", "electron-profile"]) {
    fs.mkdirSync(path.join(vokkHome, dir), { recursive: true });
  }
}

function seedVokkHome(vokkHome: string, repoRoot: string) {
  const templateRoot = findVokkHomeTemplate(repoRoot);
  if (!templateRoot) return;
  copyMissingTemplateFiles(templateRoot, vokkHome);
}

function findVokkHomeTemplate(repoRoot: string) {
  const candidates = [
    path.join(repoRoot, "build", "vokk-home"),
    path.join(getResourcesPath(), "vokk-home"),
    path.join(process.cwd(), "build", "vokk-home")
  ];
  return candidates.find((candidate) => fs.existsSync(candidate)) ?? null;
}

function copyMissingTemplateFiles(sourceRoot: string, targetRoot: string) {
  for (const entry of fs.readdirSync(sourceRoot, { withFileTypes: true })) {
    const sourcePath = path.join(sourceRoot, entry.name);
    const targetPath = path.join(targetRoot, entry.name);
    if (entry.isDirectory()) {
      fs.mkdirSync(targetPath, { recursive: true });
      copyMissingTemplateFiles(sourcePath, targetPath);
    } else if (!fs.existsSync(targetPath)) {
      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
      fs.copyFileSync(sourcePath, targetPath);
    }
  }
}

function runMigrations(db: DatabaseSync, migrationsDir: string) {
  fs.mkdirSync(migrationsDir, { recursive: true });
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS local_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const currentVersion = readUserVersion(db);
  for (const migration of migrations) {
    fs.writeFileSync(path.join(migrationsDir, migrationFileName(migration.version, migration.name)), migration.sql);
    if (migration.version <= currentVersion) continue;

    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec(migration.sql);
      db
        .prepare("INSERT OR REPLACE INTO local_migrations (version, name, applied_at) VALUES (?, ?, ?)")
        .run(migration.version, migration.name, new Date().toISOString());
      db.exec(`PRAGMA user_version = ${migration.version}`);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  db.exec("PRAGMA foreign_keys = ON");
}

function migrationFileName(version: number, name: string) {
  return `${String(version).padStart(3, "0")}_${name}.sql`;
}

function readUserVersion(db: DatabaseSync) {
  const row = db.prepare("PRAGMA user_version").get() as { user_version?: number } | undefined;
  return Number(row?.user_version ?? 0);
}

function copySourceVideo(sourcePath: string, originalDir: string) {
  const resolved = path.resolve(sourcePath);
  if (!fs.existsSync(resolved)) throw new Error("Source video does not exist.");
  const ext = [".mp4", ".mov", ".webm"].includes(path.extname(resolved).toLowerCase())
    ? path.extname(resolved).toLowerCase()
    : ".mp4";
  const destination = path.join(originalDir, `original${ext}`);
  fs.copyFileSync(resolved, destination);
  return destination;
}

function probeVideoDuration(sourcePath: string, repoRoot: string) {
  const resolved = path.resolve(sourcePath);
  if (!fs.existsSync(resolved)) throw new Error("Source video does not exist.");
  const ffmpegPath = findFfmpegSync(repoRoot);
  if (ffmpegPath) {
    try {
      const output = execFileSync(ffmpegPath, ["-i", resolved], { encoding: "utf8", timeout: 15000, stdio: ["ignore", "pipe", "pipe"] });
      return validateSourceDuration(parseFfmpegDuration(output));
    } catch (error) {
      const output = error && typeof error === "object" && "stderr" in error ? String((error as { stderr?: unknown }).stderr ?? "") : "";
      return validateSourceDuration(parseFfmpegDuration(output));
    }
  }

  const ffprobe = findFfprobeSync(repoRoot);
  if (ffprobe) {
    try {
      const stdout = execFileSync(
        ffprobe.path,
        ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", resolved],
        { encoding: "utf8", timeout: 15000, stdio: ["ignore", "pipe", "pipe"], env: ffprobe.env }
      );
      return validateSourceDuration(Number(stdout.trim()));
    } catch (error) {
      throw new Error(`Could not read source video duration: ${error instanceof Error ? error.message : "ffprobe failed."}`);
    }
  }

  throw new Error("Local media probe is unavailable.");
}

function validateSourceDuration(duration: number) {
  if (!Number.isFinite(duration) || duration <= 0.1) {
    throw new Error("Source video duration is invalid.");
  }
  if (duration > 60 * 60) {
    throw new Error("Source video is longer than the current 60 minute local import limit.");
  }
  return roundTime(duration);
}

function parseFfmpegDuration(output: string) {
  const match = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(output);
  if (!match) return Number.NaN;
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
}

function findFfprobeSync(repoRoot: string) {
  const executable = process.platform === "win32" ? "ffprobe.exe" : "ffprobe";
  const ffprobePath = firstExecutable([
    path.join(getResourcesPath(), "app.asar.unpacked", "node_modules", remotionCompositorPackageName(), executable),
    path.join(repoRoot, "node_modules", remotionCompositorPackageName(), executable),
    path.join(process.cwd(), "node_modules", remotionCompositorPackageName(), executable)
  ]);
  if (!ffprobePath) return null;
  const libraryPath = path.dirname(ffprobePath);
  return {
    path: ffprobePath,
    env: {
      ...process.env,
      DYLD_LIBRARY_PATH: [libraryPath, process.env.DYLD_LIBRARY_PATH].filter(Boolean).join(path.delimiter),
      LD_LIBRARY_PATH: [libraryPath, process.env.LD_LIBRARY_PATH].filter(Boolean).join(path.delimiter)
    }
  };
}

function findFfmpegSync(repoRoot: string) {
  const executable = process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg";
  return firstExecutable([
    path.join(getResourcesPath(), "app.asar.unpacked", "node_modules", "ffmpeg-static", executable),
    path.join(repoRoot, "node_modules", "ffmpeg-static", executable),
    path.join(process.cwd(), "node_modules", "ffmpeg-static", executable)
  ]);
}

function firstExecutable(candidates: string[]) {
  return candidates.find((candidate) => {
    try {
      return fs.existsSync(candidate) && fs.statSync(candidate).isFile();
    } catch {
      return false;
    }
  }) ?? null;
}

function remotionCompositorPackageName() {
  const arch = process.arch === "x64" ? "x64" : process.arch === "arm64" ? "arm64" : process.arch;
  return `@remotion/compositor-${process.platform}-${arch}`;
}

async function remuxOrCopy(inputPath: string, outputPath: string, abortSignal?: AbortSignal) {
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  const ffmpegPath = await findFfmpeg();
  if (!ffmpegPath) {
    fs.copyFileSync(inputPath, outputPath);
    return;
  }

  try {
    await execFileAsync(ffmpegPath, ["-y", "-i", inputPath, "-c", "copy", outputPath], { timeout: 120000, signal: abortSignal });
  } catch {
    if (abortSignal?.aborted) throw new Error("Local export was cancelled.");
    fs.copyFileSync(inputPath, outputPath);
  }
}

async function findFfmpeg() {
  try {
    const mod = await import("ffmpeg-static");
    return typeof mod.default === "string" ? mod.default : null;
  } catch {
    return null;
  }
}

function findRepoRoot() {
  const starts = [process.cwd(), __dirname, path.resolve(__dirname, "..", "..", "..")];
  for (const start of starts) {
    let current = path.resolve(start);
    for (let index = 0; index < 10; index += 1) {
      const packagePath = path.join(current, "package.json");
      if (fs.existsSync(packagePath)) {
        try {
          const parsed = JSON.parse(fs.readFileSync(packagePath, "utf8")) as { name?: string; main?: string };
          if (parsed.name === "vokk" && parsed.main === "./out/main/index.cjs") return current;
        } catch {
          // Keep walking.
        }
      }
      const parent = path.dirname(current);
      if (parent === current) break;
      current = parent;
    }
  }
  return process.cwd();
}

function musicManifestRelativePath(localPath: string) {
  return localPath.replace(/^data\/music\//, "").replace(/^music\//, "");
}

function listMusicFiles(root: string) {
  const files: string[] = [];
  if (!fs.existsSync(root)) return files;

  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const filePath = path.join(root, entry.name);
    if (entry.isDirectory()) {
      files.push(...listMusicFiles(filePath));
    } else if (/\.(aac|flac|m4a|mp3|ogg|wav)$/i.test(entry.name)) {
      files.push(filePath);
    }
  }

  return files.sort();
}

function titleFromFileName(filePath: string) {
  return path
    .basename(filePath, path.extname(filePath))
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function getResourcesPath() {
  return (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath ?? process.cwd();
}

function cleanTitle(title: string) {
  return title.trim().slice(0, 120);
}

function cleanCaptionText(text: string) {
  return text.replace(/\s+/g, " ").trim().slice(0, 240);
}

type ParsedTranscriptCaption = {
  start: number;
  end: number;
  text: string;
};

function parseTranscriptText(text: string): ParsedTranscriptCaption[] {
  const normalized = text.replace(/\r/g, "").trim().slice(0, 40000);
  if (!normalized) return [];
  const timed = parseTimedTranscript(normalized);
  return timed.length ? timed : chunkPlainTranscript(normalized);
}

function parseTimedTranscript(text: string): ParsedTranscriptCaption[] {
  const blocks = text
    .replace(/^WEBVTT[^\n]*\n+/i, "")
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean);
  const captions: ParsedTranscriptCaption[] = [];

  for (const block of blocks) {
    const lines = block.split("\n").map((line) => line.trim()).filter(Boolean);
    const timeIndex = lines.findIndex((line) => line.includes("-->"));
    if (timeIndex < 0) continue;
    const [startRaw, endRaw] = lines[timeIndex].split("-->").map((part) => part.trim().split(/\s+/)[0]);
    const start = parseTimestamp(startRaw);
    const end = parseTimestamp(endRaw);
    const captionText = cleanCaptionText(lines.slice(timeIndex + 1).join(" "));
    if (start === null || end === null || end <= start || !captionText) continue;
    captions.push({ start: roundTime(start), end: roundTime(end), text: captionText });
  }

  return captions;
}

function chunkPlainTranscript(text: string): ParsedTranscriptCaption[] {
  const cleaned = text
    .replace(/\[[^\]]+\]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return [];
  const lines = cleaned
    .split(/(?<=[.!?])\s+/)
    .flatMap((sentence) => chunkWords(sentence, 14))
    .map(cleanCaptionText)
    .filter(Boolean);

  return lines.map((line, index) => {
    const start = roundTime(index * 3.2);
    const end = roundTime(start + Math.max(2.2, Math.min(4.8, line.split(/\s+/).length * 0.34)));
    return { start, end, text: line };
  });
}

function chunkWords(text: string, maxWords: number) {
  const words = text.split(/\s+/).filter(Boolean);
  const chunks: string[] = [];
  for (let index = 0; index < words.length; index += maxWords) {
    chunks.push(words.slice(index, index + maxWords).join(" "));
  }
  return chunks;
}

function parseTimestamp(value: string | undefined) {
  if (!value) return null;
  const normalized = value.replace(",", ".");
  const parts = normalized.split(":");
  const seconds = Number(parts.pop());
  const minutes = Number(parts.pop() ?? 0);
  const hours = Number(parts.pop() ?? 0);
  if ([seconds, minutes, hours].some(Number.isNaN)) return null;
  return hours * 3600 + minutes * 60 + seconds;
}

function roundTime(value: number) {
  return Math.round(value * 100) / 100;
}

function normalizeCaptionRange(startTime: number, endTime: number) {
  if (!Number.isFinite(startTime) || !Number.isFinite(endTime)) {
    throw new Error("Caption times must be finite numbers.");
  }
  const start = roundTime(Math.max(0, startTime));
  const end = roundTime(Math.max(0, endTime));
  if (end - start < 0.1) throw new Error("Caption end time must be after start time.");
  return { startTime: start, endTime: end };
}

function wordsForCaption(text: string, startTime: number, endTime: number) {
  const words = text.split(/\s+/).filter(Boolean);
  const duration = Math.max(0.1, endTime - startTime);
  const wordDuration = duration / Math.max(1, words.length);
  return words.map((word, index) => ({
    word,
    start: roundTime(startTime + index * wordDuration),
    end: roundTime(startTime + (index + 1) * wordDuration)
  }));
}

/**
 * Keeps real (ASR) word timings across edits: same word count keeps each word's
 * slot, and timing-only changes rescale into the new range. Falls back to an
 * even split when the word count changes.
 */
function rebalanceCaptionWords(
  existingWords: CaptionWord[],
  nextText: string,
  oldRange: { start: number; end: number },
  newRange: { start: number; end: number }
): CaptionWord[] {
  const tokens = nextText.split(/\s+/).filter(Boolean);
  if (!existingWords.length || existingWords.length !== tokens.length) {
    return wordsForCaption(nextText, newRange.start, newRange.end);
  }
  const oldDuration = Math.max(0.1, oldRange.end - oldRange.start);
  const newDuration = Math.max(0.1, newRange.end - newRange.start);
  const scale = newDuration / oldDuration;
  return existingWords.map((word, index) => ({
    ...word,
    word: tokens[index],
    start: roundTime(newRange.start + (word.start - oldRange.start) * scale),
    end: roundTime(newRange.start + (word.end - oldRange.start) * scale)
  }));
}

type TranscriptChunk = {
  start: number;
  end: number;
  text: string;
  words: CaptionWord[];
};

/**
 * Groups ASR words into Submagic-style caption chunks: short groups that break
 * on sentence punctuation and speech pauses so captions track the speaker.
 */
function chunkTranscriptWords(words: CaptionWord[], maxWordsPerChunk: number): TranscriptChunk[] {
  const maxWords = Math.max(2, Math.min(8, maxWordsPerChunk || 4));
  const chunks: TranscriptChunk[] = [];
  let current: CaptionWord[] = [];

  const flush = () => {
    if (!current.length) return;
    const start = roundTime(current[0].start);
    const end = roundTime(Math.max(current[current.length - 1].end, start + 0.3));
    chunks.push({
      start,
      end,
      text: cleanCaptionText(current.map((word) => word.word).join(" ")),
      words: current.map((word) => ({ ...word, start: roundTime(word.start), end: roundTime(word.end) }))
    });
    current = [];
  };

  for (let index = 0; index < words.length; index += 1) {
    const word = words[index];
    current.push(word);
    const next = words[index + 1];
    const sentenceEnd = /[.!?]$/.test(word.word.trim());
    const longPause = next ? next.start - word.end > 0.6 : false;
    if (current.length >= maxWords || (sentenceEnd && current.length >= 2) || longPause) flush();
    if (chunks.length >= 1000) break;
  }
  flush();

  return chunks;
}

function normalizeCutRange(startTime: number, endTime: number) {
  if (!Number.isFinite(startTime) || !Number.isFinite(endTime)) {
    throw new Error("Cut times must be finite numbers.");
  }
  const start = roundTime(Math.max(0, startTime));
  const end = roundTime(Math.max(0, endTime));
  if (end - start < 0.1) throw new Error("Cut end time must be after start time.");
  return { startTime: start, endTime: end };
}

function normalizeOptionalExcerpt(value: string | null | undefined) {
  if (value === null || value === undefined) return null;
  const clean = value.replace(/\s+/g, " ").trim();
  return clean ? clean.slice(0, 180) : null;
}

function backupTimestamp() {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

function clamp(value: number, min: number, max: number) {
  if (Number.isNaN(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function slug(value: string) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
}

function parseDuration(value: string | undefined) {
  if (!value) return null;
  const parts = value.split(":").map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return null;
  return parts[0] * 3600 + parts[1] * 60 + parts[2];
}

function parseJson<T>(value: string, fallback: T): T {
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function parseCodexPlan(rawText: string) {
  const trimmed = rawText.trim();
  try {
    const parsed = JSON.parse(trimmed) as { summary?: unknown; actions?: unknown };
    const actions = Array.isArray(parsed.actions) ? parsed.actions.map(String).filter(Boolean).slice(0, 8) : [];
    return {
      summary: typeof parsed.summary === "string" ? parsed.summary.slice(0, 500) : firstSentence(trimmed),
      actions: actions.length ? actions : fallbackActions(trimmed)
    };
  } catch {
    return {
      summary: firstSentence(trimmed),
      actions: fallbackActions(trimmed)
    };
  }
}

function firstSentence(value: string) {
  const clean = value.replace(/\s+/g, " ").trim();
  if (!clean) return "Codex returned an edit plan.";
  return clean.slice(0, 500);
}

function fallbackActions(value: string) {
  const lines = value
    .split(/\r?\n/)
    .map((line) => line.replace(/^[-*\d.\s]+/, "").trim())
    .filter((line) => line.length > 0 && line.length < 220);
  return (lines.length ? lines : ["Review pacing, captions, music, and export framing."]).slice(0, 8);
}

function nullableString(value: unknown) {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function nullableNumber(value: unknown) {
  return typeof value === "number" ? value : null;
}

function directorySize(dir: string): number {
  if (!fs.existsSync(dir)) return 0;
  let total = 0;
  for (const entry of fs.readdirSync(dir)) {
    const filePath = path.join(dir, entry);
    const stat = fs.lstatSync(filePath);
    if (stat.isSymbolicLink()) continue;
    if (stat.isDirectory()) {
      total += directorySize(filePath);
    } else {
      total += stat.size;
    }
  }
  return total;
}

function countFiles(dir: string, nestedDirName?: string): number {
  if (!fs.existsSync(dir)) return 0;
  let total = 0;
  for (const entry of fs.readdirSync(dir)) {
    const filePath = path.join(dir, entry);
    const stat = fs.lstatSync(filePath);
    if (stat.isSymbolicLink()) continue;
    if (stat.isDirectory()) {
      if (!nestedDirName || entry === nestedDirName) total += countFiles(filePath);
      else total += countFiles(filePath, nestedDirName);
    } else if (!nestedDirName) {
      total += 1;
    }
  }
  return total;
}

function removeSqliteSidecars(dbPath: string) {
  fs.rmSync(`${dbPath}-wal`, { force: true });
  fs.rmSync(`${dbPath}-shm`, { force: true });
}

function listBackups(vokkHome: string) {
  const backupsDir = path.join(vokkHome, "backups");
  if (!fs.existsSync(backupsDir)) return [];
  return fs
    .readdirSync(backupsDir)
    .filter((fileName) => /^vokk-.+\.sqlite$/.test(fileName))
    .map((fileName) => {
      const backupPath = path.join(backupsDir, fileName);
      return {
        path: backupPath,
        mtimeMs: fs.statSync(backupPath).mtimeMs
      };
    })
    .sort((left, right) => right.mtimeMs - left.mtimeMs);
}
