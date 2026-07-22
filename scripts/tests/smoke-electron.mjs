import { _electron as electron, chromium } from "playwright";
import electronPath from "electron";
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { DatabaseSync } from "node:sqlite";

const execFileAsync = promisify(execFile);
const projectRoot = path.resolve(import.meta.dirname, "../..");
const appEntry = path.join(projectRoot, "out", "main", "index.cjs");
// Keep in sync with `packagedExecutable` in src/shared/config.ts
const packagedExecutable = process.argv.includes("--packaged")
  ? resolvePackagedExecutable("release/mac-arm64/VOKK.app/Contents/MacOS/VOKK")
  : null;
const vokkHome = fs.mkdtempSync(path.join(os.tmpdir(), "vokk-electron-smoke-"));
const screenshotDir = path.join(vokkHome, "logs", "screenshots");
fs.mkdirSync(screenshotDir, { recursive: true });
const invalidSampleDir = path.join(projectRoot, "data", "uploads", "zzzz-vokk-invalid-smoke");
const invalidSamplePath = path.join(invalidSampleDir, "original.mp4");
fs.mkdirSync(invalidSampleDir, { recursive: true });
fs.writeFileSync(invalidSamplePath, "not a real mp4");
const fakeBin = path.join(vokkHome, "fake-bin");
fs.mkdirSync(fakeBin, { recursive: true });
const fakeCodex = path.join(fakeBin, "codex");
fs.writeFileSync(
  fakeCodex,
  `#!/usr/bin/env node
const fs = require("fs");
const args = process.argv.slice(2);
if (args.includes("--version")) {
  console.log("codex-vokk-smoke");
  process.exit(0);
}
const outputFlag = args.indexOf("--output-last-message");
const outputPath = outputFlag >= 0 ? args[outputFlag + 1] : null;
const response = JSON.stringify({
  summary: "Tighten the intro and keep captions direct for a clean local export.",
  actions: ["Trim dead air before the first caption", "Keep music low under speech", "Export once captions are aligned"]
});
if (outputPath) fs.writeFileSync(outputPath, response);
console.log(response);
`,
  { mode: 0o755 }
);

let app;
const launchEnv = {
  ...process.env,
  PATH: `${fakeBin}${path.delimiter}${process.env.PATH ?? ""}`,
  VOKK_HOME: vokkHome,
  NODE_ENV: "test"
};

