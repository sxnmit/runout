// The finder's loading, empty and failed states, drawn the same way on every finder screen.
import { View } from "react-native";
import { ListCard, LoadingRows } from "@/components/pool/bits";
import { TableOutline } from "@/components/pool/table-outline";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Text } from "@/components/ui/text";

/** Grey shapes of two result rows in their list card (v1 look: no spinner, no word Loading). */
export function Loading({ label }: { label: string }) {
  return (
    <ListCard>
      <LoadingRows label={label} rows={2} />
    </ListCard>
  );
}

/** Nothing found: the table drawing, one line saying what is missing, then what to try. */
export function Empty({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <ListCard>
      <View className="items-center gap-3 px-4 py-6" aria-live="polite">
        <TableOutline width={112} />
        <Text role="heading" aria-level={3} className="text-center font-semibold text-subhead">
          {title}
        </Text>
        {children ? <View className="items-center gap-3">{children}</View> : null}
      </View>
    </ListCard>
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
