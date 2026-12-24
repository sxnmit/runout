// From React Native Reusables (MIT, github.com/founded-labs/react-native-reusables, registry/nativewind/components/ui,
// Dec 22, 2026), changed only to fit the design kit: kit type sizes and corners, no dark: or stock colours,
// 44 px tap targets, destructive text that passes contrast. More: README.md, "The mobile app".
import { Platform, TextInput } from "react-native";
import { cn } from "@/lib/utils";

function Input({ className, ...props }: React.ComponentProps<typeof TextInput> & React.RefAttributes<TextInput>) {
  return (
    <TextInput
      className={cn(
        "border-input bg-card text-foreground flex min-h-11 w-full min-w-0 flex-row items-center rounded-control border px-3 py-2 text-body",
        props.editable === false && cn("opacity-50", Platform.select({ web: "disabled:pointer-events-none disabled:cursor-not-allowed" })),
        Platform.select({
          web: cn(
            "placeholder:text-muted-foreground selection:bg-primary selection:text-primary-foreground outline-none transition-[color,box-shadow]",
            "focus-visible:border-ring focus-visible:ring-ring focus-visible:ring-2",
            "aria-invalid:border-destructive",
          ),
          native: "placeholder:text-muted-foreground",
        }),
        className,
      )}
      {...props}
    />
  );
}

export { Input };
