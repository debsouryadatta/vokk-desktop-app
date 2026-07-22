import { app, BrowserWindow, clipboard, dialog, ipcMain, protocol, session, shell, type IpcMainInvokeEvent, type OpenDialogOptions } from "electron";
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { execFile, type ChildProcess, type ExecFileOptions } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import { LocalLogger } from "./logger";
import { downloadPexelsAsset, isAllowedPexelsUrl, searchPexels, thumbnailDataUrl } from "./pexels";
import type { CreateCaptionInput, CreateCutInput, CreateProjectInput, DesktopProjectBundle, ImportTranscriptInput, UpdateCaptionInput, UpdateCutInput, UpdateProjectInput } from "../shared/api";
import type { EditSnapshot, LocalStore } from "./localStore";
import { AUTO_EDIT_PRESETS, EXPORT_PRESETS } from "../core/constants";
import { vokkConfig } from "../shared/config";

const execFileAsync = promisify(execFile);
const defaultWindowState = {
  width: 1360,
  height: 880
};
const mediaTokens = new Map<string, string>();
const mediaPathTokens = new Map<string, string>();
const allowedImportPaths = new Set<string>();
const activeExports = new Set<string>();
const activeExportCancellers = new Map<string, () => void>();
const activeCodexPlans = new Set<string>();
const activeTranscriptions = new Set<string>();
const activeChildProcesses = new Set<ChildProcess>();

// Per-project undo/redo stacks of edit snapshots, kept in main-process memory.
const projectHistories = new Map<string, { undo: EditSnapshot[]; redo: EditSnapshot[] }>();
const HISTORY_LIMIT = 100;

let mainWindow: BrowserWindow | null = null;
let store: LocalStore | null = null;
let logger: LocalLogger | null = null;

configureTestRemoteDebugging();
configureElectronProfilePath();
configureSingleInstanceLock();

function registerMedia(filePath: string | null | undefined) {
  if (!filePath) return null;
  const resolvedPath = path.resolve(filePath);
  let token = mediaPathTokens.get(resolvedPath);
  if (!token) {
    token = randomUUID();
    mediaPathTokens.set(resolvedPath, token);
  }
  mediaTokens.set(token, resolvedPath);
  return `vokk-media://asset/${token}`;
}

function clearActiveMediaTokens() {
  mediaTokens.clear();
}

function clearAllMediaTokens() {
  mediaTokens.clear();
  mediaPathTokens.clear();
}

protocol.registerSchemesAsPrivileged([
  {
    scheme: "vokk-media",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      // The renderer fetches media bytes (waveform decode); responses carry an
      // explicit allow-origin header and tokens still gate every path.
      corsEnabled: true
    }
  }
]);

async function createWindow() {
  const preload = path.join(__dirname, "../preload/index.cjs");
  const windowState = readWindowState();
  const { maximized, ...windowBounds } = windowState;
  mainWindow = new BrowserWindow({
    ...windowBounds,
    minWidth: 1040,
    minHeight: 680,
    title: "VOKK",
    backgroundColor: "#f8f8fa",
    show: false,
    // Modern frameless chrome: the renderer draws its own toolbar and marks it
    // draggable, while macOS keeps native inset traffic lights.
    ...(process.platform === "darwin"
      ? { titleBarStyle: "hiddenInset" as const, trafficLightPosition: { x: 16, y: 15 } }
      : {}),
    webPreferences: {
      preload,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true
    }
  });
  if (maximized) mainWindow.maximize();

  mainWindow.once("ready-to-show", () => {
    saveWindowState(mainWindow);
    mainWindow?.show();
  });
  mainWindow.on("resize", () => saveWindowState(mainWindow));
  mainWindow.on("move", () => saveWindowState(mainWindow));
  mainWindow.on("maximize", () => saveWindowState(mainWindow));
  mainWindow.on("unmaximize", () => saveWindowState(mainWindow));
  mainWindow.on("close", () => saveWindowState(mainWindow));

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalUrl(url)) {
      void shell.openExternal(url);
    }
    return { action: "deny" };
  });

  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (!isTrustedRendererUrl(url)) {
      event.preventDefault();
    }
  });

  if (process.env.ELECTRON_RENDERER_URL) {
    await mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    await mainWindow.loadFile(path.join(__dirname, "../renderer/index.html"));
  }
}