try {
  app = await launchApp({
    executablePath: packagedExecutable,
    env: launchEnv
  });

  let page = await app.firstWindow();
  await page.waitForLoadState("domcontentloaded");
  const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute("content");
  for (const directive of ["default-src 'self'", "script-src 'self'", "object-src 'none'", "base-uri 'none'", "frame-ancestors 'none'"]) {
    if (!csp?.includes(directive)) {
      throw new Error(`Expected renderer CSP to include ${directive}: ${csp}`);
    }
  }
  const remoteFetchBlocked = await page.evaluate(async () => {
    try {
      await fetch("https://example.com/vokk-smoke-network-check");
      return false;
    } catch {
      return true;
    }
  });
  if (!remoteFetchBlocked) {
    throw new Error("Expected renderer remote network fetch to be blocked.");
  }
  await page.getByRole("button", { name: "New Cut" }).waitFor({ timeout: 15000 });
  await assertVisibleBox(page.locator(".sidebar"), "sidebar");
  await assertVisibleBox(page.locator(".workspace"), "workspace");
  await assertScreenshotNonBlank(page, "dashboard");
  await page.getByRole("button", { name: "New Cut" }).click();
  await page.getByText("SAMPLE UPLOADS").waitFor({ timeout: 15000 });
  await page.locator(".sample-row").first().click();
  const importState = await page.evaluate(async () => {
    const state = await window.vokk.getState();
    const project = state.projects[0];
    return {
      status: project?.status ?? null,
      duration: project?.duration_seconds ?? null,
      hasOriginal: Boolean(project?.original_path)
    };
  });
  if (!importState.hasOriginal || importState.status !== "ready" || !importState.duration || importState.duration <= 0) {
    throw new Error(`Expected valid sample import to store a probed local duration: ${JSON.stringify(importState)}`);
  }
  const mediaUrlState = await page.evaluate(async () => {
    const state = await window.vokk.getState();
    const projectId = state.projects[0]?.id;
    if (!projectId) return null;
    const first = await window.vokk.getProjectBundle(projectId);
    const second = await window.vokk.getProjectBundle(projectId);
    return {
      firstVideoUrl: first?.videoUrl ?? null,
      secondVideoUrl: second?.videoUrl ?? null,
      stable: Boolean(first?.videoUrl && first.videoUrl === second?.videoUrl)
    };
  });
  if (!mediaUrlState?.stable) {
    throw new Error(`Expected repeated project bundle reads to keep the preview media URL stable: ${JSON.stringify(mediaUrlState)}`);
  }
  const invalidImportState = await page.evaluate(async (sourcePath) => {
    const project = await window.vokk.createProject({
      sourcePath,
      title: "Invalid media smoke",
      autoEditPreset: "clean_explainer",
      exportPreset: "shorts_1080p"
    });
    const state = await window.vokk.getState();
    await window.vokk.deleteProject(project.id);
    return {
      status: project.status,
      originalPath: project.original_path,
      duration: project.duration_seconds,
      error: project.error_message,
      projectCountAfterDelete: state.projects.length - 1
    };
  }, invalidSamplePath);
  if (
    invalidImportState.status !== "error" ||
    invalidImportState.originalPath !== null ||
    invalidImportState.duration !== null ||
    !invalidImportState.error?.includes("duration")
  ) {
    throw new Error(`Expected invalid sample media to be rejected before copying: ${JSON.stringify(invalidImportState)}`);
  }
  await page.getByRole("button", { name: "Transcript" }).click();
  await page.getByLabel("Transcript text").fill(`WEBVTT

00:00:00.000 --> 00:00:02.400
This transcript was imported locally.

00:00:02.400 --> 00:00:05.000
It replaces the starter draft captions.`);
  await page.getByRole("button", { name: "Import locally" }).click();
  await page.getByText("Transcript imported locally.").waitFor({ timeout: 15000 });
  const transcriptState = await page.evaluate(async () => {
    const state = await window.vokk.getState();
    const bundle = await window.vokk.getProjectBundle(state.projects[0].id);
    return bundle?.captions.map((caption) => ({ text: caption.text, source: caption.source, start: caption.start_time, end: caption.end_time }));
  });
  if (
    !transcriptState ||
    transcriptState.length !== 2 ||
    transcriptState[0].text !== "This transcript was imported locally." ||
    transcriptState[0].source !== "transcript" ||
    transcriptState[0].end !== 2.4
  ) {
    throw new Error(`Expected transcript import to replace draft captions locally: ${JSON.stringify(transcriptState)}`);
  }
  await assertVisibleBox(page.locator(".preview-pane"), "preview pane");
  await assertVisibleBox(page.locator(".inspector"), "inspector");
  await assertScreenshotNonBlank(page, "editor");
  const editedCaption = "This is a locally edited desktop caption.";
  await page.getByLabel("Caption at 0:00").fill(editedCaption);
  await page.getByLabel("Caption at 0:00").blur();
  const editedState = await page.evaluate(async () => {
    const state = await window.vokk.getState();
    const bundle = await window.vokk.getProjectBundle(state.projects[0].id);
    return bundle?.captions[0]?.text;
  });
  if (editedState !== editedCaption) {
    throw new Error(`Expected caption edit to persist locally, got: ${editedState}`);
  }
  await page.getByRole("button", { name: "Add after" }).first().click();
  await page.waitForFunction(async () => {
    const state = await window.vokk.getState();
    const bundle = await window.vokk.getProjectBundle(state.projects[0].id);
    return bundle?.captions.length === 3 && bundle.captions[1]?.text === "New caption";
  });
  await page.evaluate(async () => {
    const state = await window.vokk.getState();
    const bundle = await window.vokk.getProjectBundle(state.projects[0].id);
    const insertedCaptionId = bundle?.captions[1]?.id;
    if (!insertedCaptionId) throw new Error("Inserted caption missing.");
    await window.vokk.updateCaption(state.projects[0].id, insertedCaptionId, { text: "Inserted local caption chunk." });
  });
  const insertedCaptionState = await page.evaluate(async () => {
    const state = await window.vokk.getState();
    const bundle = await window.vokk.getProjectBundle(state.projects[0].id);
    return bundle?.captions.map((caption) => ({
      text: caption.text,
      index: caption.chunk_index,
      start: caption.start_time,
      end: caption.end_time,
      source: caption.source
    }));
  });
  if (
    !insertedCaptionState ||
    insertedCaptionState.length !== 3 ||
    insertedCaptionState[1].text !== "Inserted local caption chunk." ||
    insertedCaptionState[1].index !== 1 ||
    insertedCaptionState[1].source !== "user"
  ) {
    throw new Error(`Expected manual caption insertion to persist and reindex locally: ${JSON.stringify(insertedCaptionState)}`);
  }
  await page.getByRole("button", { name: "Merge next" }).first().click();
  const mergedCaptionState = await page.evaluate(async () => {
    const state = await window.vokk.getState();
    const bundle = await window.vokk.getProjectBundle(state.projects[0].id);
    return bundle?.captions.map((caption) => ({
      text: caption.text,
      index: caption.chunk_index,
      start: caption.start_time,
      end: caption.end_time
    }));
  });
  if (
    !mergedCaptionState ||
    mergedCaptionState.length !== 2 ||
    !mergedCaptionState[0].text.includes(editedCaption) ||
    !mergedCaptionState[0].text.includes("Inserted local caption chunk.") ||
    mergedCaptionState[1].index !== 1
  ) {
    throw new Error(`Expected caption merge to persist and reindex locally: ${JSON.stringify(mergedCaptionState)}`);
  }
  const expectedMergedCaption = mergedCaptionState[0].text;
  await page.locator(".control-row", { hasText: "Volume" }).locator("input").fill("24");
  await page.locator(".control-row", { hasText: "Volume" }).locator("input").blur();
  await page.locator(".control-row", { hasText: "Size" }).locator("input").fill("70");
  await page.locator(".control-row", { hasText: "Size" }).locator("input").blur();
  await page.locator(".control-row", { hasText: "Position" }).locator("input").fill("62");
  await page.locator(".control-row", { hasText: "Position" }).locator("input").blur();
  const styleState = await page.evaluate(async () => {
    const state = await window.vokk.getState();
    const bundle = await window.vokk.getProjectBundle(state.projects[0].id);
    return bundle?.project;
  });
  if (
    !styleState ||
    styleState.bg_music_volume !== 0.24 ||
    styleState.caption_font_size !== 70 ||
    styleState.caption_position_pct !== 62
  ) {
    throw new Error(`Expected style controls to persist locally: ${JSON.stringify(styleState)}`);
  }
  await page.getByLabel("Cut start").fill("0.4");
  await page.getByLabel("Cut end").fill("1.2");
  await page.getByLabel("Cut note").fill("Dead air");
  await page.getByRole("button", { name: "Add cut" }).click();
  await page.getByText("Dead air").waitFor({ timeout: 15000 });
  const cutState = await page.evaluate(async () => {
    const state = await window.vokk.getState();
    const projectId = state.projects[0].id;
    const bundle = await window.vokk.getProjectBundle(projectId);
    const cut = bundle?.cuts[0];
    if (!cut) return null;
    await window.vokk.updateCut(projectId, cut.id, { isApplied: false });
    const disabled = await window.vokk.getProjectBundle(projectId);
    await window.vokk.updateCut(projectId, cut.id, { isApplied: true });
    const enabled = await window.vokk.getProjectBundle(projectId);
    return {
      start: cut.start_time,
      end: cut.end_time,
      note: cut.transcript_excerpt,
      disabledApplied: disabled?.cuts[0]?.is_applied,
      enabledApplied: enabled?.cuts[0]?.is_applied,
      statusAfterCut: enabled?.project.status,
      exportPathAfterCut: enabled?.project.export_path
    };
  });
  if (
    !cutState ||
    cutState.start !== 0.4 ||
    cutState.end !== 1.2 ||
    cutState.note !== "Dead air" ||
    cutState.disabledApplied !== false ||
    cutState.enabledApplied !== true ||
    cutState.statusAfterCut !== "ready" ||
    cutState.exportPathAfterCut !== null
  ) {
    throw new Error(`Expected manual cuts to save, update, and mark the draft locally: ${JSON.stringify(cutState)}`);
  }
  const previewJumpTime = await page.locator(".video-preview").evaluate(async (node) => {
    const video = node;
    let syntheticCurrentTime = 0.5;
    Object.defineProperty(video, "currentTime", {
      configurable: true,
      get: () => syntheticCurrentTime,
      set: (value) => {
        syntheticCurrentTime = Number(value);
      }
    });
    video.dispatchEvent(new Event("timeupdate"));
    await new Promise((resolve) => setTimeout(resolve, 50));
    return video.currentTime;
  });
  if (previewJumpTime < 1.19 || previewJumpTime > 1.35) {
    throw new Error(`Expected cut-aware preview to skip 0.4-1.2s, got currentTime=${previewJumpTime}`);
  }
  const musicState = await page.evaluate(async () => {
    const state = await window.vokk.getState();
    const bundle = await window.vokk.getProjectBundle(state.projects[0].id);
    if (!bundle || bundle.musicTracks.length === 0) return null;
    const track = bundle.musicTracks[0];
    await window.vokk.updateProject(bundle.project.id, { bgMusicPath: track.local_path });
    const next = await window.vokk.getProjectBundle(bundle.project.id);
    return {
      trackCount: bundle.musicTracks.length,
      selectedPath: next?.project.bg_music_path,
      selectedUrl: next?.bgMusicUrl,
      trackPath: track.local_path
    };
  });
  if (!musicState || musicState.trackCount < 1 || musicState.selectedPath !== musicState.trackPath || !musicState.selectedUrl) {
    throw new Error(`Expected bundled music to seed and persist locally: ${JSON.stringify(musicState)}`);
  }
  const rejectedMusicState = await page.evaluate(async () => {
    const state = await window.vokk.getState();
    const projectId = state.projects[0].id;
    const before = await window.vokk.getProjectBundle(projectId);
    const rejected = await window.vokk
      .updateProject(projectId, { bgMusicPath: "/tmp/not-a-vokk-music-track.mp3" })
      .then(() => ({ ok: true, message: "" }))
      .catch((error) => ({ ok: false, message: error instanceof Error ? error.message : String(error) }));
    const after = await window.vokk.getProjectBundle(projectId);
    return {
      rejected,
      beforePath: before?.project.bg_music_path,
      afterPath: after?.project.bg_music_path
    };
  });
  if (
    rejectedMusicState.rejected.ok ||
    !rejectedMusicState.rejected.message.includes("VOKK library") ||
    rejectedMusicState.beforePath !== rejectedMusicState.afterPath
  ) {
    throw new Error(`Expected arbitrary music path to be rejected without changing project: ${JSON.stringify(rejectedMusicState)}`);
  }
  const rejectedPayloadState = await page.evaluate(async () => {
    const state = await window.vokk.getState();
    const projectId = state.projects[0].id;
    const bundle = await window.vokk.getProjectBundle(projectId);
    const captionId = bundle?.captions[0]?.id ?? "";
    const cases = await Promise.all([
      window.vokk
        .updateProject(projectId, { bgMusicVolume: Number.POSITIVE_INFINITY })
        .then(() => ({ name: "infinite-volume", ok: true, message: "" }))
        .catch((error) => ({ name: "infinite-volume", ok: false, message: error instanceof Error ? error.message : String(error) })),
      window.vokk
        .updateCaption(projectId, captionId, { text: "x".repeat(241) })
        .then(() => ({ name: "long-caption", ok: true, message: "" }))
        .catch((error) => ({ name: "long-caption", ok: false, message: error instanceof Error ? error.message : String(error) })),
      window.vokk
        .importTranscript(projectId, { text: "x".repeat(40001) })
        .then(() => ({ name: "long-transcript", ok: true, message: "" }))
        .catch((error) => ({ name: "long-transcript", ok: false, message: error instanceof Error ? error.message : String(error) })),
      window.vokk
        .createCaption(projectId, { text: "x".repeat(241) })
        .then(() => ({ name: "long-new-caption", ok: true, message: "" }))
        .catch((error) => ({ name: "long-new-caption", ok: false, message: error instanceof Error ? error.message : String(error) })),
      window.vokk
        .createCaption(projectId, { text: "bad timing", startTime: Number.NaN, endTime: 2 })
        .then(() => ({ name: "nan-caption-time", ok: true, message: "" }))
        .catch((error) => ({ name: "nan-caption-time", ok: false, message: error instanceof Error ? error.message : String(error) })),
      window.vokk
        .getProjectBundle("../outside")
        .then(() => ({ name: "bad-project-id", ok: true, message: "" }))
        .catch((error) => ({ name: "bad-project-id", ok: false, message: error instanceof Error ? error.message : String(error) }))
    ]);
    return cases;
  });
  const acceptedPayloads = rejectedPayloadState.filter((item) => item.ok);
  if (acceptedPayloads.length > 0) {
    throw new Error(`Expected malformed IPC payloads to be rejected: ${JSON.stringify(rejectedPayloadState)}`);
  }
  await page.getByRole("button", { name: "Plan with Codex" }).click();
  await page.getByText("Codex edit plan saved locally.").waitFor({ timeout: 15000 });
  const plannedState = await page.evaluate(async () => {
    const state = await window.vokk.getState();
    const bundle = await window.vokk.getProjectBundle(state.projects[0].id);
    return bundle?.editPlan;
  });
  if (!plannedState || plannedState.status !== "ready" || plannedState.actions.length !== 3) {
    throw new Error(`Expected Codex edit plan to persist locally: ${JSON.stringify(plannedState)}`);
  }

  await page.getByRole("button", { name: "Export", exact: true }).click();
  await page.getByRole("button", { name: "Cancel export", exact: true }).click();
  await page.getByText("Export cancelled.").waitFor({ timeout: 30000 });
  await waitForExportIdle(page, "Export");
  const cancelledExportState = await page.evaluate(async () => {
    const state = await window.vokk.getState();
    const projectId = state.projects[0].id;
    const bundle = await window.vokk.getProjectBundle(projectId);
    return {
      status: state.projects[0].status,
      progressLabel: state.projects[0].export_progress_label,
      bundleStatus: bundle?.project.status ?? null
    };
  });
  if (
    cancelledExportState.status !== "ready" ||
    cancelledExportState.bundleStatus !== "ready" ||
    cancelledExportState.progressLabel !== "Export cancelled"
  ) {
    throw new Error(`Expected export cancellation to reset project state: ${JSON.stringify(cancelledExportState)}`);
  }
  assertEmptyDirectory(path.join(vokkHome, "tmp", "exports"), "Expected cancelled first export to remove temporary export files.");
  assertNoMp4Files(path.join(vokkHome, "exports"), "Expected cancelled first export not to publish a user-facing MP4.");

  const duplicateExportPromise = page.evaluate(async () => {
    const state = await window.vokk.getState();
    const projectId = state.projects[0].id;
    await new Promise((resolve) => setTimeout(resolve, 250));
    return window.vokk
      .exportProject(projectId)
      .then(() => ({ ok: true, message: "" }))
      .catch((error) => ({ ok: false, message: error instanceof Error ? error.message : String(error) }));
  });
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await page.getByRole("button", { name: /Exporting \d+%/ }).waitFor({ timeout: 15000 });
  await page.getByText(/Exported to /).waitFor({ timeout: 120000 });
  const duplicateExport = {
    exportPath: (await page.locator(".notice span").innerText()).replace(/^Exported to /, "").trim(),
    secondResult: await duplicateExportPromise
  };
  if (duplicateExport.secondResult.ok || !duplicateExport.secondResult.message.includes("already exporting")) {
    throw new Error(`Expected duplicate export to be rejected: ${JSON.stringify(duplicateExport.secondResult)}`);
  }
  await page.getByTitle("Show exported file").waitFor({ timeout: 15000 });
  const rejectedReveal = await page.evaluate(async () => {
    return window.vokk
      .revealPath("/tmp/not-inside-vokk.txt")
      .then(() => ({ ok: true, message: "" }))
      .catch((error) => ({ ok: false, message: error instanceof Error ? error.message : String(error) }));
  });
  if (rejectedReveal.ok || !rejectedReveal.message.includes("outside the VOKK home")) {
    throw new Error(`Expected revealPath to reject files outside .vokk: ${JSON.stringify(rejectedReveal)}`);
  }
  const exportSizeBeforeCancelledReexport = fs.statSync(duplicateExport.exportPath).size;
  await page.getByRole("button", { name: "Export again", exact: true }).click();
  await page.getByRole("button", { name: "Cancel export", exact: true }).click();
  await page.getByText("Export cancelled.").waitFor({ timeout: 30000 });
  await waitForExportIdle(page, "Export");
  assertEmptyDirectory(path.join(vokkHome, "tmp", "exports"), "Expected cancelled re-export to remove temporary export files.");
  if (!fs.existsSync(duplicateExport.exportPath)) {
    throw new Error(`Expected cancelled re-export to preserve previous export: ${duplicateExport.exportPath}`);
  }
  if (fs.statSync(duplicateExport.exportPath).size !== exportSizeBeforeCancelledReexport) {
    throw new Error(`Expected cancelled re-export not to overwrite previous export: ${duplicateExport.exportPath}`);
  }
  await page.getByTitle("Refresh projects").click();
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByText("Codex CLI").waitFor({ timeout: 15000 });
  await page.getByText("Storage used").waitFor({ timeout: 15000 });
  await page.getByText("Export library").waitFor({ timeout: 15000 });
  await page.locator(".export-row").getByText(path.basename(duplicateExport.exportPath), { exact: true }).waitFor({ timeout: 15000 });
  await page.getByText("Open log").waitFor({ timeout: 15000 });
  await page.getByRole("button", { name: "Create backup" }).click();
  await page.getByText(/Backup saved to /).waitFor({ timeout: 15000 });
  const backupNotice = await page.locator(".notice span").innerText();
  const backupPath = backupNotice.replace(/^Backup saved to /, "").trim();
  if (!backupPath.startsWith(path.join(vokkHome, "backups")) || !fs.existsSync(backupPath)) {
    throw new Error(`Expected backup inside .vokk/backups: ${backupPath}`);
  }
  if (fs.statSync(backupPath).size <= 0) {
    throw new Error(`Expected backup to be non-empty: ${backupPath}`);
  }
  assertNoPartFiles(path.join(vokkHome, "backups"), "Expected backup creation to clean temporary backup files.");
  const backupDb = new DatabaseSync(backupPath, { readOnly: true });
  const backupCaption = backupDb.prepare("SELECT text FROM captions ORDER BY start_time ASC LIMIT 1").get();
  backupDb.close();
  if (backupCaption?.text !== expectedMergedCaption) {
    throw new Error(`Expected backup SQLite file to contain latest caption text: ${JSON.stringify(backupCaption)}`);
  }
  const restoreState = await page.evaluate(async () => {
    const state = await window.vokk.getState();
    const projectId = state.projects[0].id;
    const bundle = await window.vokk.getProjectBundle(projectId);
    const captionId = bundle?.captions[0]?.id ?? "";
    await window.vokk.updateCaption(projectId, captionId, { text: "Temporary caption that should disappear after restore." });
    const changed = await window.vokk.getProjectBundle(projectId);
    const restore = await window.vokk.restoreLatestBackup();
    const restored = await window.vokk.getProjectBundle(projectId);
    const nextState = await window.vokk.getState();
    return {
      changedCaption: changed?.captions[0]?.text,
      restoredCaption: restored?.captions[0]?.text,
      restore,
      backupCount: nextState.storage.backupCount,
      latestBackupPath: nextState.storage.latestBackupPath
    };
  });
  if (
    restoreState.changedCaption === expectedMergedCaption ||
    restoreState.restoredCaption !== expectedMergedCaption ||
    restoreState.restore.backupPath !== backupPath ||
    !fs.existsSync(restoreState.restore.safetyBackupPath) ||
    restoreState.backupCount < 1 ||
    restoreState.latestBackupPath !== backupPath
  ) {
    throw new Error(`Expected restore to replace the active SQLite DB from latest backup: ${JSON.stringify(restoreState)}`);
  }
  assertNoPartFiles(path.join(vokkHome, "backups"), "Expected restore safety backup to clean temporary backup files.");

  const cacheFile = path.join(vokkHome, "cache", "smoke.tmp");
  fs.writeFileSync(cacheFile, "temporary render cache");
  await page.getByRole("button", { name: "Clean cache" }).click();
  await page.getByText(/Cleaned /).waitFor({ timeout: 15000 });
  if (fs.existsSync(cacheFile)) {
    throw new Error(`Expected cache cleanup to remove ${cacheFile}`);
  }

  const state = await page.evaluate(() => window.vokk.getState());
  if (!state.storage || state.storage.projectCount !== 1 || state.storage.totalBytes <= 0) {
    throw new Error(`Unexpected storage stats: ${JSON.stringify(state.storage)}`);
  }
  if (!fs.existsSync(path.join(vokkHome, "electron-profile"))) {
    throw new Error("Expected Electron profile to live inside .vokk/electron-profile");
  }
  if (state.settings.logPath !== path.join(vokkHome, "logs", "app.log")) {
    throw new Error(`Expected log path inside .vokk/logs: ${state.settings.logPath}`);
  }
  if (state.settings.exportsPath !== path.join(vokkHome, "exports")) {
    throw new Error(`Expected exports path inside .vokk/exports: ${state.settings.exportsPath}`);
  }
  if (
    state.storage.exportCount !== 1 ||
    state.exports.length !== 1 ||
    state.exports[0].path !== duplicateExport.exportPath ||
    state.exports[0].projectId !== state.projects[0].id ||
    state.exports[0].sizeBytes <= 0
  ) {
    throw new Error(`Expected in-app export library to track the rendered MP4: ${JSON.stringify(state.exports)}`);
  }
  const migrationPath = path.join(vokkHome, "db", "migrations", "001_initial_schema.sql");
  if (!fs.existsSync(migrationPath) || !fs.readFileSync(migrationPath, "utf8").includes("CREATE TABLE IF NOT EXISTS projects")) {
    throw new Error(`Expected applied migration SQL to be written inside .vokk/db/migrations: ${migrationPath}`);
  }
  const cutsMigrationPath = path.join(vokkHome, "db", "migrations", "002_cuts.sql");
  if (!fs.existsSync(cutsMigrationPath) || !fs.readFileSync(cutsMigrationPath, "utf8").includes("CREATE TABLE IF NOT EXISTS cuts")) {
    throw new Error(`Expected cuts migration SQL to be written inside .vokk/db/migrations: ${cutsMigrationPath}`);
  }
  const db = new DatabaseSync(path.join(vokkHome, "db", "vokk.sqlite"), { readOnly: true });
  const versionRow = db.prepare("PRAGMA user_version").get();
  db.close();
  if (!versionRow || versionRow.user_version < 2) {
    throw new Error(`Expected SQLite user_version to be migrated, got: ${JSON.stringify(versionRow)}`);
  }
  const logText = fs.readFileSync(state.settings.logPath, "utf8");
  for (const event of ["app.ready", "project.created", "transcript.imported", "caption.updated", "caption.created", "caption.merged", "cut.created", "cut.updated", "codex.plan.completed", "export.duplicate_rejected", "export.completed", "storage.backup", "storage.restore", "storage.cleanup"]) {
    if (!logText.includes(`"event":"${event}"`)) {
      throw new Error(`Expected app log to include ${event}: ${logText}`);
    }
  }

  const exportPath = await page.locator(".notice span").innerText();
  const cleanPath = exportPath.includes("Exported to ") ? exportPath.replace(/^Exported to /, "").trim() : duplicateExport.exportPath;
  if (!fs.existsSync(cleanPath)) {
    throw new Error(`Expected exported file to exist: ${cleanPath}`);
  }
  if (!cleanPath.startsWith(path.join(vokkHome, "exports"))) {
    throw new Error(`Expected user-facing export to live inside .vokk/exports: ${cleanPath}`);
  }

  const stat = fs.statSync(cleanPath);
  if (stat.size <= 0) {
    throw new Error(`Expected exported file to be non-empty: ${cleanPath}`);
  }
  const exportedDuration = await probeDuration(cleanPath);
  const expectedExportDuration = importState.duration - (cutState.end - cutState.start);
  if (Math.abs(exportedDuration - expectedExportDuration) > 1.25) {
    const exportDebug = await page.evaluate(async () => {
      const state = await window.vokk.getState();
      return state.projects[0]?.error_message ?? null;
    });
    throw new Error(`Expected applied cut to shorten the local Remotion export to about ${expectedExportDuration}s, got ${exportedDuration}s. Export debug: ${exportDebug}`);
  }

  const projectDirs = fs.readdirSync(path.join(vokkHome, "projects"));
  if (projectDirs.length !== 1) {
    throw new Error(`Expected one project directory, found ${projectDirs.length}`);
  }
  const projectIdBeforeRestart = state.projects[0].id;

  await app.close();
  const windowStatePath = path.join(vokkHome, "config", "window-state.json");
  if (!fs.existsSync(windowStatePath)) {
    throw new Error(`Expected window state JSON to be stored under .vokk/config: ${windowStatePath}`);
  }
  const windowState = JSON.parse(fs.readFileSync(windowStatePath, "utf8"));
  if (windowState.width < 1040 || windowState.height < 680) {
    throw new Error(`Expected sane persisted window state: ${JSON.stringify(windowState)}`);
  }
  app = await launchApp({
    executablePath: packagedExecutable,
    env: launchEnv
  });
  page = await app.firstWindow();
  await page.waitForLoadState("domcontentloaded");
  await page.getByRole("button", { name: "Projects", exact: true }).waitFor({ timeout: 15000 });
  const restartedState = await page.evaluate(async () => {
    const state = await window.vokk.getState();
    const project = state.projects[0] ?? null;
    const bundle = project ? await window.vokk.getProjectBundle(project.id) : null;
    return {
      projectCount: state.projects.length,
      storageProjectCount: state.storage.projectCount,
      projectId: project?.id ?? null,
      title: project?.title ?? null,
      exportPath: project?.export_path ?? null,
      musicPath: project?.bg_music_path ?? null,
      captionText: bundle?.captions[0]?.text ?? null,
      captionSource: bundle?.captions[0]?.source ?? null,
      captionSize: project?.caption_font_size ?? null,
      captionPosition: project?.caption_position_pct ?? null,
      editPlanStatus: bundle?.editPlan?.status ?? null,
      musicTrackCount: bundle?.musicTracks.length ?? 0,
      cutCount: bundle?.cuts.length ?? 0,
      appliedCutCount: bundle?.cuts.filter((cut) => cut.is_applied).length ?? 0
    };
  });
  if (
    restartedState.projectCount !== 1 ||
    restartedState.storageProjectCount !== 1 ||
    restartedState.projectId !== projectIdBeforeRestart ||
    restartedState.captionText !== expectedMergedCaption ||
    restartedState.captionSource !== "user" ||
    restartedState.captionSize !== 70 ||
    restartedState.captionPosition !== 62 ||
    restartedState.editPlanStatus !== "ready" ||
    restartedState.cutCount !== 1 ||
    restartedState.appliedCutCount !== 1 ||
    !restartedState.musicPath ||
    restartedState.musicTrackCount < 1 ||
    !restartedState.exportPath ||
    !fs.existsSync(restartedState.exportPath)
  ) {
    throw new Error(`Expected project state to persist across app restart: ${JSON.stringify(restartedState)}`);
  }

  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Projects", exact: true }).click();
  await page.locator(".project-pill").first().click();
  await page.getByTitle("Delete project").click();
  await page.getByText("No local projects yet").waitFor({ timeout: 15000 });
  const afterDelete = await page.evaluate(() => window.vokk.getState());
  if (
    afterDelete.storage.projectCount !== 0 ||
    afterDelete.storage.exportCount !== 0 ||
    afterDelete.exports.length !== 0 ||
    fs.existsSync(path.join(vokkHome, "projects", state.projects[0].id)) ||
    fs.existsSync(cleanPath)
  ) {
    throw new Error(`Expected project delete to remove DB row and local folder: ${JSON.stringify(afterDelete.storage)}`);
  }

  console.log(
    JSON.stringify(
      {
        ok: true,
        mode: packagedExecutable ? "packaged" : "built-entry",
        vokkHome,
        screenshotDir,
        exportPath: cleanPath,
        bytes: stat.size,
        restartedProjectId: restartedState.projectId,
        projectsBeforeDelete: projectDirs.length,
        projectsAfterDelete: afterDelete.storage.projectCount
      },
      null,
      2
    )
  );
} finally {
  if (app) await app.close();
  fs.rmSync(vokkHome, { recursive: true, force: true });
  fs.rmSync(invalidSampleDir, { recursive: true, force: true });
}

