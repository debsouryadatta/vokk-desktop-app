import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";
import { BUILTIN_CAPTION_STYLES, EXPORT_PRESETS } from "../core/constants";
import { buildPlaybackSegments, sourceRangeToOutputSegments } from "../core/cuts";
import type { Broll, CaptionChunk, Cut, Project } from "../core";
import type { CancelSignal, renderMedia, selectComposition } from "@remotion/renderer";
import type { VokkRenderProps } from "../remotion/types";

type RemotionWebpackConfig = {
  resolve?: {
    modules?: string[];
    alias?: Record<string, string>;
  };
  [key: string]: unknown;
};

export async function renderProjectWithRemotion(input: {
  repoRoot: string;
  project: Project;
  captions: CaptionChunk[];
  cuts: Cut[];
  brolls?: Broll[];
  outputPath: string;
  cancelSignal?: CancelSignal;
  onProgress?: (progress: number) => void;
}) {
  if (!input.project.original_path) throw new Error("Original video is missing.");

  const fps = 30;
  const exportPreset = EXPORT_PRESETS.find((preset) => preset.id === input.project.export_preset) ?? EXPORT_PRESETS[0];
  const sourceDurationSeconds = durationFromTimeline(input.project, input.captions, input.cuts);
  const playbackSegments = buildPlaybackSegments(sourceDurationSeconds, input.cuts);
  const durationInFrames = durationFromSegments(playbackSegments, fps);
  const brolls = (input.brolls ?? []).filter((broll) => broll.asset_path && fs.existsSync(broll.asset_path));
  const assetServer = await createAssetServer([
    ["video", input.project.original_path],
    ["music", input.project.bg_music_path],
    ...brolls.map((broll, index): [string, string | null] => [`broll-${index}`, broll.asset_path])
  ]);

  const props: VokkRenderProps = {
    videoSrc: assetServer.urlFor("video")!,
    musicSrc: assetServer.urlFor("music"),
    musicVolume: input.project.bg_music_volume,
    captions: mapCaptionsToOutputTimeline(input.captions, playbackSegments),
    playbackSegments: playbackSegments.map((segment) => ({
      sourceStart: segment.sourceStart,
      sourceEnd: segment.sourceEnd,
      outputStart: segment.outputStart,
      outputEnd: segment.outputEnd
    })),
    brolls: brolls.flatMap((broll, index) => {
      const src = assetServer.urlFor(`broll-${index}`);
      if (!src) return [];
      return sourceRangeToOutputSegments(playbackSegments, broll.start_time, broll.end_time).map((segment) => ({
        src,
        type: broll.asset_type,
        startTime: segment.outputStart,
        endTime: segment.outputEnd,
        clipOffset: Math.max(0, segment.sourceStart - broll.start_time)
      }));
    }),
    width: exportPreset.width,
    height: exportPreset.height,
    durationInFrames,
    fps,
    captionFontSize: input.project.caption_font_size,
    captionPositionPct: input.project.caption_position_pct,
    captionPositionXPct: input.project.caption_position_x_pct,
    captionStyle:
      BUILTIN_CAPTION_STYLES.find((style) => style.id === input.project.caption_style_id) ?? BUILTIN_CAPTION_STYLES[0]
  };

  try {
    configurePackagedEsbuildBinary();
    await configurePackagedModulePaths();
    const { bundle } = await importRemotionBundler();
    const { renderMedia, selectComposition } = await importRemotionRenderer();
    const entryPoint = resolveRemotionEntry(input.repoRoot);
    const bundled = await bundle({
      entryPoint,
      webpackOverride: (config: RemotionWebpackConfig) => {
        const aliases = packagedRemotionAliases();
        if (!aliases) return config;
        return {
          ...config,
          resolve: {
            ...config.resolve,
            modules: [...aliases.nodeModules, ...(config.resolve?.modules ?? [])],
            alias: {
              ...(config.resolve?.alias ?? {}),
              ...aliases.alias
            }
          }
        };
      }
    });
    const composition = await selectComposition({
      serveUrl: bundled,
      id: "VokkLocalEdit",
      inputProps: props
    });

    await renderMedia({
      composition,
      serveUrl: bundled,
      codec: "h264",
      outputLocation: input.outputPath,
      inputProps: props,
      cancelSignal: input.cancelSignal,
      onProgress: ({ progress }) => input.onProgress?.(progress)
    });
  } finally {
    await assetServer.close();
  }
}

