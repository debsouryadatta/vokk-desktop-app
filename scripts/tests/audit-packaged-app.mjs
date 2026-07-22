import asar from "@electron/asar";
import fs from "node:fs";
import path from "node:path";

const projectRoot = path.resolve(import.meta.dirname, "../..");
// Keep in sync with `packagedApp` in src/shared/config.ts
const appRoot = resolveAppRoot("release/mac-arm64/VOKK.app");
const resourcesRoot = path.join(appRoot, "Contents", "Resources");
const appAsar = path.join(resourcesRoot, "app.asar");
const unpackedRoot = path.join(resourcesRoot, "app.asar.unpacked");

const maxAppBytes = 430 * 1024 * 1024;
const maxAsarBytes = 70 * 1024 * 1024;
const maxUnpackedBytes = 160 * 1024 * 1024;
const maxMusicBytes = 30 * 1024 * 1024;
const forbiddenRuntimePatterns = [
  /node_modules\/(?:@prisma|prisma)(?:\/|$)/,
  /node_modules\/(?:openai|@ai-sdk|assemblyai|bullmq|ioredis|pg|next|next-auth)(?:\/|$)/,
  /node_modules\/@tailwindcss(?:\/|$)/,
  /node_modules\/tailwindcss(?:\/|$)/,
  /apps\/web(?:\/|$)/,
  /apps\/worker(?:\/|$)/,
  /packages\/shared(?:\/|$)/
];

const failures = [];
if (!fs.existsSync(appAsar)) failures.push(`Missing app.asar: ${appAsar}`);

const asarFiles = fs.existsSync(appAsar) ? asar.listPackage(appAsar).map(normalizeAsarEntry) : [];
const unpackedFiles = fs.existsSync(unpackedRoot) ? listFiles(unpackedRoot).map((filePath) => path.relative(unpackedRoot, filePath).replaceAll(path.sep, "/")) : [];
const resourceFiles = listFiles(resourcesRoot).map((filePath) => path.relative(resourcesRoot, filePath).replaceAll(path.sep, "/"));
const appFiles = listFiles(appRoot).map((filePath) => path.relative(appRoot, filePath).replaceAll(path.sep, "/"));

const badAsarSources = asarFiles.filter((file) => /\.(?:ts|tsx|map)$/.test(file));
if (badAsarSources.length) failures.push(`Unexpected source/map files inside app.asar:\n${badAsarSources.slice(0, 20).join("\n")}`);

const badUnpackedSources = unpackedFiles.filter((file) => /\.(?:ts|tsx|map)$/.test(file));
if (badUnpackedSources.length) failures.push(`Unexpected source/map files inside app.asar.unpacked:\n${badUnpackedSources.slice(0, 20).join("\n")}`);

const resourceSources = resourceFiles.filter((file) => /\.(?:ts|tsx|map)$/.test(file));
const unexpectedResourceSources = resourceSources.filter((file) => !file.startsWith("remotion/"));
if (unexpectedResourceSources.length) {
  failures.push(`Unexpected source/map files in Resources outside remotion/:\n${unexpectedResourceSources.slice(0, 20).join("\n")}`);
}

const allRuntimePaths = [...asarFiles, ...unpackedFiles.map((file) => `app.asar.unpacked/${file}`)];
const forbiddenRuntimeFiles = allRuntimePaths.filter((file) => forbiddenRuntimePatterns.some((pattern) => pattern.test(file)));
if (forbiddenRuntimeFiles.length) {
  failures.push(`Forbidden backend/cloud/dev runtime files found:\n${forbiddenRuntimeFiles.slice(0, 30).join("\n")}`);
}

const localePacks = appFiles.filter((file) => /\.lproj\/locale\.pak$/.test(file));
if (localePacks.length !== 1 || !localePacks[0].endsWith("en.lproj/locale.pak")) {
  failures.push(`Expected only en Electron locale, found: ${localePacks.join(", ") || "none"}`);
}

const musicFiles = resourceFiles.filter((file) => file.startsWith("music/") && /\.(?:mp3|wav|aac|m4a)$/i.test(file));
if (musicFiles.length !== 5) failures.push(`Expected five starter music files, found ${musicFiles.length}.`);

const sizes = {
  appBytes: directorySize(appRoot),
  asarBytes: fileSize(appAsar),
  unpackedBytes: directorySize(unpackedRoot),
  musicBytes: directorySize(path.join(resourcesRoot, "music"))
};

if (sizes.appBytes > maxAppBytes) failures.push(`Packaged app is too large: ${formatBytes(sizes.appBytes)} > ${formatBytes(maxAppBytes)}`);
if (sizes.asarBytes > maxAsarBytes) failures.push(`app.asar is too large: ${formatBytes(sizes.asarBytes)} > ${formatBytes(maxAsarBytes)}`);
if (sizes.unpackedBytes > maxUnpackedBytes) failures.push(`app.asar.unpacked is too large: ${formatBytes(sizes.unpackedBytes)} > ${formatBytes(maxUnpackedBytes)}`);
if (sizes.musicBytes > maxMusicBytes) failures.push(`Starter music is too large: ${formatBytes(sizes.musicBytes)} > ${formatBytes(maxMusicBytes)}`);

if (failures.length) {
  console.error(failures.join("\n\n"));
  process.exit(1);
}

console.log(
  JSON.stringify(
    {
      ok: true,
      appRoot,
      sizes: Object.fromEntries(Object.entries(sizes).map(([key, value]) => [key, formatBytes(value)])),
      asarFiles: asarFiles.length,
      unpackedFiles: unpackedFiles.length,
      localePacks,
      musicFiles
    },
    null,
    2
  )
);

function resolveAppRoot(value) {
  const raw = value?.trim() || "release/mac-arm64/VOKK.app";
  return path.isAbsolute(raw) ? raw : path.resolve(projectRoot, raw);
}

function normalizeAsarEntry(entry) {
  return entry.replace(/^\/+/, "");
}

function listFiles(root) {
  if (!fs.existsSync(root)) return [];
  const files = [];
  const stack = [root];
  while (stack.length) {
    const current = stack.pop();
    for (const item of fs.readdirSync(current, { withFileTypes: true })) {
      const filePath = path.join(current, item.name);
      if (item.isDirectory()) stack.push(filePath);
      else if (item.isFile()) files.push(filePath);
    }
  }
  return files;
}

function fileSize(filePath) {
  return fs.existsSync(filePath) ? fs.statSync(filePath).size : 0;
}

function directorySize(root) {
  return listFiles(root).reduce((total, filePath) => total + fs.statSync(filePath).size, 0);
}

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
