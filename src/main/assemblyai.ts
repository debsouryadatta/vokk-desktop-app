import fs from "node:fs";
import { Readable } from "node:stream";
import type { CaptionWord } from "../core";

/**
 * AssemblyAI transcription client for the main process. Runs over Node's
 * fetch so it never touches the locked-down renderer session. The renderer
 * only ever sees the resulting caption rows through the normal bundle IPC.
 */

const API_BASE = "https://api.assemblyai.com/v2";
const POLL_INTERVAL_MS = 3000;
const POLL_TIMEOUT_MS = 15 * 60 * 1000;

export type AssemblyAiTranscript = {
  fullText: string;
  words: CaptionWord[];
  language: string;
};

type TranscriptResponse = {
  id: string;
  status: "queued" | "processing" | "completed" | "error";
  text?: string | null;
  error?: string | null;
  language_code?: string | null;
  words?: Array<{ text: string; start: number; end: number; confidence?: number }> | null;
};

export async function transcribeWithAssemblyAi(input: {
  apiKey: string;
  mediaPath: string;
  onStatus?: (label: string) => void;
}): Promise<AssemblyAiTranscript> {
  const { apiKey, mediaPath, onStatus } = input;
  if (!fs.existsSync(mediaPath)) throw new Error("Audio file for transcription is missing.");

  onStatus?.("Uploading audio to AssemblyAI");
  const uploadUrl = await uploadMedia(apiKey, mediaPath);

  onStatus?.("Transcribing with AssemblyAI");
  const created = await api<TranscriptResponse>(apiKey, "/transcript", {
    method: "POST",
    body: JSON.stringify({
      audio_url: uploadUrl,
      punctuate: true,
      format_text: true,
      language_detection: true
    })
  });

  const started = Date.now();
  let transcript = created;
  while (transcript.status === "queued" || transcript.status === "processing") {
    if (Date.now() - started > POLL_TIMEOUT_MS) {
      throw new Error("AssemblyAI transcription timed out. Try again with a shorter video.");
    }
    await sleep(POLL_INTERVAL_MS);
    transcript = await api<TranscriptResponse>(apiKey, `/transcript/${transcript.id}`, { method: "GET" });
  }

  if (transcript.status === "error" || !transcript.text) {
    throw new Error(transcript.error || "AssemblyAI could not transcribe this video.");
  }

  const words: CaptionWord[] = (transcript.words ?? []).map((word) => ({
    word: word.text,
    start: Math.round(word.start) / 1000,
    end: Math.round(word.end) / 1000,
    confidence: word.confidence
  }));
  if (!words.length) throw new Error("AssemblyAI returned no word timestamps for this video.");

  return {
    fullText: transcript.text,
    words,
    language: transcript.language_code || "en"
  };
}

async function uploadMedia(apiKey: string, mediaPath: string): Promise<string> {
  const stream = Readable.toWeb(fs.createReadStream(mediaPath)) as ReadableStream;
  const response = await fetch(`${API_BASE}/upload`, {
    method: "POST",
    headers: { authorization: apiKey },
    body: stream,
    // Node fetch requires half-duplex for streamed request bodies.
    ...({ duplex: "half" } as Record<string, unknown>)
  });
  if (!response.ok) {
    throw new Error(await apiErrorMessage(response, "AssemblyAI upload failed"));
  }
  const parsed = (await response.json()) as { upload_url?: string };
  if (!parsed.upload_url) throw new Error("AssemblyAI upload did not return a URL.");
  return parsed.upload_url;
}

async function api<T>(apiKey: string, endpoint: string, init: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE}${endpoint}`, {
    ...init,
    headers: {
      authorization: apiKey,
      "content-type": "application/json",
      ...(init.headers ?? {})
    }
  });
  if (!response.ok) {
    throw new Error(await apiErrorMessage(response, "AssemblyAI request failed"));
  }
  return (await response.json()) as T;
}

async function apiErrorMessage(response: Response, prefix: string) {
  if (response.status === 401) return "AssemblyAI rejected the API key. Check the key in caption settings.";
  try {
    const body = (await response.json()) as { error?: string };
    if (body?.error) return `${prefix}: ${body.error}`;
  } catch {
    // Fall through to the generic message.
  }
  return `${prefix} (HTTP ${response.status}).`;
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