function resolveRemotionEntry(repoRoot: string) {
  const candidates = [
    path.join(repoRoot, "src", "remotion", "entry.tsx"),
    path.join(getResourcesPath(), "remotion", "entry.tsx"),
    path.join(process.cwd(), "src", "remotion", "entry.tsx")
  ];
  const entryPoint = candidates.find((candidate) => fs.existsSync(candidate));
  if (!entryPoint) throw new Error("Could not find the local Remotion entry point.");
  return entryPoint;
}

function getResourcesPath() {
  return (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath ?? process.cwd();
}

function configurePackagedEsbuildBinary() {
  if (process.env.ESBUILD_BINARY_PATH) return;
  const resourcesPath = getResourcesPath();
  const unpackedNodeModules = path.join(resourcesPath, "app.asar.unpacked", "node_modules");
  const platformPackageRoot = path.join(unpackedNodeModules, "@esbuild");
  const platformBinaries = fs.existsSync(platformPackageRoot)
    ? fs.readdirSync(platformPackageRoot).flatMap((packageName) => [
        path.join(platformPackageRoot, packageName, "bin", process.platform === "win32" ? "esbuild.exe" : "esbuild")
      ])
    : [];
  const candidates = [...platformBinaries, path.join(unpackedNodeModules, "esbuild", "bin", process.platform === "win32" ? "esbuild.exe" : "esbuild")];
  const binaryPath = candidates.find((candidate) => fs.existsSync(candidate));
  if (binaryPath) process.env.ESBUILD_BINARY_PATH = binaryPath;
}

async function configurePackagedModulePaths() {
  const resourcesPath = getResourcesPath();
  const candidates = [
    path.join(resourcesPath, "app.asar.unpacked", "node_modules"),
    path.join(resourcesPath, "app.asar", "node_modules")
  ].filter((candidate) => fs.existsSync(candidate));
  if (!candidates.length) return;

  const existing = (process.env.NODE_PATH ?? "").split(path.delimiter).filter(Boolean);
  const next = [...candidates, ...existing].filter((candidate, index, all) => all.indexOf(candidate) === index);
  process.env.NODE_PATH = next.join(path.delimiter);

  const moduleBuiltin = await import("node:module");
  (moduleBuiltin.Module as unknown as { _initPaths?: () => void })._initPaths?.();
  (moduleBuiltin.default as unknown as { _initPaths?: () => void })._initPaths?.();
}

async function importRemotionBundler() {
  const unpackedBundler = path.join(getResourcesPath(), "app.asar.unpacked", "node_modules", "@remotion", "bundler", "dist", "index.js");
  if (fs.existsSync(unpackedBundler)) {
    return import(pathToFileURL(unpackedBundler).toString());
  }
  return import("@remotion/bundler");
}

async function importRemotionRenderer(): Promise<{
  renderMedia: typeof renderMedia;
  selectComposition: typeof selectComposition;
}> {
  const unpackedRenderer = path.join(getResourcesPath(), "app.asar.unpacked", "node_modules", "@remotion", "renderer", "dist", "index.js");
  if (fs.existsSync(unpackedRenderer)) {
    return import(pathToFileURL(unpackedRenderer).toString());
  }
  return import("@remotion/renderer");
}

function packagedRemotionAliases() {
  const unpackedNodeModules = path.join(getResourcesPath(), "app.asar.unpacked", "node_modules");
  const packedNodeModules = path.join(getResourcesPath(), "app.asar", "node_modules");
  const remotionPath = path.join(unpackedNodeModules, "remotion");
  const mediaPath = path.join(unpackedNodeModules, "@remotion", "media");
  const reactPath = path.join(unpackedNodeModules, "react");
  if (!fs.existsSync(unpackedNodeModules) || !fs.existsSync(remotionPath) || !fs.existsSync(mediaPath) || !fs.existsSync(reactPath)) return null;
  return {
    nodeModules: [unpackedNodeModules, packedNodeModules].filter((candidate) => fs.existsSync(candidate)),
    alias: {
      remotion: remotionPath,
      "@remotion/media": mediaPath,
      react: reactPath,
      "react/jsx-runtime": path.join(reactPath, "jsx-runtime.js"),
      "react/jsx-dev-runtime": path.join(reactPath, "jsx-dev-runtime.js")
    }
  };
}

function durationFromTimeline(project: Project, captions: CaptionChunk[], cuts: Cut[]) {
  return Math.max(
    3,
    Number(project.duration_seconds ?? 0),
    ...captions.map((caption) => caption.end_time + 1),
    ...cuts.map((cut) => cut.end_time + 1)
  );
}

function durationFromSegments(segments: Array<{ outputEnd: number }>, fps: number) {
  const maxOutputEnd = Math.max(0, ...segments.map((segment) => segment.outputEnd));
  return Math.max(90, Math.ceil(maxOutputEnd * fps));
}

function mapCaptionsToOutputTimeline(captions: CaptionChunk[], segments: ReturnType<typeof buildPlaybackSegments>) {
  return captions
    .filter((caption) => caption.is_visible)
    .flatMap((caption) =>
      sourceRangeToOutputSegments(segments, caption.start_time, caption.end_time).map((segment) => ({
        text: caption.text,
        startTime: segment.outputStart,
        endTime: segment.outputEnd,
        words: caption.words
          .filter((word) => word.end > segment.sourceStart && word.start < segment.sourceEnd)
          .map((word) => ({
            word: word.word,
            start: segment.outputStart + Math.max(0, word.start - segment.sourceStart),
            end: segment.outputStart + Math.min(segment.sourceEnd - segment.sourceStart, word.end - segment.sourceStart)
          }))
      }))
    );
}

async function createAssetServer(entries: Array<[string, string | null]>) {
  const token = randomUUID();
  const files = new Map(entries.filter((entry): entry is [string, string] => Boolean(entry[1])));

  const server = http.createServer((request, response) => {
    try {
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      if (url.pathname !== "/asset" || url.searchParams.get("token") !== token) {
        response.writeHead(404);
        response.end("Not found");
        return;
      }

      const id = url.searchParams.get("id") ?? "";
      const filePath = files.get(id);
      if (!filePath || !fs.existsSync(filePath)) {
        response.writeHead(404);
        response.end("Missing asset");
        return;
      }

      const stat = fs.statSync(filePath);
      const range = request.headers.range;
      const headers = {
        "Content-Type": contentType(filePath),
        "Access-Control-Allow-Origin": "*",
        "Accept-Ranges": "bytes"
      };

      if (range) {
        const match = /^bytes=(\d+)-(\d*)$/.exec(range);
        if (!match) {
          response.writeHead(416, headers);
          response.end();
          return;
        }

        const start = Number(match[1]);
        const end = match[2] ? Number(match[2]) : stat.size - 1;
        if (start >= stat.size || end >= stat.size || start > end) {
          response.writeHead(416, { ...headers, "Content-Range": `bytes */${stat.size}` });
          response.end();
          return;
        }

        response.writeHead(206, {
          ...headers,
          "Content-Length": String(end - start + 1),
          "Content-Range": `bytes ${start}-${end}/${stat.size}`
        });
        fs.createReadStream(filePath, { start, end }).pipe(response);
        return;
      }

      response.writeHead(200, {
        ...headers,
        "Content-Length": String(stat.size)
      });
      fs.createReadStream(filePath).pipe(response);
    } catch {
      response.writeHead(500);
      response.end("Asset server error");
    }
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });

  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Could not start local asset server.");
  const baseUrl = `http://127.0.0.1:${address.port}`;

  return {
    urlFor(id: string) {
      return files.has(id) ? `${baseUrl}/asset?id=${encodeURIComponent(id)}&token=${encodeURIComponent(token)}` : null;
    },
    close() {
      return new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    }
  };
}

function contentType(filePath: string) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".mp4" || ext === ".m4v") return "video/mp4";
  if (ext === ".mov") return "video/quicktime";
  if (ext === ".webm") return "video/webm";
  if (ext === ".mp3") return "audio/mpeg";
  if (ext === ".aac") return "audio/aac";
  if (ext === ".wav") return "audio/wav";
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".png") return "image/png";
  if (ext === ".gif") return "image/gif";
  if (ext === ".webp") return "image/webp";
  return "application/octet-stream";
}
