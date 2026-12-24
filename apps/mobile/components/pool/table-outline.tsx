// The quiet table drawing (v1 look, "Imagery and logo"): a pool table's rails and six pockets.
// One drawing for the whole app: empty states draw it in the edge and line colours; the hall
// page's felt hero draws it in ink and fades it behind the hall's name (tone "ink").
// Decoration only, hidden from screen readers. Colours come from the kit (kit.json mirrors theme.css).
import kit from "@runout/ui/kit.json";
import Svg, { Circle, Rect } from "react-native-svg";

export function TableOutline({ width = 120, tone = "line" }: { width?: number; tone?: "line" | "ink" }) {
  const height = width / 2;
  const r = width * 0.035;
  const inset = r + 2;
  const ink = tone === "ink";
  const rail = ink ? kit.color.ink : kit.color.edge;
  const bed = ink ? kit.color.ink : kit.color.line;
  const pocket = ink ? kit.color.ink : kit.color.raised;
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
      <Rect x={1} y={1} width={width - 2} height={height - 2} rx={r * 2} fill="none" stroke={rail} strokeWidth={ink ? 3 : 2} />
      <Rect
        x={inset + r}
        y={inset + r}
        width={width - 2 * (inset + r)}
        height={height - 2 * (inset + r)}
        rx={2}
        fill="none"
        stroke={bed}
        strokeWidth={ink ? 3 : 1.5}
      />
      {pockets.map(([cx, cy], i) => (
        <Circle key={i} cx={cx} cy={cy} r={r} fill={pocket} stroke={rail} strokeWidth={1} />
      ))}
    </Svg>
  );
}
