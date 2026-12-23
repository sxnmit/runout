// The event's links and QR codes (DMS2, journeys D1 and D2). Each link goes out through the
// phone's own share sheet (React Native's Share; the browser's share sheet or clipboard in the
// web build). The director link asks first, with DIRECTOR_WARNING, and never gets a QR code.
// The QR opens full screen with the event's name and a brightness hint.
import { Copy, QrCode as QrIcon, Share2, X } from "lucide-react-native";
import { useState } from "react";
import { Modal, Platform, Share, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  BRIGHTNESS_HINT,
  DIRECTOR_WARNING,
  QR_ITEMS,
  SHARE_ITEMS,
  shareContent,
  sharePayload,
  type EventLinks,
  type LinkName,
  type QrLinkName,
} from "@/components/director/share/links";
import { QrCode } from "@/components/director/share/qr-code";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";

type Outcome = "shared" | "copied" | "dismissed" | "failed";

/** The browser's share sheet and clipboard, in the web build only. */
type WebNavigator = { share?: (data: { title?: string; url?: string }) => Promise<void>; clipboard?: { writeText(text: string): Promise<void> } };
const webNavigator = (): WebNavigator | undefined => (Platform.OS === "web" ? (globalThis.navigator as WebNavigator | undefined) : undefined);

async function copyLink(url: string): Promise<Outcome> {
  const clipboard = webNavigator()?.clipboard;
  if (!clipboard) return "failed";
  try {
    await clipboard.writeText(url);
    return "copied";
  } catch {
    // The browser refused the clipboard (no permission): the caller says so.
    return "failed";
  }
}

async function openShareSheet(content: { title: string; message: string; url: string }): Promise<Outcome> {
  if (Platform.OS === "web") {
    const nav = webNavigator();
    if (!nav?.share) return copyLink(content.url);
    try {
      await nav.share({ title: content.title, url: content.url });
      return "shared";
    } catch (e) {
      return e instanceof Error && e.name === "AbortError" ? "dismissed" : copyLink(content.url);
    }
  }
  try {
    const result = await Share.share(sharePayload(Platform.OS, content), { dialogTitle: content.title, subject: content.title });
    return result.action === Share.dismissedAction ? "dismissed" : "shared";
  } catch {
    // No share sheet on this device: the caller says so.
    return "failed";
  }
}

const label = (name: LinkName) => SHARE_ITEMS.find((i) => i.name === name)?.label ?? "Link";

