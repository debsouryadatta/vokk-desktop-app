import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import type { StockAsset } from "../core";

/**
 * Pexels stock search + download, main-process only: the renderer's network
 * access is blocked, so search results and files are proxied through IPC and
 * the vokk-media protocol.
 */

// The user's personal Pexels key, mirrored from the VOKK web app; a
// `pexelsKey` settings row or PEXELS_API_KEY env var overrides it.
const DEFAULT_PEXELS_API_KEY = "1AmoKj6EJonXKED6ch6Eypr2GRWBFxm1OMJtO8I7ic09gymaicuxL53s";

const SEARCH_TIMEOUT_MS = 10000;
const DOWNLOAD_TIMEOUT_MS = 45000;

export type StockSearchInput = {
  apiKey: string;
  query: string;
  type: "video" | "image";
  orientation?: "portrait" | "landscape" | "square";
  perPage?: number;
};

type PexelsVideoFile = {
  id: number;
  quality?: string;
  file_type?: string;
  width?: number | null;
  height?: number | null;
  link?: string;
};

type PexelsVideo = {
  id: number;
  width?: number;
  height?: number;
  duration?: number;
  url?: string;
  image?: string;
  user?: { name?: string };
  video_files?: PexelsVideoFile[];
};

type PexelsPhoto = {
  id: number;
  width?: number;
  height?: number;
  url?: string;
  alt?: string;
  photographer?: string;
  src?: {
    medium?: string;
    large?: string;
    large2x?: string;
    original?: string;
  };
};

export function resolvePexelsApiKey(settingValue: string | null): string | null {
  return settingValue?.trim() || process.env.PEXELS_API_KEY?.trim() || DEFAULT_PEXELS_API_KEY;
}

/** Only ever fetch media bytes from Pexels' own hosts, and only over https. */
export function isAllowedPexelsUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "https:") return false;
    return parsed.hostname === "pexels.com" || parsed.hostname.endsWith(".pexels.com");
  } catch {
    return false;
  }
}

export async function searchPexels(input: StockSearchInput): Promise<StockAsset[]> {
  const query = input.query.trim();
  if (!input.apiKey || !query) return [];

  const params = new URLSearchParams({
    query,
    per_page: String(Math.min(Math.max(input.perPage ?? 18, 1), 30))
  });
  if (input.orientation) params.set("orientation", input.orientation);

  const endpoint =
    input.type === "video"
      ? `https://api.pexels.com/videos/search?${params.toString()}`
      : `https://api.pexels.com/v1/search?${params.toString()}`;

  const response = await fetchWithTimeout(endpoint, { headers: { authorization: input.apiKey } }, SEARCH_TIMEOUT_MS);
  if (response.status === 401 || response.status === 403) {
    throw new Error("Pexels rejected the API key. Check your Pexels key.");
  }
  if (response.status === 429) {
    throw new Error("Pexels rate limit reached. Try again in a minute.");
  }
  if (!response.ok) {
    throw new Error(`Pexels search failed (${response.status}).`);
  }

  const json = (await response.json()) as { videos?: PexelsVideo[]; photos?: PexelsPhoto[] };
  return input.type === "video"
    ? (json.videos ?? [])
        .map((video) => mapPexelsVideo(video, input.orientation))
        .filter((asset): asset is StockAsset => Boolean(asset))
    : (json.photos ?? []).map(mapPexelsPhoto).filter((asset): asset is StockAsset => Boolean(asset));
}

function mapPexelsVideo(video: PexelsVideo, orientation?: StockSearchInput["orientation"]): StockAsset | null {
  const file = pickVideoFile(video.video_files ?? [], orientation);
  if (!file?.link || !isAllowedPexelsUrl(file.link)) return null;
  return {
    id: `pexels-video-${video.id}`,
    type: "video",
    provider: "pexels",
    title: video.user?.name ? `Video by ${video.user.name}` : "Pexels video",
    thumbnail_url: video.image && isAllowedPexelsUrl(video.image) ? sizedPexelsImageUrl(video.image, 480) : null,
    preview_url: null,
    download_url: file.link,
    duration_seconds: typeof video.duration === "number" ? video.duration : null,
    width: file.width ?? video.width ?? null,
    height: file.height ?? video.height ?? null,
    author: video.user?.name ?? null,
    source_url: video.url ?? null
  };
}

