import React, { useMemo, useState } from "react";
import { Check, Zap } from "lucide-react";
import { Slider } from "@/components/ui/slider";
import { cn } from "@/lib/utils";
import { captionCssForStyle } from "../../../../core/captionRender";
import { useEditor } from "./EditorContext";
import type { CaptionStyle } from "../../../../core";
import type { CSSProperties } from "react";

const FILTERS = ["All", "New", "Trend", "Premium", "Boxed", "Clean", "Elegant"] as const;

export function StylePanel() {
  const { bundle, mutate } = useEditor();
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>("All");
  const styles = bundle.captionStyles;
  const selectedId = bundle.project.caption_style_id ?? styles[0]?.id;

  const visible = useMemo(() => {
    if (filter === "All") return styles;
    if (filter === "Premium") return styles.filter((style) => style.style_tags.includes("premium"));
    return styles.filter((style) => style.template_category === filter);
  }, [styles, filter]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-1 px-4 pt-1 pb-3">
        {FILTERS.map((item) => (
          <button
            key={item}
            type="button"
            onClick={() => setFilter(item)}
            className={cn(
              "rounded-md px-2.5 py-1 text-[13px] font-medium transition-colors",
              filter === item ? "bg-foreground text-card" : "text-muted-foreground hover:bg-secondary hover:text-foreground"
            )}
          >
            {item}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 scrollbar-thin">
        <div className="grid grid-cols-2 gap-2.5 pb-4 xl:grid-cols-3">
          {visible.map((style) => (
            <StyleSwatch
              key={style.id}
              style={style}
              selected={style.id === selectedId}
              onSelect={() =>
                void mutate(() => window.vokk.updateProject(bundle.project.id, { captionStyleId: style.id }))
              }
            />
          ))}
        </div>
      </div>
      <div className="shrink-0 space-y-3 border-t border-border px-4 py-3.5">
        <PositionAndSize />
      </div>
    </div>
  );
}

function StyleSwatch({ style, selected, onSelect }: { style: CaptionStyle; selected: boolean; onSelect: () => void }) {
  const css = useMemo(() => captionCssForStyle(style), [style]);
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={cn(
        "relative flex h-[52px] items-center justify-center overflow-hidden rounded-[10px] bg-[#707177] transition-all outline-none",
        "hover:bg-[#63646a] focus-visible:ring-3 focus-visible:ring-ring/40",
        selected && "ring-2 ring-primary ring-offset-2 ring-offset-card"
      )}
    >
      <span
        style={{ ...(css.container as CSSProperties), fontSize: 19, lineHeight: 1.1 }}
        className="pointer-events-none px-2"
      >
        <span style={css.word as CSSProperties}>{style.name}</span>
      </span>
      {style.style_tags.includes("premium") && !selected ? (
        <span className="absolute top-1 right-1 flex size-4 items-center justify-center rounded-full bg-[#FF5700]">
          <Zap className="size-2.5 fill-white text-white" strokeWidth={2} />
        </span>
      ) : null}
      {selected ? (
        <span className="absolute top-1 right-1 flex size-4 items-center justify-center rounded-full bg-primary">
          <Check className="size-3 text-primary-foreground" strokeWidth={3} />
        </span>
      ) : null}
    </button>
  );
}

function PositionAndSize() {
  const { bundle, mutate } = useEditor();
  const project = bundle.project;
  const [position, setPosition] = useState<number | null>(null);
  const [size, setSize] = useState<number | null>(null);

  const positionValue = position ?? project.caption_position_pct;
  const sizeValue = size ?? project.caption_font_size;

  return (
    <>
      <div className="flex items-center gap-3">
        <span className="w-24 shrink-0 text-[13px] font-medium text-muted-foreground">Position</span>
        <Slider
          value={[positionValue]}
          min={24}
          max={82}
          step={1}
          onValueChange={([value]) => setPosition(value)}
          onValueCommit={([value]) => {
            setPosition(null);
            void mutate(() => window.vokk.updateProject(project.id, { captionPositionPct: value }));
          }}
        />
        <span className="w-12 shrink-0 text-right text-[13px] font-medium tabular-nums">{positionValue}%</span>
      </div>
      <div className="flex items-center gap-3">
        <span className="w-24 shrink-0 text-[13px] font-medium text-muted-foreground">Font size</span>
        <Slider
          value={[sizeValue]}
          min={34}
          max={96}
          step={1}
          onValueChange={([value]) => setSize(value)}
          onValueCommit={([value]) => {
            setSize(null);
            void mutate(() => window.vokk.updateProject(project.id, { captionFontSize: value }));
          }}
        />
        <span className="w-12 shrink-0 text-right text-[13px] font-medium tabular-nums">{sizeValue}px</span>
      </div>
    </>
  );
}
