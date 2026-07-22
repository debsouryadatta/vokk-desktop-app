import { Composition, registerRoot, type CalculateMetadataFunction } from "remotion";
import { VokkComposition } from "./VokkComposition";
import type { VokkRenderProps } from "./types";

const defaultProps: VokkRenderProps = {
  videoSrc: "",
  musicSrc: null,
  musicVolume: 0.12,
  captions: [],
  playbackSegments: [{ sourceStart: 0, sourceEnd: 12, outputStart: 0, outputEnd: 12 }],
  brolls: [],
  width: 1080,
  height: 1920,
  durationInFrames: 360,
  fps: 30,
  captionFontSize: 62,
  captionPositionPct: 72,
  captionPositionXPct: 50,
  captionStyle: null
};

const calculateMetadata: CalculateMetadataFunction<VokkRenderProps> = ({ props }) => {
  return {
    durationInFrames: props.durationInFrames,
    fps: props.fps,
    width: props.width,
    height: props.height,
    props
  };
};

function RemotionRoot() {
  return (
    <Composition
      id="VokkLocalEdit"
      component={VokkComposition}
      defaultProps={defaultProps}
      calculateMetadata={calculateMetadata}
      durationInFrames={defaultProps.durationInFrames}
      fps={defaultProps.fps}
      width={defaultProps.width}
      height={defaultProps.height}
    />
  );
}

registerRoot(RemotionRoot);
