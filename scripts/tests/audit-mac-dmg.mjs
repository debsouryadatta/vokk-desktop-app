import fs from "node:fs";
import path from "node:path";

const projectRoot = path.resolve(import.meta.dirname, "../..");
const releaseRoot = path.join(projectRoot, "release");
const maxDmgBytes = 500 * 1024 * 1024;
const minDmgBytes = 100 * 1024 * 1024;

const dmgs = fs.existsSync(releaseRoot)
  ? fs.readdirSync(releaseRoot)
      .filter((file) => /^VOKK-\d+\.\d+\.\d+-mac-arm64\.dmg$/.test(file))
      .map((file) => path.join(releaseRoot, file))
  : [];

if (dmgs.length !== 1) {
  console.error(`Expected exactly one VOKK mac arm64 DMG in ${releaseRoot}, found ${dmgs.length}.`);
  process.exit(1);
}

const dmgPath = dmgs[0];
const size = fs.statSync(dmgPath).size;
if (size < minDmgBytes || size > maxDmgBytes) {
  console.error(`DMG size is outside the expected range: ${formatBytes(size)} (${dmgPath})`);
  process.exit(1);
}

console.log(
  JSON.stringify(
    {
      ok: true,
      dmgPath,
      bytes: size,
      size: formatBytes(size)
    },
    null,
    2
  )
);

function formatBytes(value) {
  if (value < 1024) return `${value}B`;
  const units = ["KB", "MB", "GB"];
  let size = value / 1024;
  let unitIndex = 0;
  while (size >= 1024 && unitIndex < units.length - 1) {
    size /= 1024;
    unitIndex += 1;
  }
  return `${size.toFixed(size >= 10 ? 1 : 2)}${units[unitIndex]}`;
}
