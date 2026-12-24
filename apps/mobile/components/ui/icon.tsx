// From React Native Reusables (MIT, github.com/founded-labs/react-native-reusables, registry/nativewind/components/ui,
// Dec 22, 2026), changed only to fit the design kit: kit type sizes and corners, no dark: or stock colours,
// 44 px tap targets, destructive text that passes contrast. More: README.md, "The mobile app".
import type { LucideIcon, LucideProps } from "lucide-react-native";
import { cssInterop } from "nativewind";
import * as React from "react";
import { TextClassContext } from "@/components/ui/text";
import { cn } from "@/lib/utils";

type IconProps = LucideProps & { as: LucideIcon } & React.RefAttributes<LucideIcon>;

function IconImpl({ as: IconComponent, ...props }: IconProps) {
  return <IconComponent {...props} />;
}

// className="text-primary" sets the icon's colour and size-6 its size, so icons take kit
// colours by class like text does.
cssInterop(IconImpl, { className: { target: "style", nativeStyleToProp: { height: "size", width: "size" } } });

/** A Lucide icon with NativeWind className support (React Native Reusables' Icon). */
function Icon({ as: IconComponent, className, size = 20, ...props }: IconProps) {
  const textClass = React.useContext(TextClassContext);
  return <IconImpl as={IconComponent} className={cn("text-foreground", textClass, className)} size={size} {...props} />;
}

export { Icon };