function bindIpc() {
  handleTrusted("vokk:get-state", () => requireStore().getState(registerMedia));

  handleTrusted("vokk:choose-video", async () => {
    const options: OpenDialogOptions = {
      title: "Choose a source video",
      properties: ["openFile"],
      filters: [{ name: "Video", extensions: ["mp4", "mov", "webm"] }]
    };
    const result = mainWindow ? await dialog.showOpenDialog(mainWindow, options) : await dialog.showOpenDialog(options);
    if (result.canceled || !result.filePaths[0]) return null;
    allowedImportPaths.add(path.resolve(result.filePaths[0]));
    logInfo("video.selected");
    return result.filePaths[0];
  });

  handleTrusted("vokk:choose-codex", async () => {
    const options: OpenDialogOptions = {
      title: "Choose Codex CLI executable",
      properties: ["openFile"],
      filters: process.platform === "win32" ? [{ name: "Executable", extensions: ["exe", "cmd", "bat"] }] : undefined
    };
    const result = mainWindow ? await dialog.showOpenDialog(mainWindow, options) : await dialog.showOpenDialog(options);
    if (!result.canceled && result.filePaths[0]) {
      requireStore().setCodexPath(path.resolve(result.filePaths[0]));
      logInfo("codex.path.selected");
    }
    return getCodexStatus();
  });

  handleTrusted("vokk:reset-codex", () => {
    requireStore().setCodexPath(null);
    logInfo("codex.path.reset");
    return getCodexStatus();
  });

  handleTrusted("vokk:create-project", (_event, input: CreateProjectInput) => {
    const safeInput = validateCreateProjectInput(input);
    if (safeInput.sourcePath) {
      safeInput.sourcePath = assertAllowedImportPath(safeInput.sourcePath);
    }
    const project = requireStore().createProject(safeInput);
    logInfo("project.created", { projectId: project.id, hasSource: Boolean(project.original_path) });
    return project;
  });

  handleTrusted("vokk:get-project-bundle", (_event, projectId: string) => {
    const safeProjectId = validateId(projectId, "Project");
    clearActiveMediaTokens();
    return attachHistory(safeProjectId, requireStore().getProjectBundle(safeProjectId, registerMedia));
  });

  handleTrusted("vokk:update-project", (_event, projectId: string, input: UpdateProjectInput) => {
    const safeProjectId = validateId(projectId, "Project");
    const safeInput = validateUpdateProjectInput(input);
    assertNoActiveProjectJob(safeProjectId);
    return mutateWithHistory(safeProjectId, () => {
      const result = requireStore().updateProject(safeProjectId, safeInput);
      logInfo("project.updated", { projectId: safeProjectId });
      return result ? freshProjectBundle(safeProjectId) : null;
    });
  });

  handleTrusted("vokk:update-caption", (_event, projectId: string, captionId: string, input: UpdateCaptionInput) => {
    const safeProjectId = validateId(projectId, "Project");
    const safeCaptionId = validateId(captionId, "Caption");
    const safeInput = validateUpdateCaptionInput(input);
    assertNoActiveProjectJob(safeProjectId);
    return mutateWithHistory(safeProjectId, () => {
      const result = requireStore().updateCaption(safeProjectId, safeCaptionId, safeInput);
      logInfo("caption.updated", { projectId: safeProjectId, captionId: safeCaptionId });
      return result ? freshProjectBundle(safeProjectId) : null;
    });
  });

  handleTrusted("vokk:create-caption", (_event, projectId: string, input: CreateCaptionInput) => {
    const safeProjectId = validateId(projectId, "Project");
    const safeInput = validateCreateCaptionInput(input);
    assertNoActiveProjectJob(safeProjectId);
    return mutateWithHistory(safeProjectId, () => {
      const result = requireStore().createCaption(safeProjectId, safeInput);
      logInfo("caption.created", { projectId: safeProjectId });
      return result ? freshProjectBundle(safeProjectId) : null;
    });
  });

  handleTrusted("vokk:delete-caption", (_event, projectId: string, captionId: string) => {
    const safeProjectId = validateId(projectId, "Project");
    const safeCaptionId = validateId(captionId, "Caption");
    assertNoActiveProjectJob(safeProjectId);
    return mutateWithHistory(safeProjectId, () => {
      const result = requireStore().deleteCaption(safeProjectId, safeCaptionId);
      logInfo("caption.deleted", { projectId: safeProjectId, captionId: safeCaptionId });
      return result ? freshProjectBundle(safeProjectId) : null;
    });
  });

  handleTrusted("vokk:generate-captions", async (_event, projectId: string) => {
    const safeProjectId = validateId(projectId, "Project");
    return mutateWithHistory(safeProjectId, () => generateCaptionsWithAssemblyAi(safeProjectId));
  });

  handleTrusted("vokk:assemblyai-status", () => getAssemblyAiStatus());

  handleTrusted("vokk:set-assemblyai-key", (_event, key: unknown) => {
    if (key !== null && typeof key !== "string") throw new Error("AssemblyAI key is invalid.");
    const trimmed = typeof key === "string" ? key.trim() : null;
    if (trimmed && (trimmed.length < 16 || trimmed.length > 128)) {
      throw new Error("That does not look like an AssemblyAI API key.");
    }
    requireStore().setAssemblyAiKey(trimmed || null);
    logInfo("assemblyai.key_updated", { configured: Boolean(trimmed) });
    return getAssemblyAiStatus();
  });

  handleTrusted("vokk:pexels-status", () => getPexelsStatus());

  handleTrusted("vokk:set-pexels-key", (_event, key: unknown) => {
    if (key !== null && typeof key !== "string") throw new Error("Pexels key is invalid.");
    const trimmed = typeof key === "string" ? key.trim() : null;
    if (trimmed && (trimmed.length < 16 || trimmed.length > 128)) {
      throw new Error("That does not look like a Pexels API key.");
    }
    requireStore().setPexelsKey(trimmed || null);
    logInfo("pexels.key_updated", { configured: Boolean(trimmed) });
    return getPexelsStatus();
  });

  handleTrusted("vokk:copy-text", (_event, text: unknown) => {
    if (typeof text !== "string" || text.length > 200000) throw new Error("Clipboard text is invalid.");
    clipboard.writeText(text);
    return true;
  });

  handleTrusted("vokk:merge-caption-with-next", (_event, projectId: string, captionId: string) => {
    const safeProjectId = validateId(projectId, "Project");
    const safeCaptionId = validateId(captionId, "Caption");
    assertNoActiveProjectJob(safeProjectId);
    return mutateWithHistory(safeProjectId, () => {
      const result = requireStore().mergeCaptionWithNext(safeProjectId, safeCaptionId);
      logInfo("caption.merged", { projectId: safeProjectId, captionId: safeCaptionId });
      return result ? freshProjectBundle(safeProjectId) : null;
    });
  });

  handleTrusted("vokk:create-cut", (_event, projectId: string, input: CreateCutInput) => {
    const safeProjectId = validateId(projectId, "Project");
    const safeInput = validateCreateCutInput(input);
    assertNoActiveProjectJob(safeProjectId);
    return mutateWithHistory(safeProjectId, () => {
      const result = requireStore().createCut(safeProjectId, safeInput);
      logInfo("cut.created", { projectId: safeProjectId });
      return result ? freshProjectBundle(safeProjectId) : null;
    });
  });

  handleTrusted("vokk:create-cuts", (_event, projectId: string, inputs: unknown) => {
    const safeProjectId = validateId(projectId, "Project");
    if (!Array.isArray(inputs) || inputs.length > 500) throw new Error("Cut list is invalid.");
    const safeInputs = inputs.map((input) => validateCreateCutInput(input));
    assertNoActiveProjectJob(safeProjectId);
    return mutateWithHistory(safeProjectId, () => {
      const result = requireStore().createCuts(safeProjectId, safeInputs);
      logInfo("cuts.created", { projectId: safeProjectId, count: safeInputs.length });
      return result ? freshProjectBundle(safeProjectId) : null;
    });
  });

  handleTrusted("vokk:update-cut", (_event, projectId: string, cutId: string, input: UpdateCutInput) => {
    const safeProjectId = validateId(projectId, "Project");
    const safeCutId = validateId(cutId, "Cut");
    const safeInput = validateUpdateCutInput(input);
    assertNoActiveProjectJob(safeProjectId);
    return mutateWithHistory(safeProjectId, () => {
      const result = requireStore().updateCut(safeProjectId, safeCutId, safeInput);
      logInfo("cut.updated", { projectId: safeProjectId, cutId: safeCutId });
      return result ? freshProjectBundle(safeProjectId) : null;
    });
  });

  handleTrusted("vokk:delete-cut", (_event, projectId: string, cutId: string) => {
    const safeProjectId = validateId(projectId, "Project");
    const safeCutId = validateId(cutId, "Cut");
    assertNoActiveProjectJob(safeProjectId);
    return mutateWithHistory(safeProjectId, () => {
      const result = requireStore().deleteCut(safeProjectId, safeCutId);
      logInfo("cut.deleted", { projectId: safeProjectId, cutId: safeCutId });
      return result ? freshProjectBundle(safeProjectId) : null;
    });
  });

  handleTrusted("vokk:undo", (_event, projectId: string) => {
    const safeProjectId = validateId(projectId, "Project");
    assertNoActiveProjectJob(safeProjectId);
    const history = historyFor(safeProjectId);
    const previous = history.undo.pop();
    if (!previous) return attachHistory(safeProjectId, freshProjectBundle(safeProjectId));
    const current = requireStore().captureEditSnapshot(safeProjectId);
    try {
      const restored = requireStore().restoreEditSnapshot(safeProjectId, previous);
      if (!restored) {
        history.undo.push(previous);
        return attachHistory(safeProjectId, freshProjectBundle(safeProjectId));
      }
    } catch (error) {
      history.undo.push(previous);
      throw error;
    }
    if (current) {
      history.redo.push(current);
      if (history.redo.length > HISTORY_LIMIT) history.redo.shift();
    }
    logInfo("history.undo", { projectId: safeProjectId, undoLeft: history.undo.length });
    return attachHistory(safeProjectId, freshProjectBundle(safeProjectId));
  });

  handleTrusted("vokk:redo", (_event, projectId: string) => {
    const safeProjectId = validateId(projectId, "Project");
    assertNoActiveProjectJob(safeProjectId);
    const history = historyFor(safeProjectId);
    const next = history.redo.pop();
    if (!next) return attachHistory(safeProjectId, freshProjectBundle(safeProjectId));
    const current = requireStore().captureEditSnapshot(safeProjectId);
    try {
      const restored = requireStore().restoreEditSnapshot(safeProjectId, next);
      if (!restored) {
        history.redo.push(next);
        return attachHistory(safeProjectId, freshProjectBundle(safeProjectId));
      }
    } catch (error) {
      history.redo.push(next);
      throw error;
    }
    if (current) {
      history.undo.push(current);
      if (history.undo.length > HISTORY_LIMIT) history.undo.shift();
    }
    logInfo("history.redo", { projectId: safeProjectId, redoLeft: history.redo.length });
    return attachHistory(safeProjectId, freshProjectBundle(safeProjectId));
  });

  handleTrusted("vokk:search-stock-assets", async (_event, projectId: string, input: unknown) => {
    const safeProjectId = validateId(projectId, "Project");
    const safeInput = validateStockSearchInput(input);
    const activeStore = requireStore();
    const apiKey = activeStore.getPexelsKey();
    if (!apiKey) throw new Error("Add your Pexels API key first.");
    const project = activeStore.getProject(safeProjectId);
    if (!project) throw new Error("Project not found.");
    const orientation =
      project.aspect_ratio === "16:9" ? "landscape" : project.aspect_ratio === "1:1" ? "square" : "portrait";
    const assets = await searchPexels({
      apiKey,
      query: safeInput.query,
      type: safeInput.type,
      orientation,
      perPage: 18
    });
    // Thumbnails ride along as data URLs because the renderer cannot reach the
    // network and vokk-media tokens are recycled on every bundle refresh.
    const thumbsDir = path.join(activeStore.settings.vokkHome, "cache", "stock-thumbs");
    const withThumbnails = await Promise.all(
      assets.map(async (asset) => ({
        ...asset,
        thumbnail_url: await thumbnailDataUrl(thumbsDir, asset.thumbnail_url)
      }))
    );
    logInfo("stock.searched", { projectId: safeProjectId, type: safeInput.type, count: withThumbnails.length });
    return withThumbnails;
  });

  handleTrusted("vokk:apply-stock-broll", async (_event, projectId: string, input: unknown) => {
    const safeProjectId = validateId(projectId, "Project");
    const safe = validateApplyStockBrollInput(input);
    assertNoActiveProjectJob(safeProjectId);
    return mutateWithHistory(safeProjectId, async () => {
      const activeStore = requireStore();
      const extension = safe.asset.type === "video" ? ".mp4" : imageExtensionFromUrl(safe.asset.download_url);
      const destination = activeStore.newBrollAssetPath(safeProjectId, `${safe.asset.id}${extension}`);
      await downloadPexelsAsset(safe.asset.download_url, destination);
      const result = activeStore.createBroll(safeProjectId, {
        startTime: safe.startTime,
        endTime: safe.endTime,
        assetPath: destination,
        assetType: safe.asset.type,
        provider: "pexels",
        title: safe.asset.title,
        author: safe.asset.author,
        sourceUrl: safe.asset.source_url,
        searchQuery: safe.query
      });
      logInfo("broll.applied", { projectId: safeProjectId, assetId: safe.asset.id, type: safe.asset.type });
      return result ? freshProjectBundle(safeProjectId) : null;
    });
  });

  handleTrusted("vokk:add-local-broll", async (_event, projectId: string, input: unknown) => {
    const safeProjectId = validateId(projectId, "Project");
    const range = validateBrollRangeInput(input);
    assertNoActiveProjectJob(safeProjectId);
    const options: OpenDialogOptions = {
      title: "Choose a B-roll video or image",
      properties: ["openFile"],
      filters: [
        { name: "Media", extensions: ["mp4", "mov", "webm", "m4v", "jpg", "jpeg", "png", "gif", "webp"] },
        { name: "Video", extensions: ["mp4", "mov", "webm", "m4v"] },
        { name: "Image", extensions: ["jpg", "jpeg", "png", "gif", "webp"] }
      ]
    };
    const result = mainWindow ? await dialog.showOpenDialog(mainWindow, options) : await dialog.showOpenDialog(options);
    if (result.canceled || !result.filePaths[0]) return null;
    const sourcePath = path.resolve(result.filePaths[0]);
    return mutateWithHistory(safeProjectId, () => {
      const activeStore = requireStore();
      const imported = activeStore.importLocalBrollFile(safeProjectId, sourcePath);
      const bundleResult = activeStore.createBroll(safeProjectId, {
        startTime: range.startTime,
        endTime: range.endTime,
        assetPath: imported.assetPath,
        assetType: imported.assetType,
        provider: "local",
        title: path.basename(sourcePath)
      });
      logInfo("broll.local_added", { projectId: safeProjectId, type: imported.assetType });
      return bundleResult ? freshProjectBundle(safeProjectId) : null;
    });
  });

  handleTrusted("vokk:remove-broll", (_event, projectId: string, brollId: string) => {
    const safeProjectId = validateId(projectId, "Project");
    const safeBrollId = validateId(brollId, "B-roll");
    assertNoActiveProjectJob(safeProjectId);
    return mutateWithHistory(safeProjectId, () => {
      const result = requireStore().removeBroll(safeProjectId, safeBrollId);
      logInfo("broll.removed", { projectId: safeProjectId, brollId: safeBrollId });
      return result ? freshProjectBundle(safeProjectId) : null;
    });
  });

  handleTrusted("vokk:import-transcript", (_event, projectId: string, input: ImportTranscriptInput) => {
    const safeProjectId = validateId(projectId, "Project");
    const safeInput = validateImportTranscriptInput(input);
    assertNoActiveProjectJob(safeProjectId);
    return mutateWithHistory(safeProjectId, () => {
      const result = requireStore().importTranscript(safeProjectId, safeInput);
      logInfo("transcript.imported", { projectId: safeProjectId, captions: result?.captions.length ?? 0 });
      return result ? freshProjectBundle(safeProjectId) : null;
    });
  });

  handleTrusted("vokk:delete-project", (_event, projectId: string) => {
    const safeProjectId = validateId(projectId, "Project");
    assertNoActiveProjectJob(safeProjectId);
    const deleted = requireStore().deleteProject(safeProjectId);
    projectHistories.delete(safeProjectId);
    logInfo("project.deleted", { projectId: safeProjectId, deleted });
    return deleted;
  });

  handleTrusted("vokk:export-project", async (_event, projectId: string) => {
    return exportProjectWithGuard(validateId(projectId, "Project"));
  });

  handleTrusted("vokk:cancel-export", (_event, projectId: string) => {
    const safeProjectId = validateId(projectId, "Project");
    const cancelExport = activeExportCancellers.get(safeProjectId);
    if (!cancelExport) return freshProjectBundle(safeProjectId);
    logInfo("export.cancel_requested", { projectId: safeProjectId });
    cancelExport();
    requireStore().markExportCancelled(safeProjectId);
    return freshProjectBundle(safeProjectId);
  });

  handleTrusted("vokk:run-codex-edit-plan", async (_event, projectId: string) => {
    return runCodexEditPlan(validateId(projectId, "Project"));
  });

  handleTrusted("vokk:create-backup", () => {
    assertNoActiveJobs("Cannot create a backup while local jobs are running.");
    const result = requireStore().createBackup();
    logInfo("storage.backup", result);
    return result;
  });

  handleTrusted("vokk:restore-latest-backup", () => {
    assertNoActiveJobs("Cannot restore a backup while local jobs are running.");
    const result = requireStore().restoreLatestBackup();
    logInfo("storage.restore", result);
    clearAllMediaTokens();
    // Snapshots reference pre-restore rows, so the whole history is stale.
    projectHistories.clear();
    return result;
  });

  handleTrusted("vokk:cleanup-storage", () => {
    assertNoActiveJobs("Cannot clean cache while local jobs are running.");
    const result = requireStore().cleanupStorage();
    logInfo("storage.cleanup", result);
    return result;
  });

  handleTrusted("vokk:reveal-path", async (_event, filePath: string) => {
    const safePath = requireStore().assertInsideVokk(validateString(filePath, "Path", 4096));
    await shell.showItemInFolder(safePath);
  });

  handleTrusted("vokk:codex-status", () => getCodexStatus());
}

