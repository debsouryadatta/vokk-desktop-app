import React, { useEffect, useState } from "react";
import { KeyRound, Loader2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useEditor } from "./EditorContext";
import type { AssemblyAiStatus } from "../../../../shared/api";

type GenerateCaptionsDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

/**
 * Auto-caption flow: collects the AssemblyAI key once, then runs the
 * transcription job in the main process and swaps in word-synced captions.
 */
export function GenerateCaptionsDialog({ open, onOpenChange }: GenerateCaptionsDialogProps) {
  const { bundle, mutate, notify } = useEditor();
  const [status, setStatus] = useState<AssemblyAiStatus | null>(null);
  const [keyInput, setKeyInput] = useState("");
  const [editingKey, setEditingKey] = useState(false);
  const [generating, setGenerating] = useState(false);

  useEffect(() => {
    if (!open) return;
    void window.vokk.getAssemblyAiStatus().then(setStatus).catch(() => setStatus({ configured: false, maskedKey: null }));
  }, [open]);

  const needsKey = !status?.configured || editingKey;

  async function saveKey() {
    const key = keyInput.trim();
    if (!key) return;
    try {
      const next = await window.vokk.setAssemblyAiKey(key);
      setStatus(next);
      setKeyInput("");
      setEditingKey(false);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Could not save the API key.");
    }
  }

  async function generate() {
    setGenerating(true);
    try {
      await mutate(() => window.vokk.generateCaptions(bundle.project.id));
      notify("Captions generated and synced to speech");
      onOpenChange(false);
    } finally {
      setGenerating(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (generating ? undefined : onOpenChange(next))}>
      <DialogContent>
        <DialogTitle className="flex items-center gap-2">
          <Sparkles className="size-4 text-primary" /> Auto-generate captions
        </DialogTitle>
        <DialogDescription>
          VOKK transcribes the video with AssemblyAI and writes word-synced captions that follow the speech.
          Existing captions are replaced.
        </DialogDescription>

        {status === null ? (
          <div className="mt-5 flex justify-center py-4">
            <Loader2 className="size-5 animate-spin text-muted-foreground" />
          </div>
        ) : needsKey ? (
          <div className="mt-4">
            <label className="text-xs font-semibold text-muted-foreground">AssemblyAI API key</label>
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
              Stored locally in your VOKK library. Get a key at assemblyai.com — the free tier covers hours of audio.
            </p>
          </div>
        ) : (
          <div className="mt-4 flex items-center justify-between rounded-xl bg-secondary/60 px-3 py-2.5">
            <span className="flex items-center gap-2 text-sm font-medium">
              <KeyRound className="size-4 text-muted-foreground" /> {status.maskedKey}
            </span>
            <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => setEditingKey(true)} disabled={generating}>
              Change key
            </Button>
          </div>
        )}

        <div className="mt-5 flex items-center justify-end gap-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={generating}>
            Cancel
          </Button>
          <Button onClick={() => void generate()} disabled={generating || !status?.configured || editingKey}>
            {generating ? (
              <>
                <Loader2 className="size-4 animate-spin" /> Transcribing…
              </>
            ) : (
              <>
                <Sparkles className="size-4" /> Generate captions
              </>
            )}
          </Button>
        </div>
        {generating ? (
          <p className="mt-2 text-right text-xs text-muted-foreground">
            Uploading audio and transcribing — this can take a minute for longer videos.
          </p>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
