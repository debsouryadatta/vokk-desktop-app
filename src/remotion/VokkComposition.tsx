import { Audio, Video } from "@remotion/media";
import { AbsoluteFill, Img, Sequence, interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import { accentWordIndex, captionCssForStyle, highlightColorForWord } from "../core/captionRender";
import { BUILTIN_CAPTION_STYLES } from "../core/constants";
import type { CSSProperties } from "react";
import type { RenderCaption } from "./types";
import type { VokkRenderProps } from "./types";
import "../assets/fonts/fonts.css";

const FALLBACK_STYLE = BUILTIN_CAPTION_STYLES[0];

function captionEntrance(frame: number, fps: number, caption: RenderCaption, animation: string) {
  const start = caption.startTime * fps;
  const progress = interpolate(frame, [start, start + fps * 0.18], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp"
  });
  if (animation === "fade" || animation === "reveal") {
    return { opacity: progress, transform: "none" };
  }
  if (animation === "slide-up") {
    return { opacity: progress, transform: `translateY(${(1 - progress) * 0.6}em)` };
  }
  // pop / bounce: quick overshoot scale.
  const scale = animation === "bounce"
    ? interpolate(progress, [0, 0.6, 1], [0.6, 1.08, 1])
    : interpolate(progress, [0, 0.7, 1], [0.85, 1.04, 1]);
  return { opacity: Math.min(1, progress * 1.6), transform: `scale(${scale})` };
}

/** Per-word entrance for the reveal animation: quick fade as the word is spoken. */
function wordReveal(time: number, wordStart: number): number {
  return interpolate(time, [wordStart, wordStart + 0.12], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp"
  });
}

export function VokkComposition({
  videoSrc,
  musicSrc,
  musicVolume,
  captions,
  playbackSegments,
  brolls,
  captionFontSize,
  captionPositionPct,
  captionPositionXPct,
  captionStyle
}: VokkRenderProps) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const time = frame / fps;
  const style = captionStyle ?? FALLBACK_STYLE;
  const css = captionCssForStyle(style);
  const activeCaption = captions.find((caption) => time >= caption.startTime && time <= caption.endTime);
  const entrance = activeCaption ? captionEntrance(frame, fps, activeCaption, style.animation) : null;
  const isReveal = style.animation === "reveal";
  const accentIndex =
    activeCaption && style.layout_style === "mixed_script" ? accentWordIndex(activeCaption.words) : -1;

  return (
    <AbsoluteFill style={{ backgroundColor: "#000000", overflow: "hidden" }}>
      {playbackSegments.map((segment, index) => (
        <Sequence
          key={`${segment.sourceStart}-${segment.sourceEnd}-${index}`}
          from={Math.round(segment.outputStart * fps)}
          durationInFrames={Math.max(1, Math.round((segment.outputEnd - segment.outputStart) * fps))}
          name={`Video segment ${index + 1}`}
        >
          <Video
            src={videoSrc}
            trimBefore={Math.round(segment.sourceStart * fps)}
            trimAfter={Math.round(segment.sourceEnd * fps)}
            objectFit="cover"
            style={{ width: "100%", height: "100%" }}
          />
        </Sequence>
      ))}
      {(brolls ?? []).map((broll, index) => (
        <Sequence
          key={`broll-${broll.startTime}-${index}`}
          from={Math.round(broll.startTime * fps)}
          durationInFrames={Math.max(1, Math.round((broll.endTime - broll.startTime) * fps))}
          name={`B-roll ${index + 1}`}
        >
          {broll.type === "image" ? (
            <Img src={broll.src} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
          ) : (
            <Video
              src={broll.src}
              muted
              loop
              trimBefore={Math.round(broll.clipOffset * fps)}
              objectFit="cover"
              style={{ width: "100%", height: "100%" }}
            />
          )}
        </Sequence>
      ))}
      {musicSrc ? <Audio src={musicSrc} volume={musicVolume} loop /> : null}
      {activeCaption && entrance ? (
        <div
          style={{
            position: "absolute",
            left: `${captionPositionXPct}%`,
            top: `${captionPositionPct}%`,
            width: "88%",
            transform: `translate(-50%, -50%) ${entrance.transform === "none" ? "" : entrance.transform}`,
            opacity: entrance.opacity,
            fontSize: captionFontSize,
            ...(css.container as CSSProperties)
          }}
        >
          {activeCaption.words.length > 0 ? (
            activeCaption.words.map((word, index) => {
              const isActive = time >= word.start && time <= word.end;
              const isAccent = index === accentIndex;
              const revealOpacity = isReveal ? wordReveal(time, word.start) : 1;
              const highlightCss: CSSProperties =
                isActive && !isReveal
                  ? {
                      ...(css.highlightedWord as CSSProperties),
                      // Karaoke palettes cycle per word unless the word sits on a box.
                      ...("backgroundColor" in css.highlightedWord
                        ? {}
                        : { color: highlightColorForWord(style, index) })
                    }
                  : {};
              return (
                <span key={`${word.word}-${index}`}>
                  <span
                    style={{
                      display: "inline-block",
                      ...(css.word as CSSProperties),
                      ...(isAccent ? (css.accentWord as CSSProperties) : {}),
                      ...highlightCss,
                      ...(isReveal
                        ? { opacity: revealOpacity, transform: `translateY(${(1 - revealOpacity) * 0.18}em)` }
                        : {})
                    }}
                  >
                    {word.word}
                  </span>{" "}
                </span>
              );
            })
          ) : (
            <span style={css.word as CSSProperties}>{activeCaption.text}</span>
          )}
        </div>
      ) : null}
    </AbsoluteFill>
  );
}
