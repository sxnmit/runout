// The Runout wordmark in the phone app: the same geometry as the web's (@runout/ui/wordmark),
// drawn with react-native-svg. Letters in ink, the o a nine-ball yellow pool ball with its white
// face. Colours come from the kit (kit.json mirrors theme.css), never written here.
import kit from "@runout/ui/kit.json";
import { MARK, WORDMARK, WORDMARK_LABEL } from "@runout/ui/wordmark";
import { View } from "react-native";
import Svg, { Circle, Path } from "react-native-svg";

/** The word "runout" at a given height (the width follows). A level 1 heading when `heading`. */
export function Wordmark({ height = 28, heading = false }: { height?: number; heading?: boolean }) {
  const width = (height * WORDMARK.width) / WORDMARK.height;
  return (
    <View
      role={heading ? "heading" : "img"}
      aria-level={heading ? 1 : undefined}
      aria-label={WORDMARK_LABEL}
      style={{ width, height }}
    >
      <Svg viewBox={WORDMARK.viewBox} width={width} height={height}>
        <Path
          d={WORDMARK.letters}
          fill="none"
          stroke={kit.color.ink}
          strokeWidth={WORDMARK.strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <Circle cx={WORDMARK.ball.cx} cy={WORDMARK.ball.cy} r={WORDMARK.ball.r} fill={kit.color.accent} />
        <Circle cx={WORDMARK.face.cx} cy={WORDMARK.face.cy} r={WORDMARK.face.r} fill={kit.color.ballFace} />
      </Svg>
    </View>
  );
}

/** The ball alone. */
export function Mark({ size = 24 }: { size?: number }) {
  return (
    <Svg viewBox={MARK.viewBox} width={size} height={size} aria-hidden>
      <Circle cx={MARK.ball.cx} cy={MARK.ball.cy} r={MARK.ball.r} fill={kit.color.accent} />
      <Circle cx={MARK.face.cx} cy={MARK.face.cy} r={MARK.face.r} fill={kit.color.ballFace} />
    </Svg>
  );
}