function handleTrusted(channel: string, handler: (event: IpcMainInvokeEvent, ...args: any[]) => unknown) {
  ipcMain.handle(channel, (event, ...args) => {
    assertTrustedIpcEvent(event);
    return handler(event, ...args);
  });
}

function assertTrustedIpcEvent(event: IpcMainInvokeEvent) {
  const frameUrl = event.senderFrame?.url ?? "";
  if (!mainWindow || event.sender !== mainWindow.webContents || !isTrustedRendererUrl(frameUrl)) {
    logInfo("ipc.rejected", { url: frameUrl });
    throw new Error("Rejected untrusted desktop IPC call.");
  }
}

function validateId(value: unknown, label: string) {
  if (typeof value !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    throw new Error(`${label} id is invalid.`);
  }
  return value;
}

function validateCreateProjectInput(value: unknown): CreateProjectInput {
  const input = assertPlainObject(value, "Project input");
  const autoEditPreset = validateEnum(input.autoEditPreset, AUTO_EDIT_PRESETS.map((preset) => preset.id), "Auto edit preset");
  const exportPreset = validateEnum(input.exportPreset, EXPORT_PRESETS.map((preset) => preset.id), "Export preset");
  return {
    title: input.title === undefined ? undefined : validateOptionalString(input.title, "Project title", 120),
    sourcePath: input.sourcePath === undefined ? undefined : validateOptionalString(input.sourcePath, "Source path", 4096),
    autoEditPreset,
    exportPreset
  };
}

