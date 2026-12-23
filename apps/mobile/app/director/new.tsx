// Create a lives event on the phone (DMS2, journey D1). Lives is the only format the phone runs
// (F-7); the event has no game type field until Sunny decides one (F-2).
import { View } from "react-native";
import { CreateEventForm } from "@/components/director/create/create-form";
import { Screen } from "@/components/screen";
import { Text } from "@/components/ui/text";

export default function NewEvent() {
  return (
    <Screen>
      <View className="gap-1">
        <Text variant="h1">New event</Text>
        <Text variant="muted">A lives tournament. It&apos;s kept on this phone and goes online as soon as there&apos;s a connection.</Text>
      </View>
      <CreateEventForm />
    </Screen>
  );
}
