// The quiet table drawing for empty states (v1 look, "Imagery and logo"): a pool table's rails
// and six pockets in the line colour. Decoration only, hidden from screen readers. Colours come
// from the kit (kit.json mirrors theme.css), as the wordmark's do.
import kit from "@runout/ui/kit.json";
import Svg, { Circle, Rect } from "react-native-svg";

export function TableOutline({ width = 120 }: { width?: number }) {
  const height = width / 2;
  const r = width * 0.035;
  const inset = r + 2;
  const pockets = [
    [inset, inset],
    [width / 2, inset - 1],
    [width - inset, inset],
    [inset, height - inset],
    [width / 2, height - inset + 1],
    [width - inset, height - inset],
  ];
  return (
    <Svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden>
      <Rect x={1} y={1} width={width - 2} height={height - 2} rx={r * 2} fill="none" stroke={kit.color.edge} strokeWidth={2} />
      <Rect x={inset + r} y={inset + r} width={width - 2 * (inset + r)} height={height - 2 * (inset + r)} rx={2} fill="none" stroke={kit.color.line} strokeWidth={1.5} />
      {pockets.map(([cx, cy], i) => (
        <Circle key={i} cx={cx} cy={cy} r={r} fill={kit.color.raised} stroke={kit.color.edge} strokeWidth={1} />
      ))}
      <Circle cx={width * 0.7} cy={height / 2} r={r * 0.9} fill={kit.color.ballFace} />
    </Svg>
  );
}