export function ShareLinks({ links, eventName }: { links: EventLinks; eventName: string }) {
  // The note shows in the card of the link it is about, next to the button that was tapped (QA F8).
  const [note, setNote] = useState<{ name: LinkName; text: string } | null>(null);
  const [askDirector, setAskDirector] = useState(false);
  const [qr, setQr] = useState<QrLinkName | null>(null);
  const canCopy = Boolean(webNavigator()?.clipboard);

  const tell = (name: LinkName, outcome: Outcome) => {
    if (outcome === "dismissed" || outcome === "shared") return setNote(null);
    if (outcome === "copied") return setNote({ name, text: name === "director" ? "Director link copied. Keep it private." : `${label(name)} link copied.` });
    // Only a public link is shown as text to copy by hand; the director link stays off the screen.
    setNote({ name, text: name === "director" ? "Couldn't open the share sheet on this phone." : `Couldn't open the share sheet. The link is ${links[name]}` });
  };
  const share = async (name: LinkName) => tell(name, await openShareSheet(shareContent(name, links, eventName)));
  const copy = async (name: LinkName) => tell(name, await copyLink(links[name]));

  return (
    <View className="gap-4">
      {SHARE_ITEMS.map((item) => (
        <Card key={item.name}>
          <CardHeader>
            <CardTitle>{item.label}</CardTitle>
            {/* While the director link asks first, its warning shows once, in the question (QA F8). */}
            {item.name === "director" && askDirector ? null : <CardDescription>{item.hint}</CardDescription>}
          </CardHeader>
          <CardContent className="gap-3">
            {item.name === "director" && askDirector ? (
              <View className="gap-3" role="alert">
                <Text className="font-semibold">Share the director link?</Text>
                <Text variant="muted">{DIRECTOR_WARNING}</Text>
                <View className="flex-row flex-wrap gap-3">
                  <Button
                    onPress={() => {
                      setAskDirector(false);
                      void share("director");
                    }}
                  >
                    <Text>Share it</Text>
                  </Button>
                  {canCopy ? (
                    <Button
                      variant="outline"
                      onPress={() => {
                        setAskDirector(false);
                        void copy("director");
                      }}
                    >
                      <Text>Copy it</Text>
                    </Button>
                  ) : null}
                  <Button variant="ghost" onPress={() => setAskDirector(false)}>
                    <Text>Keep it private</Text>
                  </Button>
                </View>
              </View>
            ) : (
              <View className="flex-row flex-wrap gap-3">
                <Button variant={item.name === "director" ? "outline" : "default"} onPress={() => (item.name === "director" ? setAskDirector(true) : void share(item.name))}>
                  <Icon as={Share2} size={18} />
                  <Text>{item.button}</Text>
                </Button>
                {canCopy && item.name !== "director" ? (
                  <Button variant="outline" onPress={() => void copy(item.name)} aria-label={`Copy the ${item.label.toLowerCase()} link`}>
                    <Icon as={Copy} size={18} />
                    <Text>Copy</Text>
                  </Button>
                ) : null}
              </View>
            )}
            {note?.name === item.name ? (
              <Text role="status" aria-live="polite" className="text-small" selectable>
                {note.text}
              </Text>
            ) : null}
          </CardContent>
        </Card>
      ))}

      <Card>
        <CardHeader>
          <CardTitle>QR codes</CardTitle>
          <CardDescription>Show a code on this phone for players to scan with their camera.</CardDescription>
        </CardHeader>
        <CardContent className="flex-row flex-wrap gap-3">
          {QR_ITEMS.map((item) => (
            <Button key={item.name} variant="outline" onPress={() => setQr(item.name)}>
              <Icon as={QrIcon} size={18} />
              <Text>{item.label}</Text>
            </Button>
          ))}
        </CardContent>
      </Card>

      <QrSheet which={qr} links={links} eventName={eventName} onClose={() => setQr(null)} />
    </View>
  );
}

/** The QR code full screen, as big as the phone allows, with the event's name and a big Close. */
function QrSheet({ which, links, eventName, onClose }: { which: QrLinkName | null; links: EventLinks; eventName: string; onClose: () => void }) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const item = QR_ITEMS.find((i) => i.name === which);
  // Room for the name above and the hints and Close below.
  const size = Math.max(160, Math.min(width - 48, height - insets.top - insets.bottom - 320, 520));
  return (
    <Modal visible={item !== undefined} animationType="fade" onRequestClose={onClose} presentationStyle="fullScreen" statusBarTranslucent>
      {item ? (
        <View className="flex-1 items-center justify-center gap-5 bg-background px-6" style={{ paddingTop: insets.top + 16, paddingBottom: insets.bottom + 16 }}>
          <View className="items-center gap-1">
            <Text variant="h1" className="text-center" numberOfLines={2}>
              {eventName || "Runout event"}
            </Text>
            <Text className="text-center font-semibold">{item.scanHint}</Text>
          </View>
          <QrCode link={links[item.name]} label={`${item.label} for ${eventName || "this event"}`} size={size} />
          <Text variant="muted" className="text-center" selectable>
            {links[item.name].replace(/^https:\/\//, "")}
          </Text>
          <Text variant="caption" className="text-center">
            {BRIGHTNESS_HINT}
          </Text>
          <Button size="lg" className="w-full max-w-sm" onPress={onClose} aria-label="Close the QR code">
            <Icon as={X} size={20} />
            <Text>Close</Text>
          </Button>
        </View>
      ) : null}
    </Modal>
  );
}