function validateUpdateProjectInput(value: unknown): UpdateProjectInput {
  const input = assertPlainObject(value, "Project update");
  return {
    title: input.title === undefined ? undefined : validateOptionalString(input.title, "Project title", 120),
    bgMusicPath: input.bgMusicPath === undefined ? undefined : validateOptionalNullableString(input.bgMusicPath, "Music path", 4096),
    bgMusicVolume: input.bgMusicVolume === undefined ? undefined : validateFiniteNumber(input.bgMusicVolume, "Music volume"),
    captionFontSize: input.captionFontSize === undefined ? undefined : validateFiniteNumber(input.captionFontSize, "Caption size"),
    captionPositionPct: input.captionPositionPct === undefined ? undefined : validateFiniteNumber(input.captionPositionPct, "Caption position"),
    captionStyleId: input.captionStyleId === undefined ? undefined : validateString(input.captionStyleId, "Caption style", 64)
  };
}

function validateUpdateCaptionInput(value: unknown): UpdateCaptionInput {
  const input = assertPlainObject(value, "Caption update");
  return {
    text: input.text === undefined ? undefined : validateString(input.text, "Caption text", 240),
    startTime: input.startTime === undefined ? undefined : validateFiniteNumber(input.startTime, "Caption start time"),
    endTime: input.endTime === undefined ? undefined : validateFiniteNumber(input.endTime, "Caption end time"),
    isVisible: input.isVisible === undefined ? undefined : validateBoolean(input.isVisible, "Caption visibility")
  };
}

