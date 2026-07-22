import React, { useState } from "react";
import { ArrowLeft, ClipboardPaste, Copy, MoreHorizontal, Palette, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { useEditor } from "./EditorContext";
import { CaptionsTab } from "./CaptionsTab";
import { ScenesTab } from "./ScenesTab";
import { StylePanel } from "./StylePanel";
import { GenerateCaptionsDialog } from "./GenerateCaptionsDialog";
import { BrollPanel, type BrollTarget } from "./BrollPanel";

type LeftView = "edit" | "style" | "broll";
type LeftTab = "captions" | "scenes";

export function EditPanel() {
  const { bundle, notify, mutate } = useEditor();
  const [view, setView] = useState<LeftView>("edit");
  const [tab, setTab] = useState<LeftTab>("captions");
  const [brollTarget, setBrollTarget] = useState<BrollTarget | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [generateOpen, setGenerateOpen] = useState(false);
  const [transcript, setTranscript] = useState("");

  function copyCaptions() {
    const text = bundle.captions.map((caption) => caption.text).join("\n");
    if (!text) {
      notify("There are no captions to copy yet.");
      return;
    }
    window.vokk
      .copyText(text)
      .then(() => notify("Captions copied to clipboard"))
      .catch(() => notify("Could not copy captions."));
  }

  function importTranscript() {
    const text = transcript.trim();
    if (!text) return;
    setImportOpen(false);
    setTranscript("");
    void mutate(() => window.vokk.importTranscript(bundle.project.id, { text }));
  }

  /** Radix dropdowns close before dialogs open; defer so focus does not cancel the dialog. */
  function openDialogFromMenu(open: () => void) {
    window.setTimeout(open, 0);
  }

  return (
    <section className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-border bg-card">
      {view === "edit" ? (
        <>
          <div className="flex shrink-0 items-center gap-1 px-4 py-3">
            {(["captions", "scenes"] as const).map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => setTab(item)}
                className={cn(
                  "rounded-md px-2.5 py-1.5 text-sm font-semibold capitalize transition-colors",
                  tab === item ? "bg-secondary text-foreground" : "text-muted-foreground hover:text-foreground"
                )}
              >
                {item}
              </button>
            ))}
            <div className="flex-1" />
            <Button variant="outline" className="shadow-btn" onClick={() => setView("style")}>
              <Palette className="size-4" /> Caption style
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="icon" aria-label="More options" className="shadow-btn">
                  <MoreHorizontal className="size-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => openDialogFromMenu(() => setGenerateOpen(true))}>
                  <Sparkles /> Auto-generate captions
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => openDialogFromMenu(() => setImportOpen(true))}>
                  <ClipboardPaste /> Import transcript
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={copyCaptions}>
                  <Copy /> Copy captions text
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto scrollbar-thin">
            {tab === "captions" ? (
              <CaptionsTab
                onImportTranscript={() => setImportOpen(true)}
                onGenerateCaptions={() => setGenerateOpen(true)}
              />
            ) : (
              <ScenesTab
                onAddBroll={(target) => {
                  setBrollTarget(target);
                  setView("broll");
                }}
              />
            )}
          </div>
        </>
      ) : view === "broll" && brollTarget ? (
        <BrollPanel target={brollTarget} onBack={() => setView("edit")} />
      ) : (
        <>
          <div className="flex shrink-0 items-center gap-2 px-4 py-3">
            <Button variant="ghost" size="icon-sm" aria-label="Back to captions" onClick={() => setView("edit")}>
              <ArrowLeft className="size-4" />
            </Button>
            <h2 className="text-[15px] font-semibold">Caption style</h2>
          </div>
          <div className="min-h-0 flex-1">
            <StylePanel />
          </div>
        </>
      )}

      <Dialog open={importOpen} onOpenChange={setImportOpen}>
        <DialogContent>
          <DialogTitle>Import transcript</DialogTitle>
          <DialogDescription>
            Paste plain text, SRT, or VTT. Existing captions will be replaced with the imported timeline.
          </DialogDescription>
          <Textarea
            value={transcript}
            onChange={(event) => setTranscript(event.target.value)}
            placeholder={"1\n00:00:00,000 --> 00:00:02,400\nFirst caption..."}
            className="mt-4 h-44 resize-none bg-secondary/50 font-mono text-xs scrollbar-thin"
          />
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setImportOpen(false)}>
              Cancel
            </Button>
            <Button onClick={importTranscript} disabled={!transcript.trim()}>
              Import
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <GenerateCaptionsDialog open={generateOpen} onOpenChange={setGenerateOpen} />
    </section>
  );
}
