import fs from "node:fs";
import path from "node:path";

type LogDetails = Record<string, unknown>;
const defaultMaxLogBytes = 5 * 1024 * 1024;

export class LocalLogger {
  readonly logPath: string;
  private readonly maxBytes: number;

  constructor(vokkHome: string, maxBytes = defaultMaxLogBytes) {
    const logsDir = path.join(vokkHome, "logs");
    fs.mkdirSync(logsDir, { recursive: true });
    this.logPath = path.join(logsDir, "app.log");
    this.maxBytes = maxBytes;
  }

  info(event: string, details: LogDetails = {}) {
    this.write("info", event, details);
  }

  error(event: string, error: unknown, details: LogDetails = {}) {
    this.write("error", event, {
      ...details,
      error: error instanceof Error ? error.message : String(error)
    });
  }

  private write(level: "info" | "error", event: string, details: LogDetails) {
    this.rotateIfNeeded();
    const line = JSON.stringify({
      ts: new Date().toISOString(),
      level,
      event,
      ...details
    });
    fs.appendFileSync(this.logPath, `${line}\n`, "utf8");
  }

  private rotateIfNeeded() {
    if (!fs.existsSync(this.logPath)) return;
    const stat = fs.statSync(this.logPath);
    if (stat.size < this.maxBytes) return;

    const rotatedPath = path.join(path.dirname(this.logPath), "app.1.log");
    fs.rmSync(rotatedPath, { force: true });
    fs.renameSync(this.logPath, rotatedPath);
  }
}