function validateCreateCaptionInput(value: unknown): CreateCaptionInput {
  const input = assertPlainObject(value, "Caption input");
  return {
    text: validateString(input.text, "Caption text", 240),
    startTime: input.startTime === undefined ? undefined : validateFiniteNumber(input.startTime, "Caption start time"),
    endTime: input.endTime === undefined ? undefined : validateFiniteNumber(input.endTime, "Caption end time"),
    afterCaptionId:
      input.afterCaptionId === undefined || input.afterCaptionId === null
        ? null
        : validateId(input.afterCaptionId, "Caption")
  };
}

function validateImportTranscriptInput(value: unknown): ImportTranscriptInput {
  const input = assertPlainObject(value, "Transcript import");
  return {
    text: validateString(input.text, "Transcript text", 40000)
  };
}

function validateCreateCutInput(value: unknown): CreateCutInput {
  const input = assertPlainObject(value, "Cut input");
  return {
    startTime: validateFiniteNumber(input.startTime, "Cut start time"),
    endTime: validateFiniteNumber(input.endTime, "Cut end time"),
    transcriptExcerpt: input.transcriptExcerpt === undefined ? undefined : validateOptionalNullableString(input.transcriptExcerpt, "Cut note", 180) ?? undefined,
    reason: input.reason === undefined ? undefined : (validateEnum(input.reason, ["manual", "silence"], "Cut reason") as "manual" | "silence")
  };
}

function validateUpdateCutInput(value: unknown): UpdateCutInput {
  const input = assertPlainObject(value, "Cut update");
  return {
    startTime: input.startTime === undefined ? undefined : validateFiniteNumber(input.startTime, "Cut start time"),
    endTime: input.endTime === undefined ? undefined : validateFiniteNumber(input.endTime, "Cut end time"),
    transcriptExcerpt: input.transcriptExcerpt === undefined ? undefined : validateOptionalNullableString(input.transcriptExcerpt, "Cut note", 180),
    isApplied: input.isApplied === undefined ? undefined : validateBoolean(input.isApplied, "Cut applied state")
  };
}

function validateStockSearchInput(value: unknown): { query: string; type: "video" | "image" } {
  const input = assertPlainObject(value, "Stock search");
  return {
    query: validateString(input.query, "Search query", 100).trim(),
    type: validateEnum(input.type, ["video", "image"], "Stock media type")
  };
}

function validateBrollRangeInput(value: unknown): { startTime: number; endTime: number } {
  const input = assertPlainObject(value, "B-roll range");
  const startTime = validateFiniteNumber(input.startTime, "B-roll start time");
  const endTime = validateFiniteNumber(input.endTime, "B-roll end time");
  if (startTime < 0 || endTime - startTime < 0.1) throw new Error("B-roll time range is invalid.");
  return { startTime, endTime };
}

function validateApplyStockBrollInput(value: unknown) {
  const input = assertPlainObject(value, "B-roll input");
  const range = validateBrollRangeInput(input);
  const rawAsset = assertPlainObject(input.asset, "Stock asset");
  const downloadUrl = validateString(rawAsset.download_url, "Download URL", 2048);
  if (!isAllowedPexelsUrl(downloadUrl)) throw new Error("Stock media must come from Pexels.");
  const id = validateString(rawAsset.id, "Stock asset id", 64).replace(/[^a-zA-Z0-9_-]/g, "");
  return {
    ...range,
    query: optionalCleanString(input.query, 100),
    asset: {
      id: id || "asset",
      type: validateEnum(rawAsset.type, ["video", "image"], "Stock asset type"),
      download_url: downloadUrl,
      title: optionalCleanString(rawAsset.title, 160),
      author: optionalCleanString(rawAsset.author, 120),
      source_url: optionalHttpsUrl(rawAsset.source_url)
    }
  };
}

function optionalCleanString(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") return null;
  const clean = value.replace(/\s+/g, " ").trim();
  return clean ? clean.slice(0, maxLength) : null;
}

function optionalHttpsUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2048) return null;
  try {
    return new URL(value).protocol === "https:" ? value : null;
  } catch {
    return null;
  }
}

function imageExtensionFromUrl(url: string): string {
  try {
    const pathname = new URL(url).pathname.toLowerCase();
    if (pathname.endsWith(".png")) return ".png";
    if (pathname.endsWith(".webp")) return ".webp";
  } catch {
    // Fall through to the default.
  }
  return ".jpg";
}