async function launchApp({ executablePath, env }) {
  if (!executablePath) {
    const electronApp = await electron.launch({
      executablePath: electronPath,
      args: [appEntry],
      env
    });
    return {
      firstWindow: () => electronApp.firstWindow(),
      close: () => electronApp.close()
    };
  }

  const remoteDebuggingPort = 49000 + Math.floor(Math.random() * 1000);
  const child = spawn(executablePath, [], {
    cwd: projectRoot,
    env: { ...env, VOKK_REMOTE_DEBUGGING_PORT: String(remoteDebuggingPort) },
    stdio: ["ignore", "pipe", "pipe"]
  });
  const stderrChunks = [];
  child.stderr.on("data", (chunk) => {
    stderrChunks.push(Buffer.from(chunk));
  });
  const browser = await connectToPackagedRenderer(remoteDebuggingPort, child, stderrChunks);

  return {
    firstWindow: async () => {
      const context = browser.contexts()[0] ?? (await browser.newContext());
      const existing = context.pages().find((item) => item.url() !== "about:blank");
      if (existing) return existing;
      return context.waitForEvent("page", { timeout: 30000 });
    },
    close: async () => {
      await browser.close().catch(() => undefined);
      if (!child.killed) child.kill("SIGTERM");
      await waitForExit(child, 5000).catch(() => {
        if (!child.killed) child.kill("SIGKILL");
      });
    }
  };
}

