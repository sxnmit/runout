// A QR code for one public link, drawn with react-native-svg (already in the app through the
// icon kit). Dark modules on a light ground taken from the kit's tokens (text-background on
// bg-foreground), with the standard's quiet zone, because scanners expect dark on light even
// on the dark theme. Only public links reach it (QrLinkName): never the director link.
import { cssInterop } from "nativewind";
import { useMemo } from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";
import Svg, { Path } from "react-native-svg";
import { drawQr } from "@/components/director/share/qr";

type ModulesProps = { path: string; side: number; size: number; color?: string; className?: string; style?: StyleProp<ViewStyle> };

function Modules({ path, side, size, color }: ModulesProps) {
  return (
    <Svg viewBox={`0 0 ${side} ${side}`} width={size} height={size}>
      <Path d={path} fill={color ?? "currentColor"} />
    </Svg>
  );
}

// className="text-background" gives the modules the kit's dark ground colour, as Icon takes its colour.
cssInterop(Modules, { className: { target: "style", nativeStyleToProp: { color: true } } });

/** `link` is the public address the code opens; `label` is what a screen reader hears. */
export function QrCode({ link, label, size }: { link: string; label: string; size: number }) {
  const qr = useMemo(() => drawQr(link), [link]);
  return (
    <View className="self-center rounded-box bg-foreground" role="img" aria-label={label} accessible>
      <Modules path={qr.path} side={qr.side} size={size} className="text-background" />
    </View>
  );
}
