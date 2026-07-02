import React, { useEffect, useRef, useState } from "react";
import { ClipboardPaste, Eye, EyeOff, Plus, Sparkles, TextQuote, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { useEditor } from "./EditorContext";
import { TimeRangePopover } from "./TimeRangePopover";
import type { CaptionChunk } from "../../../../core";

type CaptionsTabProps = {
  onImportTranscript: () => void;
  onGenerateCaptions: () => void;
};

export function CaptionsTab({ onImportTranscript, onGenerateCaptions }: CaptionsTabProps) {
  const { bundle } = useEditor();
  const captions = bundle.captions;

  if (captions.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-8 text-center">
        <div className="flex size-12 items-center justify-center rounded-2xl bg-secondary">
          <TextQuote className="size-5 text-muted-foreground" />
        </div>
        <p className="text-sm font-semibold">No captions yet</p>
        <p className="max-w-64 text-sm text-muted-foreground">
          Auto-generate word-synced captions from the audio, or paste a transcript.
        </p>
        <div className="mt-1 flex items-center gap-2">
          <Button onClick={onGenerateCaptions}>
            <Sparkles className="size-4" /> Auto-generate
          </Button>
          <Button variant="outline" className="shadow-btn" onClick={onImportTranscript}>
            <ClipboardPaste className="size-4" /> Paste transcript
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-1 p-4 pt-2">
      {captions.map((caption, index) => (
        <CaptionRow key={caption.id} caption={caption} isLast={index === captions.length - 1} />
      ))}
      <AddCaptionButton />
      <div className="h-2" />
    </div>
  );
}

function AddCaptionButton() {
  const { bundle, mutate } = useEditor();
  return (
    <Button
      variant="ghost"
      className="mt-2 justify-center text-muted-foreground"
      onClick={() => {
        const last = bundle.captions.at(-1);
        void mutate(() =>
          window.vokk.createCaption(bundle.project.id, {
            text: "New caption",
            afterCaptionId: last?.id ?? null
          })
        );
      }}
    >
      <Plus className="size-4" /> Add caption
    </Button>
  );
}

function RowAction({
  label,
  onClick,
  destructive,
  children
}: {
  label: string;
  onClick: () => void;
  destructive?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Tooltip delayDuration={350}>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={label}
          className={cn("text-muted-foreground", destructive && "hover:bg-destructive/10 hover:text-destructive")}
          onClick={onClick}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

function CaptionRow({ caption, isLast }: { caption: CaptionChunk; isLast: boolean }) {
  const { bundle, mutate, playback } = useEditor();
  const [text, setText] = useState(caption.text);
  const rowRef = useRef<HTMLDivElement | null>(null);
  const isActive = playback.currentTime >= caption.start_time && playback.currentTime < caption.end_time;

  useEffect(() => {
    setText(caption.text);
  }, [caption.id, caption.text]);

  useEffect(() => {
    if (isActive && playback.playing) {
      rowRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }, [isActive, playback.playing]);

  function commitText() {
    const next = text.trim();
    if (!next) {
      setText(caption.text);
      return;
    }
    if (next === caption.text) return;
    void mutate(() => window.vokk.updateCaption(bundle.project.id, caption.id, { text: next }));
  }

  return (
    <div
      ref={rowRef}
      className={cn(
        "group rounded-xl px-3 py-2.5 transition-colors",
        isActive ? "bg-secondary" : "hover:bg-secondary/55",
        !caption.is_visible && "opacity-50"
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <TimeRangePopover
          heading="Caption timing"
          start={caption.start_time}
          end={caption.end_time}
          minStart={0}
          maxEnd={playback.duration || caption.end_time + 30}
          onSubmit={(start, end) =>
            void mutate(() =>
              window.vokk.updateCaption(bundle.project.id, caption.id, { startTime: start, endTime: end })
            )
          }
        />
        <div className="flex items-center gap-0.5 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
          <RowAction
            label="Add caption below"
            onClick={() =>
              void mutate(() =>
                window.vokk.createCaption(bundle.project.id, { text: "New caption", afterCaptionId: caption.id })
              )
            }
          >
            <Plus className="size-4" />
          </RowAction>
          {!isLast ? (
            <RowAction
              label="Merge with next caption"
              onClick={() => void mutate(() => window.vokk.mergeCaptionWithNext(bundle.project.id, caption.id))}
            >
              <TextQuote className="size-4" />
            </RowAction>
          ) : null}
          <RowAction
            label={caption.is_visible ? "Hide caption (keeps timing)" : "Show caption"}
            onClick={() =>
              void mutate(() =>
                window.vokk.updateCaption(bundle.project.id, caption.id, { isVisible: !caption.is_visible })
              )
            }
          >
            {caption.is_visible ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
          </RowAction>
          <RowAction
            label="Delete caption"
            destructive
            onClick={() => void mutate(() => window.vokk.deleteCaption(bundle.project.id, caption.id))}
          >
            <Trash2 className="size-4" />
          </RowAction>
        </div>
      </div>
      <input
        value={text}
        onChange={(event) => setText(event.target.value)}
        onFocus={() => playback.seek(caption.start_time)}
        onBlur={commitText}
        onKeyDown={(event) => {
          if (event.key === "Enter") (event.target as HTMLInputElement).blur();
          if (event.key === "Escape") setText(caption.text);
        }}
        aria-label="Caption text"
        className="mt-0.5 w-full bg-transparent text-[15px] leading-6 font-medium outline-none placeholder:text-muted-foreground"
        placeholder="Caption text"
      />
    </div>
  );
}