async function connectToPackagedRenderer(port, child, stderrChunks) {
  const deadline = Date.now() + 45000;
  const endpoint = `http://127.0.0.1:${port}`;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Packaged VOKK exited before CDP was ready: ${Buffer.concat(stderrChunks).toString("utf8")}`);
    }
    try {
      await fetch(`${endpoint}/json/version`);
      return await chromium.connectOverCDP(endpoint);
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
  }
  throw new Error(`Timed out waiting for packaged VOKK CDP endpoint: ${Buffer.concat(stderrChunks).toString("utf8")}`);
}

async function waitForExit(child, timeoutMs) {
  if (child.exitCode !== null) return;
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("Timed out waiting for packaged VOKK to exit.")), timeoutMs);
    child.once("exit", () => {
      clearTimeout(timeout);
      resolve(undefined);
    });
  });
}

function resolvePackagedExecutable(value) {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  return path.isAbsolute(trimmed) ? trimmed : path.resolve(projectRoot, trimmed);
}

async function probeDuration(filePath) {
  const ffmpeg = (await import("ffmpeg-static")).default;
  const result = await execFileAsync(ffmpeg, ["-i", filePath]).catch((error) => ({
    stderr: String(error?.stderr ?? "")
  }));
  const match = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(result.stderr);
  if (!match) throw new Error(`Could not read exported MP4 duration for ${filePath}`);
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
}

async function waitForExportIdle(page, exportButtonName) {
  await page.getByRole("button", { name: "Cancel export", exact: true }).waitFor({ state: "hidden", timeout: 30000 });
  const exportButton = page.getByRole("button", { name: exportButtonName, exact: true });
  await exportButton.waitFor({ timeout: 15000 });
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (await exportButton.isEnabled().catch(() => false)) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out waiting for ${exportButtonName} to become enabled after cancellation.`);
}

