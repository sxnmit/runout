// /drills/open: paste a shared drill's link to open it in the app (X2).
import { useRouter } from "expo-router";
import { useState } from "react";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { Field } from "@/components/drills/parts";
import { shareTokenFrom } from "@/components/drills/logic";

export default function OpenSharedScreen() {
  const router = useRouter();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | undefined>();
  const open = () => {
    const token = shareTokenFrom(text);
    if (!token) return setError("That isn't a Runout drill link. It looks like https://runout-dev.vercel.app/practice/shared/...");
    router.push(`/drills/shared/${token}`);
  };
  return (
    <Screen>
      <Text variant="h1">Open a shared drill</Text>
      <Field
        label="Drill link"
        value={text}
        onChangeText={(t) => {
          setText(t);
          setError(undefined);
        }}
        autoCapitalize="none"
        autoCorrect={false}
        onSubmitEditing={open}
        error={error}
      />
      <Button onPress={open}>
        <Text>Open</Text>
      </Button>
    </Screen>
  );
}
