// The phone app's Supabase Auth client, for signing in only. It never reads or writes a table:
// data goes through @runout/api/client and the server routes, like the web app (lint enforces
// it, eslint.config.mjs). Same project and names as apps/events/lib/auth.ts, with the session
// in the device's secure store (lib/session-store.ts) on iOS and Android and in the browser's
// storage on the web build. One exception, as the web's deleteCloud: DMS6's delete_event call
// (lib/director/device.ts deleteRpc), until delete has an /api/v1 route.

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import * as SecureStore from "expo-secure-store";
import { AppState, Platform } from "react-native";
import { setTokenSource } from "./api.ts";
import { configFromEnv } from "./public-event.ts";
import { chunkedStorage } from "./session-store.ts";

const config = configFromEnv();
let client: SupabaseClient | null = null;

/** Whether this build can sign people in at all (EXPO_PUBLIC_SUPABASE_URL and _ANON_KEY are set). */
export const authEnabled = config !== null;

/** The app's Supabase Auth client with a saved session. Null without a project. */
export function authClient(): SupabaseClient | null {
  if (!config) return null;
  if (!client) {
    const web = Platform.OS === "web";
    client = createClient(config.url, config.key, {
      auth: {
        storage: web ? undefined : chunkedStorage(SecureStore),
        storageKey: "runout:auth",
        persistSession: true,
        autoRefreshToken: true,
        // Only the web build gets sign-in links in its address; the phone opens them as app links.
        detectSessionInUrl: web,
      },
    });
    if (!web) {
      // Supabase's React Native guide: refresh the token only while the app is in front.
      AppState.addEventListener("change", (state) => {
        if (state === "active") client?.auth.startAutoRefresh();
        else client?.auth.stopAutoRefresh();
      });
    }
  }
  return client;
}

// lib/api.ts sends this token with its calls. getSession refreshes an expired one first.
setTokenSource(async () => {
  const c = authClient();
  if (!c) return null;
  const { data } = await c.auth.getSession();
  return data.session?.access_token ?? null;
});
