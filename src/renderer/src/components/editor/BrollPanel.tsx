import React, { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, Clapperboard, Image as ImageIcon, KeyRound, Loader2, Search, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { formatClock } from "@/lib/format";
import { useEditor } from "./EditorContext";
import type { StockAsset } from "../../../../core";
import type { PexelsStatus } from "../../../../shared/api";

export type BrollTarget = {
  start: number;
  end: number;
  initialQuery: string;
  initialType: "video" | "image";
};

type SearchState = "idle" | "loading" | "done" | "error";

/**
 * Submagic-style stock picker: search Pexels videos/images for a scene and
 * apply one as full-frame B-roll, or upload media from disk.
 */
export function BrollPanel({ target, onBack }: { target: BrollTarget; onBack: () => void }) {
  const { bundle, mutate, notify } = useEditor();
  const [type, setType] = useState<"video" | "image">(target.initialType);
  const [query, setQuery] = useState(target.initialQuery);
  const [assets, setAssets] = useState<StockAsset[]>([]);
  const [state, setState] = useState<SearchState>("idle");
  const [error, setError] = useState<string | null>(null);
  const [applyingId, setApplyingId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [status, setStatus] = useState<PexelsStatus | null>(null);
  const [keyInput, setKeyInput] = useState("");
  const [editingKey, setEditingKey] = useState(false);
  const searchIdRef = useRef(0);
  const projectId = bundle.project.id;
  const needsKey = status !== null && (!status.configured || editingKey);

  const aspectClass =
    bundle.project.aspect_ratio === "16:9"
      ? "aspect-video"
      : bundle.project.aspect_ratio === "1:1"
        ? "aspect-square"
        : "aspect-[9/16]";

  const runSearch = useCallback(
    (nextQuery: string, nextType: "video" | "image") => {
      const trimmed = nextQuery.trim();
      if (!trimmed) return;
      const searchId = ++searchIdRef.current;
      setState("loading");
      setError(null);
      window.vokk
        .searchStockAssets(projectId, { query: trimmed, type: nextType })
        .then((results) => {
          if (searchIdRef.current !== searchId) return;
          setAssets(results);
          setState("done");
        })
        .catch((searchError) => {
          if (searchIdRef.current !== searchId) return;
          setAssets([]);
          setError(searchError instanceof Error ? searchError.message : "Stock search failed.");
          setState("error");
        });
    },
    [projectId]
  );

  useEffect(() => {
    void window.vokk
      .getPexelsStatus()
      .then((next) => {
        setStatus(next);
        if (next.configured) runSearch(target.initialQuery, target.initialType);
      })
      .catch(() => setStatus({ configured: false, maskedKey: null }));
    // Run once per target; searches after that are user-driven.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, runSearch]);

  function switchType(nextType: "video" | "image") {
    if (nextType === type) return;
    setType(nextType);
    if (status?.configured && !editingKey) runSearch(query, nextType);
  }

  async function saveKey() {
    const key = keyInput.trim();
    if (!key) return;
    try {
      const next = await window.vokk.setPexelsKey(key);
      setStatus(next);
      setKeyInput("");
      setEditingKey(false);
      await mutate(() => window.vokk.getProjectBundle(projectId));
      runSearch(query.trim() || target.initialQuery, type);
    } catch (saveError) {
      notify(saveError instanceof Error ? saveError.message : "Could not save the API key.");
    }
  }

  async function applyAsset(asset: StockAsset) {
    if (applyingId) return;
    setApplyingId(asset.id);
    let applied = false;
    try {
      await mutate(async () => {
        const next = await window.vokk.applyStockBroll(projectId, {
          startTime: target.start,
          endTime: target.end,
          asset,
          query: query.trim() || null
        });
        applied = Boolean(next);
        return next;
      });
    } finally {
      setApplyingId(null);
    }
    if (applied) {
      notify(asset.type === "video" ? "B-roll added to the scene" : "Image added to the scene");
      onBack();
    }
  }

  async function uploadOwn() {
    if (uploading) return;
    setUploading(true);
    let applied = false;
    try {
      await mutate(async () => {
        const next = await window.vokk.addLocalBroll(projectId, { startTime: target.start, endTime: target.end });
        applied = Boolean(next);
        return next;
      });
    } finally {
      setUploading(false);
    }
    if (applied) {
      notify("B-roll added to the scene");
      onBack();
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-2 px-4 py-3">
        <Button variant="ghost" size="icon-sm" aria-label="Back to scenes" onClick={onBack}>
          <ArrowLeft className="size-4" />
        </Button>
        <h2 className="text-[15px] font-semibold">Add B-roll</h2>
        <span className="rounded-md bg-secondary px-2 py-0.5 text-xs font-semibold text-muted-foreground tabular-nums">
          {formatClock(target.start)} – {formatClock(target.end)}
        </span>
        <div className="flex-1" />
        <Button variant="outline" className="shadow-btn" disabled={uploading} onClick={() => void uploadOwn()}>
          {uploading ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />}
          Upload
        </Button>
      </div>

      {status === null ? (
        <div className="flex flex-1 items-center justify-center">
          <Loader2 className="size-5 animate-spin text-muted-foreground" />
        </div>
      ) : needsKey ? (
        <div className="px-4 pb-4">
          <label className="text-xs font-semibold text-muted-foreground">Pexels API key</label>
          <div className="mt-1.5 flex gap-2">
            <Input
              value={keyInput}
              onChange={(event) => setKeyInput(event.target.value)}
              onKeyDown={(event) => event.key === "Enter" && void saveKey()}
              type="password"
              placeholder="Paste your API key"
              autoFocus
              className="bg-secondary/50"
            />
            <Button variant="outline" className="shadow-btn" onClick={() => void saveKey()} disabled={!keyInput.trim()}>
              Save
            </Button>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            Stored locally in your VOKK library. Get a free key at pexels.com/api. You can still upload your own media
            instead.
          </p>
          {editingKey ? (
            <Button
              variant="ghost"
              size="sm"
              className="mt-2 text-muted-foreground"
              onClick={() => {
                setEditingKey(false);
                setKeyInput("");
              }}
            >
              Cancel
            </Button>
          ) : null}
        </div>
      ) : (
        <>
          <div className="shrink-0 px-4">
            <div className="mb-2.5 flex items-center gap-1">
              {(
                [
                  { id: "video", label: "Videos", icon: Clapperboard },
                  { id: "image", label: "Images", icon: ImageIcon }
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => switchType(tab.id)}
                  className={cn(
                    "flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[13px] font-semibold transition-colors",
                    type === tab.id ? "bg-secondary text-foreground" : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  <tab.icon className="size-3.5" /> {tab.label}
                </button>
              ))}
              <div className="flex-1" />
              <button
                type="button"
                onClick={() => setEditingKey(true)}
                className="flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground"
              >
                <KeyRound className="size-3" /> {status.maskedKey}
              </button>
            </div>
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => event.key === "Enter" && runSearch(query, type)}
                placeholder={type === "video" ? "Search stock videos" : "Search stock images"}
                className="h-9 bg-card pr-20 pl-8"
              />
              <Button
                variant="outline"
                className="absolute top-1/2 right-1 h-7 -translate-y-1/2 px-2.5 text-xs shadow-btn"
                disabled={state === "loading" || !query.trim()}
                onClick={() => runSearch(query, type)}
              >
                Search
              </Button>
            </div>
          </div>

          <div className="mt-3 min-h-0 flex-1 overflow-y-auto px-4 pb-4 scrollbar-thin">
            {state === "loading" ? (
              <div className="grid grid-cols-3 gap-2">
                {Array.from({ length: 9 }, (_, index) => (
                  <div key={index} className={cn("animate-pulse rounded-lg bg-secondary", aspectClass)} />
                ))}
              </div>
            ) : state === "error" ? (
              <p className="px-2 pt-8 text-center text-sm text-muted-foreground">{error}</p>
            ) : assets.length === 0 && state === "done" ? (
              <p className="px-2 pt-8 text-center text-sm text-muted-foreground">
                No {type === "video" ? "videos" : "images"} found for “{query.trim()}”. Try different keywords.
              </p>
            ) : (
              <div className="grid grid-cols-3 gap-2">
                {assets.map((asset) => (
                  <button
                    key={asset.id}
                    type="button"
                    disabled={Boolean(applyingId)}
                    onClick={() => void applyAsset(asset)}
                    className={cn(
                      "group relative overflow-hidden rounded-lg bg-secondary text-left transition-shadow",
                      "hover:ring-2 hover:ring-primary focus-visible:ring-2 focus-visible:ring-primary focus-visible:outline-none",
                      aspectClass
                    )}
                  >
                    {asset.thumbnail_url ? (
                      <img src={asset.thumbnail_url} alt={asset.title} className="h-full w-full object-cover" />
                    ) : (
                      <span className="flex h-full w-full items-center justify-center text-muted-foreground">
                        {asset.type === "video" ? <Clapperboard className="size-5" /> : <ImageIcon className="size-5" />}
                      </span>
                    )}
                    {asset.type === "video" && asset.duration_seconds ? (
                      <span className="absolute right-1 bottom-1 rounded bg-black/70 px-1 py-0.5 text-[10px] font-semibold text-white tabular-nums">
                        {formatClock(asset.duration_seconds)}
                      </span>
                    ) : null}
                    {asset.author ? (
                      <span className="absolute inset-x-0 top-0 truncate bg-gradient-to-b from-black/60 to-transparent px-1.5 pt-1 pb-3 text-[10px] font-medium text-white opacity-0 transition-opacity group-hover:opacity-100">
                        {asset.author}
                      </span>
                    ) : null}
                    {applyingId === asset.id ? (
                      <span className="absolute inset-0 flex items-center justify-center bg-black/45">
                        <Loader2 className="size-5 animate-spin text-white" />
                      </span>
                    ) : null}
                  </button>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
