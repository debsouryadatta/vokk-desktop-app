import { _electron as electron } from "playwright";
import electronPath from "electron";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const repoRoot = path.resolve(import.meta.dirname, "../../..");
const appEntry = path.join(repoRoot, "apps", "desktop", "out", "main", "index.cjs");
const vokkHome = fs.mkdtempSync(path.join(os.tmpdir(), "vokk-codex-cleanup-"));
const fakeBin = path.join(vokkHome, "fake-bin");
const pidFile = path.join(vokkHome, "codex.pid");
const killedFile = path.join(vokkHome, "codex.killed");
fs.mkdirSync(fakeBin, { recursive: true });

const fakeCodex = path.join(fakeBin, "codex");
fs.writeFileSync(
  fakeCodex,
  `#!/usr/bin/env node
const fs = require("fs");
const args = process.argv.slice(2);
if (args.includes("--version")) {
  console.log("codex-vokk-cleanup");
  process.exit(0);
}
if (process.env.VOKK_FAKE_CODEX_PID_FILE) fs.writeFileSync(process.env.VOKK_FAKE_CODEX_PID_FILE, String(process.pid));
function mark(signal) {
  if (process.env.VOKK_FAKE_CODEX_KILLED_FILE) fs.writeFileSync(process.env.VOKK_FAKE_CODEX_KILLED_FILE, signal);
  process.exit(0);
}
process.on("SIGTERM", () => mark("SIGTERM"));
process.on("SIGINT", () => mark("SIGINT"));
setTimeout(() => {
  const outputFlag = args.indexOf("--output-last-message");
  const outputPath = outputFlag >= 0 ? args[outputFlag + 1] : null;
  const response = JSON.stringify({ summary: "slow plan", actions: ["slow action"] });
  if (outputPath) fs.writeFileSync(outputPath, response);
  console.log(response);
}, 60000);
`,
  { mode: 0o755 }
);

let app;

try {
  app = await electron.launch({
    executablePath: electronPath,
    args: [appEntry],
    env: {
      ...process.env,
      PATH: `${fakeBin}${path.delimiter}${process.env.PATH ?? ""}`,
      VOKK_HOME: vokkHome,
      VOKK_FAKE_CODEX_PID_FILE: pidFile,
      VOKK_FAKE_CODEX_KILLED_FILE: killedFile,
      NODE_ENV: "test"
    }
  });

  const page = await app.firstWindow();
  await page.waitForLoadState("domcontentloaded");
  await page.getByRole("button", { name: "New Cut" }).waitFor({ timeout: 15000 });

  await page.evaluate(async () => {
    const state = await window.vokk.getState();
    const sample = state.sampleVideos[0];
    if (!sample) throw new Error("No sample upload found for Codex cleanup smoke.");
    const project = await window.vokk.createProject({
      sourcePath: sample.path,
      title: "Codex cleanup smoke",
      autoEditPreset: "clean_explainer",
      exportPreset: "shorts_1080p"
    });
    window.vokk.runCodexEditPlan(project.id).catch(() => undefined);
  });

  await waitForFile(pidFile, 15000);
  const childPid = Number(fs.readFileSync(pidFile, "utf8"));
  if (!Number.isInteger(childPid) || childPid <= 0) throw new Error(`Invalid fake Codex pid: ${childPid}`);

  await app.close();
  app = null;
  await waitForFile(killedFile, 5000);
  await waitUntil(() => !isProcessAlive(childPid), 5000);

  const logText = fs.readFileSync(path.join(vokkHome, "logs", "app.log"), "utf8");
  for (const event of ["codex.plan.started", "app.before_quit"]) {
    if (!logText.includes(`"event":"${event}"`)) throw new Error(`Expected app log to include ${event}: ${logText}`);
  }

  console.log(
    JSON.stringify(
      {
        ok: true,
        vokkHome,
        childPid,
        signal: fs.readFileSync(killedFile, "utf8")
      },
      null,
      2
    )
  );
} finally {
  if (app) await app.close();
  if (fs.existsSync(pidFile)) {
    const childPid = Number(fs.readFileSync(pidFile, "utf8"));
    if (isProcessAlive(childPid)) process.kill(childPid, "SIGKILL");
  }
  fs.rmSync(vokkHome, { recursive: true, force: true });
}

async function waitForFile(filePath, timeoutMs) {
  await waitUntil(() => fs.existsSync(filePath), timeoutMs);
}

async function waitUntil(check, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("Timed out waiting for condition.");
}

function isProcessAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