function assertPlainObject(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label} is invalid.`);
  }
  return value as Record<string, unknown>;
}

function validateEnum<T extends string>(value: unknown, allowed: T[], label: string): T {
  if (typeof value !== "string" || !allowed.includes(value as T)) {
    throw new Error(`${label} is invalid.`);
  }
  return value as T;
}

function validateString(value: unknown, label: string, maxLength: number) {
  if (typeof value !== "string") throw new Error(`${label} is invalid.`);
  const trimmed = value.trim();
  if (!trimmed) throw new Error(`${label} cannot be empty.`);
  if (value.length > maxLength) throw new Error(`${label} is too long.`);
  return value;
}

function validateOptionalString(value: unknown, label: string, maxLength: number) {
  if (value === undefined) return undefined;
  return validateString(value, label, maxLength);
}

function validateOptionalNullableString(value: unknown, label: string, maxLength: number) {
  if (value === null) return null;
  return validateString(value, label, maxLength);
}

function validateFiniteNumber(value: unknown, label: string) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`${label} must be a finite number.`);
  }
  return value;
}

function validateBoolean(value: unknown, label: string) {
  if (typeof value !== "boolean") throw new Error(`${label} must be true or false.`);
  return value;
}

function requireStore() {
  if (!store) throw new Error("Local store has not been initialized.");
  return store;
}

function freshProjectBundle(projectId: string) {
  clearActiveMediaTokens();
  return requireStore().getProjectBundle(projectId, registerMedia);
}

function historyFor(projectId: string) {
  let history = projectHistories.get(projectId);
  if (!history) {
    history = { undo: [], redo: [] };
    projectHistories.set(projectId, history);
  }
  return history;
}

/** Stamps the bundle with the project's current undo/redo availability. */
function attachHistory(projectId: string, bundle: DesktopProjectBundle | null): DesktopProjectBundle | null {
  if (!bundle) return bundle;
  const history = projectHistories.get(projectId);
  bundle.history = {
    canUndo: Boolean(history?.undo.length),
    canRedo: Boolean(history?.redo.length)
  };
  return bundle;
}

/**
 * Runs a mutation and, if it actually changed editable state, pushes the
 * pre-mutation snapshot onto the undo stack (clearing redo). No-op mutations
 * leave the history untouched.
 */
async function mutateWithHistory(
  projectId: string,
  run: () => DesktopProjectBundle | null | Promise<DesktopProjectBundle | null>
): Promise<DesktopProjectBundle | null> {
  const before = requireStore().captureEditSnapshot(projectId);
  const result = await run();
  if (before && result) {
    const after = requireStore().captureEditSnapshot(projectId);
    if (after && JSON.stringify(after) !== JSON.stringify(before)) {
      const history = historyFor(projectId);
      history.undo.push(before);
      if (history.undo.length > HISTORY_LIMIT) history.undo.shift();
      history.redo = [];
    }
  }
  return attachHistory(projectId, result);
}

function assertAllowedImportPath(filePath: string) {
  const resolved = path.resolve(filePath);
  if (allowedImportPaths.has(resolved)) return resolved;

  const sample = requireStore().listSampleVideos().some((video) => path.resolve(video.path) === resolved);
  if (sample) return resolved;

  throw new Error("This video path was not selected through VOKK.");
}

async function getCodexStatus() {
  const configuredPath = requireStore().getCodexPath();
  const executable = configuredPath || "codex";
  try {
    const { stdout } = await execFileAsync(executable, ["--version"], { timeout: 8000 });
    return {
      installed: true,
      version: stdout.trim() || null,
      path: configuredPath,
      error: null
    };
  } catch (error) {
    return {
      installed: false,
      version: null,
      path: configuredPath,
      error: error instanceof Error ? error.message : "Codex CLI was not found."
    };
  }
}

function assertNoActiveProjectJob(projectId: string) {
  if (activeExports.has(projectId)) throw new Error("This project is exporting. Wait for the local export to finish.");
  if (activeCodexPlans.has(projectId)) throw new Error("Codex is planning this project. Wait for the local plan to finish.");
  if (activeTranscriptions.has(projectId)) throw new Error("Captions are being generated for this project. Wait for transcription to finish.");
}

function assertNoActiveJobs(message: string) {
  if (activeExports.size > 0 || activeCodexPlans.size > 0 || activeTranscriptions.size > 0) throw new Error(message);
}

function getAssemblyAiStatus() {
  const key = requireStore().getAssemblyAiKey();
  return {
    configured: Boolean(key),
    maskedKey: key ? `${key.slice(0, 4)}••••${key.slice(-4)}` : null
  };
}

function getPexelsStatus() {
  const key = requireStore().getPexelsKey();
  return {
    configured: Boolean(key),
    maskedKey: key ? `${key.slice(0, 4)}••••${key.slice(-4)}` : null
  };
}

async function generateCaptionsWithAssemblyAi(projectId: string) {
  assertNoActiveProjectJob(projectId);
  const apiKey = requireStore().getAssemblyAiKey();
  if (!apiKey) throw new Error("Add your AssemblyAI API key first.");

  activeTranscriptions.add(projectId);
  const started = Date.now();
  logInfo("transcription.started", { projectId });
  let audio: { path: string; isTemporary: boolean } | null = null;
  try {
    audio = requireStore().prepareTranscriptionAudio(projectId);
    const { transcribeWithAssemblyAi } = await import("./assemblyai");
    const transcript = await transcribeWithAssemblyAi({
      apiKey,
      mediaPath: audio.path,
      onStatus: (label) => logInfo("transcription.status", { projectId, label })
    });
    const result = requireStore().applyGeneratedTranscript(projectId, transcript);
    logInfo("transcription.completed", {
      projectId,
      durationMs: Date.now() - started,
      words: transcript.words.length,
      captions: result?.captions.length ?? 0
    });
    return result ? freshProjectBundle(projectId) : null;
  } catch (error) {
    logError("transcription.failed", error, { projectId, durationMs: Date.now() - started });
    throw error;
  } finally {
    if (audio?.isTemporary) fs.rmSync(audio.path, { force: true });
    activeTranscriptions.delete(projectId);
  }
}

async function exportProjectWithGuard(projectId: string) {
  if (activeExports.has(projectId)) {
    logInfo("export.duplicate_rejected", { projectId });
    throw new Error("This project is already exporting.");
  }
  if (activeCodexPlans.has(projectId)) throw new Error("Codex is planning this project. Wait for the local plan to finish.");
  activeExports.add(projectId);
  const { makeCancelSignal } = await import("@remotion/renderer");
  const remotionCancel = makeCancelSignal();
  const abortController = new AbortController();
  activeExportCancellers.set(projectId, () => {
    remotionCancel.cancel();
    abortController.abort();
  });
  const started = Date.now();
  logInfo("export.started", { projectId });

  try {
    const result = await requireStore().exportProject(projectId, {
      cancelSignal: remotionCancel.cancelSignal,
      abortSignal: abortController.signal
    });
    logInfo("export.completed", { projectId, durationMs: Date.now() - started, exportPath: result.exportPath });
    return result;
  } catch (error) {
    if (abortController.signal.aborted) {
      requireStore().markExportCancelled(projectId);
      logInfo("export.cancelled", { projectId, durationMs: Date.now() - started });
      throw new Error("Export cancelled.");
    }
    logError("export.failed", error, { projectId, durationMs: Date.now() - started });
    throw error;
  } finally {
    activeExportCancellers.delete(projectId);
    activeExports.delete(projectId);
  }
}

async function runCodexEditPlan(projectId: string) {
  if (activeCodexPlans.has(projectId)) {
    logInfo("codex.plan.duplicate_rejected", { projectId });
    throw new Error("Codex is already planning this project.");
  }
  if (activeExports.has(projectId)) throw new Error("This project is exporting. Wait for the local export to finish.");
  activeCodexPlans.add(projectId);
  const activeStore = requireStore();
  const plan = activeStore.createCodexEditPlan(projectId);
  const configuredPath = activeStore.getCodexPath();
  const executable = configuredPath || "codex";
  const tmpDir = path.join(activeStore.settings.vokkHome, "tmp", "codex");
  fs.mkdirSync(tmpDir, { recursive: true });
  const outputPath = path.join(tmpDir, `${plan.id}.md`);

  try {
    logInfo("codex.plan.started", { projectId, planId: plan.id });
    const context = activeStore.getCodexPlanContext(projectId);
    const prompt = buildCodexEditPlanPrompt(context);
    const { stdout } = await execFileTracked(
      executable,
      [
        "exec",
        "--ephemeral",
        "--skip-git-repo-check",
        "--sandbox",
        "read-only",
        "--ask-for-approval",
        "never",
        "--color",
        "never",
        "--output-last-message",
        outputPath,
        prompt
      ],
      {
        cwd: activeStore.settings.vokkHome,
        timeout: 180000,
        maxBuffer: 10 * 1024 * 1024
      }
    );
    const rawText = fs.existsSync(outputPath) ? fs.readFileSync(outputPath, "utf8") : stdout;
    const result = activeStore.completeCodexEditPlan(plan.id, rawText);
    logInfo("codex.plan.completed", { projectId, planId: plan.id });
    return result;
  } catch (error) {
    logError("codex.plan.failed", error, { projectId, planId: plan.id });
    return activeStore.failCodexEditPlan(plan.id, error instanceof Error ? error.message : "Codex edit planning failed.");
  } finally {
    fs.rmSync(outputPath, { force: true });
    activeCodexPlans.delete(projectId);
  }
}

function execFileTracked(file: string, args: string[], options: ExecFileOptions & { maxBuffer?: number }) {
  return new Promise<{ stdout: string; stderr: string }>((resolve, reject) => {
    const child = execFile(file, args, options, (error, stdout, stderr) => {
      activeChildProcesses.delete(child);
      if (error) {
        reject(error);
        return;
      }
      resolve({ stdout: String(stdout), stderr: String(stderr) });
    });
    activeChildProcesses.add(child);
  });
}

function terminateTrackedChildren() {
  for (const cancelExport of activeExportCancellers.values()) {
    cancelExport();
  }
  activeExportCancellers.clear();

  for (const child of activeChildProcesses) {
    if (child.killed) continue;
    child.kill("SIGTERM");
    const timer = setTimeout(() => {
      if (!child.killed) child.kill("SIGKILL");
    }, 1500);
    timer.unref();
  }
  activeChildProcesses.clear();
}

function buildCodexEditPlanPrompt(context: unknown) {
  return [
    "You are helping plan a local desktop video edit for VOKK.",
    "Return only compact JSON with this shape: {\"summary\":\"one sentence\",\"actions\":[\"action 1\",\"action 2\",\"action 3\"]}.",
    "Do not ask follow-up questions. Do not mention implementation details. Do not include markdown.",
    "Focus on pacing, caption clarity, music fit, framing, and export readiness.",
    "Project context:",
    JSON.stringify(context, null, 2)
  ].join("\n");
}

/**
 * Streams a local media file with HTTP Range support. Seeking a <video> to an
 * unbuffered position issues Range requests; serving the whole file instead
 * stalls Chromium's media pipeline (video "plays" but time never advances).
 */
function mediaFileResponse(filePath: string, rangeHeader: string | null): Response {
  const stat = fs.statSync(filePath);
  const baseHeaders: Record<string, string> = {
    "Content-Type": mediaContentType(filePath),
    "Accept-Ranges": "bytes",
    "Access-Control-Allow-Origin": "*"
  };

  const match = rangeHeader ? /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim()) : null;
  if (match && (match[1] || match[2])) {
    const start = match[1] ? Number(match[1]) : Math.max(0, stat.size - Number(match[2]));
    const end = match[1] && match[2] ? Math.min(Number(match[2]), stat.size - 1) : stat.size - 1;
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= stat.size) {
      return new Response(null, {
        status: 416,
        headers: { ...baseHeaders, "Content-Range": `bytes */${stat.size}` }
      });
    }
    return new Response(Readable.toWeb(fs.createReadStream(filePath, { start, end })) as unknown as BodyInit, {
      status: 206,
      headers: {
        ...baseHeaders,
        "Content-Range": `bytes ${start}-${end}/${stat.size}`,
        "Content-Length": String(end - start + 1)
      }
    });
  }

  return new Response(Readable.toWeb(fs.createReadStream(filePath)) as unknown as BodyInit, {
    status: 200,
    headers: { ...baseHeaders, "Content-Length": String(stat.size) }
  });
}

function mediaContentType(filePath: string) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".mp4" || ext === ".m4v") return "video/mp4";
  if (ext === ".mov") return "video/quicktime";
  if (ext === ".webm") return "video/webm";
  if (ext === ".mp3") return "audio/mpeg";
  if (ext === ".aac") return "audio/aac";
  if (ext === ".m4a") return "audio/mp4";
  if (ext === ".ogg") return "audio/ogg";
  if (ext === ".flac") return "audio/flac";
  if (ext === ".wav") return "audio/wav";
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".png") return "image/png";
  return "application/octet-stream";
}

function logInfo(event: string, details: Record<string, unknown> = {}) {
  logger?.info(event, details);
}

function logError(event: string, error: unknown, details: Record<string, unknown> = {}) {
  logger?.error(event, error, details);
}

app.whenReady().then(async () => {
  const { LocalStore } = await import("./localStore");
  store = new LocalStore();
  logger = new LocalLogger(store.settings.vokkHome);
  logInfo("app.ready", { vokkHome: store.settings.vokkHome });
  configureRendererSessionGuards();

  protocol.handle("vokk-media", (request) => {
    const url = new URL(request.url);
    const token = url.pathname.replace(/^\//, "");
    const filePath = mediaTokens.get(token);
    if (!filePath) return new Response("Not found", { status: 404 });
    if (!fs.existsSync(filePath)) return new Response("Not found", { status: 404 });
    return mediaFileResponse(filePath, request.headers.get("range"));
  });

  bindIpc();
  await createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) void createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("before-quit", () => {
  logInfo("app.before_quit");
  terminateTrackedChildren();
  clearAllMediaTokens();
  activeExports.clear();
  activeCodexPlans.clear();
  activeTranscriptions.clear();
  store?.close();
  store = null;
  logger = null;
});

function configureElectronProfilePath() {
  const vokkHome = resolveVokkHomeForMain();
  const profileDir = path.join(vokkHome, "electron-profile");
  fs.mkdirSync(profileDir, { recursive: true });
  app.setPath("userData", profileDir);
}

function configureTestRemoteDebugging() {
  const port = process.env.VOKK_REMOTE_DEBUGGING_PORT?.trim();
  if (!port) return;
  if (!/^\d{2,5}$/.test(port)) throw new Error("Invalid VOKK_REMOTE_DEBUGGING_PORT.");
  app.commandLine.appendSwitch("remote-debugging-port", port);
}

function resolveVokkHomeForMain() {
  const smokeOverride = process.env.VOKK_HOME?.trim();
  if (smokeOverride) return path.resolve(smokeOverride);
  if (vokkConfig.homePath) return path.resolve(vokkConfig.homePath);
  return path.join(process.env.HOME || process.env.USERPROFILE || process.cwd(), vokkConfig.homeDirName);
}

type WindowState = {
  width: number;
  height: number;
  x?: number;
  y?: number;
  maximized?: boolean;
};

function windowStatePath() {
  return path.join(resolveVokkHomeForMain(), "config", "window-state.json");
}

function readWindowState(): WindowState {
  const filePath = windowStatePath();
  if (!fs.existsSync(filePath)) return defaultWindowState;

  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8")) as Record<string, unknown>;
    const width = sanitizeWindowNumber(parsed.width, 1040, 3840, defaultWindowState.width);
    const height = sanitizeWindowNumber(parsed.height, 680, 2160, defaultWindowState.height);
    const x = sanitizeOptionalWindowNumber(parsed.x, -10000, 10000);
    const y = sanitizeOptionalWindowNumber(parsed.y, -10000, 10000);
    return {
      width,
      height,
      ...(x === undefined ? {} : { x }),
      ...(y === undefined ? {} : { y }),
      maximized: parsed.maximized === true
    };
  } catch {
    return defaultWindowState;
  }
}

function saveWindowState(window: BrowserWindow | null) {
  if (!window || window.isDestroyed()) return;
  const bounds = window.getBounds();
  const next: WindowState = {
    width: sanitizeWindowNumber(bounds.width, 1040, 3840, defaultWindowState.width),
    height: sanitizeWindowNumber(bounds.height, 680, 2160, defaultWindowState.height),
    x: sanitizeWindowNumber(bounds.x, -10000, 10000, 0),
    y: sanitizeWindowNumber(bounds.y, -10000, 10000, 0),
    maximized: window.isMaximized()
  };
  const filePath = windowStatePath();
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(next, null, 2)}\n`);
}

