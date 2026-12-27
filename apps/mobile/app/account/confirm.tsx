import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { LinkRow } from "@/components/account/parts";
import { ResendConfirm } from "@/components/account/resend-confirm";
import { Screen } from "@/components/screen";
import { Text } from "@/components/ui/text";
import { ME_ROUTES } from "@/lib/account";

// /account/confirm (D-A11): for someone whose confirm email never came, found from Sign in.
// Sends a new confirm link with the same words whatever the email.
export default function ConfirmScreen() {
  return (
    <Screen>
      <Text variant="h1">Confirm your email</Text>
      <Card>
        <CardHeader>
          <CardTitle>Get a new confirm link</CardTitle>
          <CardDescription>Made an account but the confirm email never came? Type the email you signed up with. It can take a few minutes, so check your spam folder too.</CardDescription>
        </CardHeader>
        <CardContent className="gap-4">
          <ResendConfirm />
        </CardContent>
      </Card>
      <Card className="py-0">
        <LinkRow label="Back to sign in" href={ME_ROUTES.signIn} />
      </Card>
    </Screen>
  );
}
