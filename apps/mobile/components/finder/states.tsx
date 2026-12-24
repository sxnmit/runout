// The finder's loading, empty and failed states, drawn the same way on every finder screen.
import { ActivityIndicator, View } from "react-native";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";

export function Loading({ label }: { label: string }) {
  return (
    <View className="items-center gap-3 py-8" accessible accessibilityLabel={label} role="progressbar">
      {/* The spinner takes the kit's text colour from its class via NativeWind. */}
      <ActivityIndicator className="text-muted-foreground" />
      <Text variant="muted">{label}</Text>
    </View>
  );
}

export function Empty({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      {children ? <CardContent className="gap-3">{children}</CardContent> : null}
    </Card>
  );
}

export function Problem({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <Card className="border-destructive">
      <CardContent className="gap-3">
        <Text role="alert">{message}</Text>
        {onRetry ? (
          <Button variant="outline" onPress={onRetry} className="self-start">
            <Text>Try again</Text>
          </Button>
        ) : null}
      </CardContent>
    </Card>
  );
}
