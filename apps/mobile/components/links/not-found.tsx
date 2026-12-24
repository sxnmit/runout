// What a wrong or old link shows: what happened, in plain words, and a way home.
import { router } from "expo-router";
import { SearchX } from "lucide-react-native";
import { View } from "react-native";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";

export function NotFoundView({ title, body }: { title: string; body: string }) {
  return (
    <Screen className="flex-grow justify-center">
      <View className="items-center gap-3">
        <Icon as={SearchX} size={40} className="text-muted-foreground" />
        <Text variant="h1" className="text-center">
          {title}
        </Text>
        <Text variant="lead" className="text-center">
          {body}
        </Text>
      </View>
      <View className="gap-3">
        <Button size="lg" onPress={() => router.replace("/")}>
          <Text>Go to Home</Text>
        </Button>
        <Button variant="outline" size="lg" onPress={() => router.replace("/scan")}>
          <Text>Scan a code</Text>
        </Button>
      </View>
    </Screen>
  );
}
