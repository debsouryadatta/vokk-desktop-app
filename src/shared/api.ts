import type { AutoEditPresetId, ExportPresetId, Project, ProjectBundle, StockAsset } from "../core";

export type DesktopSettings = {
  vokkHome: string;
  codexPath: string | null;
  logPath: string;
  exportsPath: string;
};

export type StorageStats = {
  vokkHome: string;
  totalBytes: number;
  projectCount: number;
  exportCount: number;
  backupCount: number;
  latestBackupPath: string | null;
  dbBytes: number;
};

export type CleanupResult = {
  bytesFreed: number;
};

export type BackupResult = {
  backupPath: string;
  bytes: number;
};

export type RestoreBackupResult = {
  backupPath: string;
  safetyBackupPath: string;
  bytes: number;
};

export type SampleVideo = {
  id: string;
  name: string;
  path: string;
  sizeBytes: number;
};

export type LocalExportItem = {
  id: string;
  name: string;
  path: string;
  sizeBytes: number;
  createdAt: string;
  projectId: string | null;
  projectTitle: string | null;
};

export type DesktopState = {
  settings: DesktopSettings;
  storage: StorageStats;
  projects: Project[];
  sampleVideos: SampleVideo[];
  exports: LocalExportItem[];
};

export type CreateProjectInput = {
  title?: string;
  sourcePath?: string;
  autoEditPreset: AutoEditPresetId;
  exportPreset: ExportPresetId;
};

export type UpdateProjectInput = {
  title?: string;
  bgMusicPath?: string | null;
  bgMusicVolume?: number;
  captionFontSize?: number;
  captionPositionPct?: number;
  captionStyleId?: string;
};

export type UpdateCaptionInput = {
  text?: string;
  startTime?: number;
  endTime?: number;
  isVisible?: boolean;
};

export type CreateCaptionInput = {
  text: string;
  startTime?: number;
  endTime?: number;
  afterCaptionId?: string | null;
};

export type CreateCutInput = {
  startTime: number;
  endTime: number;
  transcriptExcerpt?: string;
  reason?: "manual" | "silence";
};

export type UpdateCutInput = {
  startTime?: number;
  endTime?: number;
  transcriptExcerpt?: string | null;
  isApplied?: boolean;
};

export type ImportTranscriptInput = {
  text: string;
};

export type StockSearchInput = {
  query: string;
  type: "video" | "image";
};

export type BrollRangeInput = {
  startTime: number;
  endTime: number;
};

export type ApplyStockBrollInput = BrollRangeInput & {
  asset: StockAsset;
  query?: string | null;
};

export type AssemblyAiStatus = {
  configured: boolean;
  maskedKey: string | null;
};

export type PexelsStatus = {
  configured: boolean;
  maskedKey: string | null;
};

export type ExportResult = {
  project: Project;
  exportPath: string;
};

export type CodexStatus = {
  installed: boolean;
  version: string | null;
  path: string | null;
  error: string | null;
};

export type CodexEditPlan = {
  id: string;
  projectId: string;
  status: "running" | "ready" | "error";
  summary: string | null;
  actions: string[];
  rawText: string | null;
  error: string | null;
  createdAt: string;
};

export type EditHistoryInfo = {
  canUndo: boolean;
  canRedo: boolean;
};

export type DesktopProjectBundle = ProjectBundle & {
  editPlan: CodexEditPlan | null;
  /** Undo/redo availability for the project, maintained by the main process. */
  history?: EditHistoryInfo;
};

export type VokkDesktopApi = {
  platform: NodeJS.Platform;
  getState(): Promise<DesktopState>;
  chooseVideo(): Promise<string | null>;
  chooseCodexExecutable(): Promise<CodexStatus>;
  resetCodexPath(): Promise<CodexStatus>;
  createProject(input: CreateProjectInput): Promise<Project>;
  getProjectBundle(projectId: string): Promise<DesktopProjectBundle | null>;
  updateProject(projectId: string, input: UpdateProjectInput): Promise<DesktopProjectBundle | null>;
  updateCaption(projectId: string, captionId: string, input: UpdateCaptionInput): Promise<DesktopProjectBundle | null>;
  createCaption(projectId: string, input: CreateCaptionInput): Promise<DesktopProjectBundle | null>;
  deleteCaption(projectId: string, captionId: string): Promise<DesktopProjectBundle | null>;
  mergeCaptionWithNext(projectId: string, captionId: string): Promise<DesktopProjectBundle | null>;
  generateCaptions(projectId: string): Promise<DesktopProjectBundle | null>;
  getAssemblyAiStatus(): Promise<AssemblyAiStatus>;
  setAssemblyAiKey(key: string | null): Promise<AssemblyAiStatus>;
  copyText(text: string): Promise<boolean>;
  createCut(projectId: string, input: CreateCutInput): Promise<DesktopProjectBundle | null>;
  createCuts(projectId: string, inputs: CreateCutInput[]): Promise<DesktopProjectBundle | null>;
  updateCut(projectId: string, cutId: string, input: UpdateCutInput): Promise<DesktopProjectBundle | null>;
  deleteCut(projectId: string, cutId: string): Promise<DesktopProjectBundle | null>;
  undo(projectId: string): Promise<DesktopProjectBundle | null>;
  redo(projectId: string): Promise<DesktopProjectBundle | null>;
  getPexelsStatus(): Promise<PexelsStatus>;
  setPexelsKey(key: string | null): Promise<PexelsStatus>;
  searchStockAssets(projectId: string, input: StockSearchInput): Promise<StockAsset[]>;
  applyStockBroll(projectId: string, input: ApplyStockBrollInput): Promise<DesktopProjectBundle | null>;
  /** Opens a file picker; resolves null when the user cancels. */
  addLocalBroll(projectId: string, input: BrollRangeInput): Promise<DesktopProjectBundle | null>;
  removeBroll(projectId: string, brollId: string): Promise<DesktopProjectBundle | null>;
  importTranscript(projectId: string, input: ImportTranscriptInput): Promise<DesktopProjectBundle | null>;
  deleteProject(projectId: string): Promise<boolean>;
  exportProject(projectId: string): Promise<ExportResult>;
  cancelExport(projectId: string): Promise<DesktopProjectBundle | null>;
  runCodexEditPlan(projectId: string): Promise<CodexEditPlan>;
  createBackup(): Promise<BackupResult>;
  restoreLatestBackup(): Promise<RestoreBackupResult>;
  cleanupStorage(): Promise<CleanupResult>;
  revealPath(filePath: string): Promise<void>;
  getCodexStatus(): Promise<CodexStatus>;
};
