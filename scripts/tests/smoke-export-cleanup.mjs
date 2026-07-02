import { _electron as electron } from "playwright";
import electronPath from "electron";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const repoRoot = path.resolve(import.meta.dirname, "../../..");
const appEntry = path.join(repoRoot, "apps", "desktop", "out", "main", "index.cjs");
const vokkHome = fs.mkdtempSync(path.join(os.tmpdir(), "vokk-export-cleanup-"));

let app;

try {
  app = await electron.launch({
    executablePath: electronPath,
    args: [appEntry],
    env: {
      ...process.env,
      VOKK_HOME: vokkHome,
      NODE_ENV: "test"
    }
  });

  const page = await app.firstWindow();
  await page.waitForLoadState("domcontentloaded");
  await page.getByRole("button", { name: "New Cut" }).waitFor({ timeout: 15000 });

  await page.evaluate(async () => {
    const state = await window.vokk.getState();
    const sample = state.sampleVideos[0];
    if (!sample) throw new Error("No sample upload found for export cleanup smoke.");
    const project = await window.vokk.createProject({
      sourcePath: sample.path,
      title: "Export cleanup smoke",
      autoEditPreset: "clean_explainer",
      exportPreset: "shorts_1080p"
    });
    window.vokk.exportProject(project.id).catch(() => undefined);
  });

  await waitUntil(async () => {
    const status = await page.evaluate(async () => {
      const state = await window.vokk.getState();
      return state.projects[0]?.status ?? null;
    });
    return status === "exporting" || status === "exported";
  }, 15000);

  await app.close();
  app = null;
  await new Promise((resolve) => setTimeout(resolve, 1200));

  const survivors = await findPotentialSurvivors();
  if (survivors.length > 0) {
    throw new Error(`Expected no local export processes to survive app shutdown:\n${survivors.join("\n")}`);
  }

  const logText = fs.readFileSync(path.join(vokkHome, "logs", "app.log"), "utf8");
  for (const event of ["export.started", "app.before_quit"]) {
    if (!logText.includes(`"event":"${event}"`)) throw new Error(`Expected app log to include ${event}: ${logText}`);
  }

  console.log(
    JSON.stringify(
      {
        ok: true,
        vokkHome
      },
      null,
      2
    )
  );
} finally {
  if (app) await app.close();
  fs.rmSync(vokkHome, { recursive: true, force: true });
}

async function waitUntil(check, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("Timed out waiting for condition.");
}

async function findPotentialSurvivors() {
  const { stdout } = await execFileAsync("ps", ["-axo", "pid,comm,args"]);
  return stdout
    .split("\n")
    .filter((line) => {
      return (
        line.includes(appEntry) ||
        line.includes(vokkHome) ||
        line.includes("/VOKK.app/") ||
        line.includes("ffmpeg-static/ffmpeg") ||
        line.includes("@remotion/compositor") ||
        /(^|\s)remotion(\s|$)/.test(line)
      );
    })
    .filter((line) => !line.includes("smoke-export-cleanup"))
    .filter((line) => !line.includes("rg "))
    .filter((line) => !line.includes("ps -axo"));
}
