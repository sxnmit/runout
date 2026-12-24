// From React Native Reusables (MIT, github.com/founded-labs/react-native-reusables, registry/nativewind/components/ui,
// Dec 22, 2026), changed only to fit the design kit: kit type sizes and corners, no dark: or stock colours,
// 44 px tap targets, destructive text that passes contrast. More: README.md, "The mobile app".
import { View } from "react-native";
import { Text, TextClassContext } from "@/components/ui/text";
import { cn } from "@/lib/utils";

type ViewProps = React.ComponentProps<typeof View> & React.RefAttributes<View>;
type TextProps = React.ComponentProps<typeof Text>;

function Card({ className, ...props }: ViewProps) {
  return (
    <TextClassContext.Provider value="text-card-foreground">
      <View className={cn("bg-card border-border flex flex-col gap-4 rounded-box border py-4", className)} {...props} />
    </TextClassContext.Provider>
  );
}

function CardHeader({ className, ...props }: ViewProps) {
  return <View className={cn("flex flex-col gap-1 px-4", className)} {...props} />;
}

function CardTitle({ className, ...props }: TextProps) {
  return <Text role="heading" aria-level={3} className={cn("font-semibold text-subhead", className)} {...props} />;
}

function CardDescription({ className, ...props }: TextProps) {
  return <Text className={cn("text-muted-foreground text-small", className)} {...props} />;
}

function CardContent({ className, ...props }: ViewProps) {
  return <View className={cn("px-4", className)} {...props} />;
}

function CardFooter({ className, ...props }: ViewProps) {
  return <View className={cn("flex flex-row items-center gap-2 px-4", className)} {...props} />;
}

export { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle };
