// /drills/new: write a drill of your own (X2). Needs a sign-in.
import { useRouter } from "expo-router";
import { Screen } from "@/components/screen";
import { Text } from "@/components/ui/text";
import { DrillEditor } from "@/components/drills/drill-editor";
import { SignInCard } from "@/components/drills/parts";
import { drillScreen } from "@/components/drills/logic";
import { useSession } from "@/lib/use-session";

export default function NewDrillScreen() {
  const router = useRouter();
  const session = useSession();
  return (
    <Screen>
      <Text variant="h1">New drill</Text>
      {session.status === "in" ? (
        <DrillEditor onSaved={(d) => router.replace(drillScreen(d.id))} onCancel={() => (router.canGoBack() ? router.back() : router.replace("/drills"))} />
      ) : (
        <SignInCard what="make your own drills" />
      )}
    </Screen>
  );
}
