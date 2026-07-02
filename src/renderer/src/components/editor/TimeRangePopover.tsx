import React, { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { formatRange, trimNumber } from "@/lib/format";

type TimeRangePopoverProps = {
  start: number;
  end: number;
  minStart: number;
  maxEnd: number;
  heading: string;
  disabled?: boolean;
  className?: string;
  onSubmit: (start: number, end: number) => void;
};

export function TimeRangePopover({ start, end, minStart, maxEnd, heading, disabled, className, onSubmit }: TimeRangePopoverProps) {
  const [open, setOpen] = useState(false);
  const [startText, setStartText] = useState("");
  const [endText, setEndText] = useState("");

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (next) {
      setStartText(trimNumber(start));
      setEndText(trimNumber(end));
    }
  }

  function submit() {
    const nextStart = Number(startText);
    const nextEnd = Number(endText);
    if (!Number.isFinite(nextStart) || !Number.isFinite(nextEnd)) return;
    onSubmit(Math.max(minStart, nextStart), Math.min(maxEnd, nextEnd));
    setOpen(false);
  }

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          className={cn(
            "rounded-[5px] bg-background px-1.5 py-0.5 text-xs font-medium text-muted-foreground/90 transition-colors",
            "hover:bg-secondary hover:text-foreground disabled:pointer-events-none",
            className
          )}
        >
          {formatRange(start, end)}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64">
        <p className="mb-2 text-xs font-medium text-muted-foreground">{heading}</p>
        <div className="space-y-2">
          <label className="flex items-center justify-between gap-3 text-sm">
            <span className="font-medium">Start (min {trimNumber(minStart)})</span>
            <span className="flex items-center gap-1">
              <Input
                value={startText}
                onChange={(event) => setStartText(event.target.value)}
                onKeyDown={(event) => event.key === "Enter" && submit()}
                inputMode="decimal"
                className="h-8 w-20 text-right"
              />
              <span className="text-xs text-muted-foreground">s</span>
            </span>
          </label>
          <label className="flex items-center justify-between gap-3 text-sm">
            <span className="font-medium">End (max {trimNumber(maxEnd)})</span>
            <span className="flex items-center gap-1">
              <Input
                value={endText}
                onChange={(event) => setEndText(event.target.value)}
                onKeyDown={(event) => event.key === "Enter" && submit()}
                inputMode="decimal"
                className="h-8 w-20 text-right"
              />
              <span className="text-xs text-muted-foreground">s</span>
            </span>
          </label>
        </div>
        <Button variant="outline" className="mt-3 w-full shadow-btn" onClick={submit}>
          Update
        </Button>
      </PopoverContent>
    </Popover>
  );
}