function mapPexelsPhoto(photo: PexelsPhoto): StockAsset | null {
  const download = photo.src?.large2x ?? photo.src?.large ?? photo.src?.original;
  if (!download || !isAllowedPexelsUrl(download)) return null;
  const thumbnail = photo.src?.medium ?? photo.src?.large ?? download;
  return {
    id: `pexels-photo-${photo.id}`,
    type: "image",
    provider: "pexels",
    title: photo.alt?.trim() || (photo.photographer ? `Photo by ${photo.photographer}` : "Pexels photo"),
    thumbnail_url: isAllowedPexelsUrl(thumbnail) ? thumbnail : null,
    preview_url: null,
    download_url: download,
    duration_seconds: null,
    width: photo.width ?? null,
    height: photo.height ?? null,
    author: photo.photographer ?? null,
    source_url: photo.url ?? null
  };
}

/** Best mp4: preferred orientation first, then highest resolution up to 1080p-ish. */
function pickVideoFile(files: PexelsVideoFile[], orientation?: StockSearchInput["orientation"]) {
  const mp4Files = files.filter((file) => file.file_type === "video/mp4" && file.link);
  const capped = mp4Files.filter((file) => (file.height ?? 0) <= 1920 && (file.width ?? 0) <= 1920);
  const pool = capped.length ? capped : mp4Files;
  return (
    [...pool].sort(
      (a, b) =>
        orientationScore(b, orientation) - orientationScore(a, orientation) ||
        (b.height ?? 0) * (b.width ?? 0) - (a.height ?? 0) * (a.width ?? 0)
    )[0] ?? null
  );
}

function orientationScore(file: PexelsVideoFile, orientation?: StockSearchInput["orientation"]) {
  if (!orientation || !file.width || !file.height) return 0;
  if (orientation === "portrait") return file.height > file.width ? 1 : 0;
  if (orientation === "landscape") return file.width > file.height ? 1 : 0;
  return file.width === file.height ? 1 : 0;
}

/** Pexels image CDN accepts resize params; keeps thumbnail payloads small. */
function sizedPexelsImageUrl(rawUrl: string, width: number): string {
  try {
    const parsed = new URL(rawUrl);
    parsed.searchParams.set("auto", "compress");
    parsed.searchParams.set("cs", "tinysrgb");
    parsed.searchParams.set("w", String(width));
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

/**
 * Downloads a search-result thumbnail into the shared cache and returns it as
 * a data URL: tokens for vokk-media URLs are cleared on every bundle refresh,
 * which would break an open search grid mid-session.
 */
export async function thumbnailDataUrl(cacheDir: string, url: string | null): Promise<string | null> {
  if (!url || !isAllowedPexelsUrl(url)) return null;
  try {
    const cachePath = path.join(cacheDir, `${createHash("sha1").update(url).digest("hex")}.img`);
    if (!fs.existsSync(cachePath)) {
      fs.mkdirSync(cacheDir, { recursive: true });
      const response = await fetchWithTimeout(url, {}, SEARCH_TIMEOUT_MS);
      if (!response.ok) return null;
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.byteLength > 2 * 1024 * 1024) return null;
      fs.writeFileSync(cachePath, bytes);
    }
    const mime = url.includes(".png") ? "image/png" : "image/jpeg";
    return `data:${mime};base64,${fs.readFileSync(cachePath).toString("base64")}`;
  } catch {
    return null;
  }
}

/** Streams a Pexels asset to disk (temp file + rename so partial files never land). */
export async function downloadPexelsAsset(url: string, destination: string): Promise<void> {
  if (!isAllowedPexelsUrl(url)) throw new Error("Only Pexels media can be downloaded.");
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  const tempPath = `${destination}.part`;
  const response = await fetchWithTimeout(url, {}, DOWNLOAD_TIMEOUT_MS);
  if (!response.ok || !response.body) {
    throw new Error(`Could not download the media file (${response.status}).`);
  }
  try {
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.byteLength > 400 * 1024 * 1024) throw new Error("Stock media file is too large.");
    fs.writeFileSync(tempPath, bytes);
    fs.rmSync(destination, { force: true });
    fs.renameSync(tempPath, destination);
  } finally {
    fs.rmSync(tempPath, { force: true });
  }
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (error) {
    if (controller.signal.aborted) throw new Error("Pexels request timed out.");
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