function sanitizeWindowNumber(value: unknown, min: number, max: number, fallback: number) {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.round(value)));
}

function sanitizeOptionalWindowNumber(value: unknown, min: number, max: number) {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  return Math.max(min, Math.min(max, Math.round(value)));
}

function configureSingleInstanceLock() {
  const hasLock = app.requestSingleInstanceLock({ vokkHome: resolveVokkHomeForMain() });
  if (!hasLock) {
    app.quit();
    return;
  }

  app.on("second-instance", () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });
}

function configureRendererSessionGuards() {
  const rendererSession = session.defaultSession;
  rendererSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    // Fullscreen is the one capability the local editor legitimately needs.
    if (permission === "fullscreen") {
      callback(true);
      return;
    }
    logInfo("permission.rejected", { permission });
    callback(false);
  });
  rendererSession.setPermissionCheckHandler((_webContents, permission) => {
    if (permission === "fullscreen") return true;
    logInfo("permission.check_rejected", { permission });
    return false;
  });
  rendererSession.webRequest.onBeforeRequest((details, callback) => {
    const allowed = isAllowedRendererRequest(details.url);
    if (!allowed) logInfo("network.request_blocked", { url: redactUrlForLog(details.url), resourceType: details.resourceType });
    callback({ cancel: !allowed });
  });
}

