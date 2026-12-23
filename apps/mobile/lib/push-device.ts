// The phone's real PushNative (lib/push.ts): expo-notifications for the ask, the token, the
// Android channel and taps. The only file that imports expo-notifications. The web build has
// no push here, so every call there answers "unavailable" and never touches the module.
// A token needs an EAS project id (app.json extra.eas.projectId, set once the Expo account
// exists) and a real device: without either, token() answers null and nothing is sent.
import { PUSH_CHANNEL_ID } from "@runout/api/push-contract";
import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import { Linking, Platform } from "react-native";
import { api } from "./api.ts";
import { deviceStore } from "./device-store.ts";
import { createPush, type PushNative, type PushPermission } from "./push.ts";
import { createSignupCodes } from "./signup-codes.ts";

const web = Platform.OS === "web";

function permissionOf(status: Notifications.NotificationPermissionsStatus): PushPermission {
  // iOS "provisional" delivers quietly to the notification centre: it still calls you.
  if (status.granted || status.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL) return "granted";
  if (status.status === "denied") return "denied";
  return "undetermined";
}

function projectId(): string | null {
  const fromConfig = (Constants.expoConfig?.extra as { eas?: { projectId?: unknown } } | undefined)?.eas?.projectId;
  const id = typeof fromConfig === "string" ? fromConfig : Constants.easConfig?.projectId;
  return typeof id === "string" && id ? id : null;
}

/** Only taps on the notification itself, not on an action button. */
const tapData = (response: Notifications.NotificationResponse): unknown =>
  response.actionIdentifier === Notifications.DEFAULT_ACTION_IDENTIFIER ? response.notification.request.content.data : null;

if (!web) {
  // A call that arrives while the app is open still shows as a banner with sound.
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
  });
}

export const pushNative: PushNative = {
  async permission() {
    if (web) return "unavailable";
    return permissionOf(await Notifications.getPermissionsAsync());
  },
  async request() {
    if (web) return "unavailable";
    return permissionOf(await Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowSound: true, allowBadge: false } }));
  },
  async token() {
    if (web) return null;
    const id = projectId();
    if (!id) return null;
    try {
      return (await Notifications.getExpoPushTokenAsync({ projectId: id })).data;
    } catch {
      // Simulators and builds without push set up can't get a token.
      return null;
    }
  },
  async setupChannel() {
    if (Platform.OS !== "android") return;
    await Notifications.setNotificationChannelAsync(PUSH_CHANNEL_ID, {
      name: "Table calls",
      description: "When your match is on a table, or you're off the waiting list.",
      importance: Notifications.AndroidImportance.HIGH,
      sound: "default",
    });
  },
  async openSettings() {
    await Linking.openSettings();
  },
  onTap(listener) {
    if (web) return () => undefined;
    const sub = Notifications.addNotificationResponseReceivedListener((response) => listener(tapData(response)));
    return () => sub.remove();
  },
  async firstTap() {
    if (web) return null;
    const response = await Notifications.getLastNotificationResponseAsync();
    if (!response) return null;
    // Cleared so a later reload doesn't open the same match again.
    await Notifications.clearLastNotificationResponseAsync().catch(() => undefined);
    return tapData(response);
  },
};

export const push = createPush({ native: pushNative, api, codes: createSignupCodes(deviceStore()), flags: deviceStore() });

/** PH2's hook, same signature as its no-op: fire and forget. */
export const afterRegister = (eventId: string): void => {
  void push.afterRegister(eventId);
};