async function assertScreenshotNonBlank(page, name) {
  const screenshotPath = path.join(screenshotDir, `${name}.png`);
  const bytes = await page.screenshot({ path: screenshotPath, fullPage: false });
  const histogram = new Map();
  for (let index = 0; index < bytes.length; index += 257) {
    const key = bytes[index];
    histogram.set(key, (histogram.get(key) ?? 0) + 1);
  }
  if (histogram.size < 16 || fs.statSync(screenshotPath).size < 10000) {
    throw new Error(`Expected ${name} screenshot to contain a rendered desktop UI: ${screenshotPath}`);
  }
}

async function assertVisibleBox(locator, name) {
  const box = await locator.boundingBox();
  if (!box || box.width < 120 || box.height < 80) {
    throw new Error(`Expected ${name} to be visible and correctly sized: ${JSON.stringify(box)}`);
  }
}

function assertEmptyDirectory(dir, message) {
  if (!fs.existsSync(dir)) return;
  const entries = fs.readdirSync(dir).filter((entry) => entry !== ".DS_Store");
  if (entries.length > 0) {
    throw new Error(`${message} Found: ${entries.join(", ")}`);
  }
}

function assertNoMp4Files(dir, message) {
  if (!fs.existsSync(dir)) return;
  const files = fs.readdirSync(dir).filter((entry) => entry.toLowerCase().endsWith(".mp4"));
  if (files.length > 0) {
    throw new Error(`${message} Found: ${files.join(", ")}`);
  }
}

function assertNoPartFiles(dir, message) {
  if (!fs.existsSync(dir)) return;
  const files = fs.readdirSync(dir).filter((entry) => entry.includes(".part"));
  if (files.length > 0) {
    throw new Error(`${message} Found: ${files.join(", ")}`);
  }
}