function isAllowedRendererRequest(url: string) {
  try {
    const parsed = new URL(url);
    if (["file:", "data:", "blob:", "vokk-media:"].includes(parsed.protocol)) return true;

    const devUrl = process.env.ELECTRON_RENDERER_URL;
    if (!devUrl) return false;

    const parsedDev = new URL(devUrl);
    if (["http:", "https:", "ws:", "wss:"].includes(parsed.protocol) && parsed.hostname === parsedDev.hostname && parsed.port === parsedDev.port) {
      return true;
    }
  } catch {
    return false;
  }

  return false;
}

function redactUrlForLog(url: string) {
  try {
    const parsed = new URL(url);
    return `${parsed.protocol}//${parsed.host}${parsed.pathname}`;
  } catch {
    return "invalid-url";
  }
}

function isTrustedRendererUrl(url: string) {
  if (url.startsWith("file://")) {
    try {
      return path.resolve(fileURLToPath(url)) === path.resolve(path.join(__dirname, "../renderer/index.html"));
    } catch {
      return false;
    }
  }

  const devUrl = process.env.ELECTRON_RENDERER_URL;
  if (!devUrl) return false;

  try {
    const parsed = new URL(url);
    const parsedDev = new URL(devUrl);
    return parsed.origin === parsedDev.origin;
  } catch {
    return false;
  }
}

function isSafeExternalUrl(url: string) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "mailto:";
  } catch {
    return false;
  }
}
