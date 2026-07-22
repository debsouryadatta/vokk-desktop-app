import { contextBridge, ipcRenderer } from "electron";
import type { ApplyStockBrollInput, BrollRangeInput, CreateCaptionInput, CreateCutInput, CreateProjectInput, ImportTranscriptInput, StockSearchInput, UpdateCaptionInput, UpdateCutInput, UpdateProjectInput, VokkDesktopApi } from "../shared/api";

const api: VokkDesktopApi = {
  platform: process.platform,
  getState: () => ipcRenderer.invoke("vokk:get-state"),
  chooseVideo: () => ipcRenderer.invoke("vokk:choose-video"),
  chooseCodexExecutable: () => ipcRenderer.invoke("vokk:choose-codex"),
  resetCodexPath: () => ipcRenderer.invoke("vokk:reset-codex"),
  createProject: (input: CreateProjectInput) => ipcRenderer.invoke("vokk:create-project", input),
  getProjectBundle: (projectId: string) => ipcRenderer.invoke("vokk:get-project-bundle", projectId),
  updateProject: (projectId: string, input: UpdateProjectInput) => ipcRenderer.invoke("vokk:update-project", projectId, input),
  updateCaption: (projectId: string, captionId: string, input: UpdateCaptionInput) => ipcRenderer.invoke("vokk:update-caption", projectId, captionId, input),
  createCaption: (projectId: string, input: CreateCaptionInput) => ipcRenderer.invoke("vokk:create-caption", projectId, input),
  deleteCaption: (projectId: string, captionId: string) => ipcRenderer.invoke("vokk:delete-caption", projectId, captionId),
  mergeCaptionWithNext: (projectId: string, captionId: string) => ipcRenderer.invoke("vokk:merge-caption-with-next", projectId, captionId),
  generateCaptions: (projectId: string) => ipcRenderer.invoke("vokk:generate-captions", projectId),
  getAssemblyAiStatus: () => ipcRenderer.invoke("vokk:assemblyai-status"),
  setAssemblyAiKey: (key: string | null) => ipcRenderer.invoke("vokk:set-assemblyai-key", key),
  copyText: (text: string) => ipcRenderer.invoke("vokk:copy-text", text),
  createCut: (projectId: string, input: CreateCutInput) => ipcRenderer.invoke("vokk:create-cut", projectId, input),
  createCuts: (projectId: string, inputs: CreateCutInput[]) => ipcRenderer.invoke("vokk:create-cuts", projectId, inputs),
  updateCut: (projectId: string, cutId: string, input: UpdateCutInput) => ipcRenderer.invoke("vokk:update-cut", projectId, cutId, input),
  deleteCut: (projectId: string, cutId: string) => ipcRenderer.invoke("vokk:delete-cut", projectId, cutId),
  undo: (projectId: string) => ipcRenderer.invoke("vokk:undo", projectId),
  redo: (projectId: string) => ipcRenderer.invoke("vokk:redo", projectId),
  searchStockAssets: (projectId: string, input: StockSearchInput) => ipcRenderer.invoke("vokk:search-stock-assets", projectId, input),
  applyStockBroll: (projectId: string, input: ApplyStockBrollInput) => ipcRenderer.invoke("vokk:apply-stock-broll", projectId, input),
  addLocalBroll: (projectId: string, input: BrollRangeInput) => ipcRenderer.invoke("vokk:add-local-broll", projectId, input),
  removeBroll: (projectId: string, brollId: string) => ipcRenderer.invoke("vokk:remove-broll", projectId, brollId),
  importTranscript: (projectId: string, input: ImportTranscriptInput) => ipcRenderer.invoke("vokk:import-transcript", projectId, input),
  deleteProject: (projectId: string) => ipcRenderer.invoke("vokk:delete-project", projectId),
  exportProject: (projectId: string) => ipcRenderer.invoke("vokk:export-project", projectId),
  cancelExport: (projectId: string) => ipcRenderer.invoke("vokk:cancel-export", projectId),
  runCodexEditPlan: (projectId: string) => ipcRenderer.invoke("vokk:run-codex-edit-plan", projectId),
  createBackup: () => ipcRenderer.invoke("vokk:create-backup"),
  restoreLatestBackup: () => ipcRenderer.invoke("vokk:restore-latest-backup"),
  cleanupStorage: () => ipcRenderer.invoke("vokk:cleanup-storage"),
  revealPath: (filePath: string) => ipcRenderer.invoke("vokk:reveal-path", filePath),
  getCodexStatus: () => ipcRenderer.invoke("vokk:codex-status")
};

contextBridge.exposeInMainWorld("vokk", api);
