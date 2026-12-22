import { router } from "expo-router";
import { useState } from "react";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { appPath } from "@/lib/links";
import { eventIdFrom } from "@/lib/standings";

// Placeholder for the events list. Today it opens one event's live standings.
export default function Events() {
  const [input, setInput] = useState("");
  const open = () => {
    const path = appPath(input) ?? (eventIdFrom(input) ? `/live/${encodeURIComponent(eventIdFrom(input))}` : null);
    if (path) router.push(path as never);
  };
  return (
    <Screen>
      <Text variant="h1">Events</Text>
      <Card>
        <CardHeader>
          <CardTitle>Open an event</CardTitle>
          <CardDescription>Paste a live link or type the event id.</CardDescription>
        </CardHeader>
        <CardContent className="gap-3">
          <Input
            accessibilityLabel="Event id or live link"
            placeholder="Event id or live link"
            autoCapitalize="none"
            autoCorrect={false}
            value={input}
            onChangeText={setInput}
            onSubmitEditing={open}
            returnKeyType="go"
          />
          <Button onPress={open} disabled={!input.trim()}>
            <Text>Open</Text>
          </Button>
        </CardContent>
      </Card>
    </Screen>
  );
}
