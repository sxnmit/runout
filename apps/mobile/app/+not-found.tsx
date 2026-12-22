import { Link } from "expo-router";
import { Screen } from "@/components/screen";
import { Text } from "@/components/ui/text";

export default function NotFound() {
  return (
    <Screen>
      <Text variant="h1">Page not found</Text>
      <Link href="/" className="text-primary text-body">
        Go to Home
      </Link>
    </Screen>
  );
}
