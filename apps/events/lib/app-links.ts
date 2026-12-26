// The two files that let the phone app open this site's links (iOS universal links,
// Android app links): /.well-known/apple-app-site-association and
// /.well-known/assetlinks.json. They name the app that may open which paths.
// apps/mobile/tests/links.test.ts checks these paths and ids against the phone app's
// lib/links.ts and app.json, so the two apps can't drift apart.

/**
 * The app ids. TODO(Sunny): these come from the Apple Developer and Google Play accounts.
 * The team ID is on developer.apple.com under Membership. The fingerprint is the SHA-256 of
 * the Android signing certificate (EAS: `eas credentials`, or Play Console > App signing).
 * The bundle id and package name are placeholders until the store listings are made, and
 * must match apps/mobile/app.json. While a value is null its file lists no app, so no phone
 * opens these links in the app and they keep opening in the browser.
 */
export const APPLE_TEAM_ID: string | null = null;
export const IOS_BUNDLE_ID = "com.runout.app";
export const ANDROID_PACKAGE = "com.runout.app";
export const ANDROID_CERT_SHA256: string | null = null;

/** The paths the app opens. Same list as LINK_PATHS in apps/mobile/lib/links.ts. */
// A league page is only /leagues/ and one id (? is any one character), so /leagues/new and an
// operator's /leagues/<id>/manage keep opening in the browser.
export const APP_LINK_PATHS = ["/live/*", "/join/*", "/leagues/team/join", "/account/reset", "/practice/shared/*", "/leagues/????????-????-????-????-????????????", "/venue-invite"] as const;

export function appleAppSiteAssociation(teamId: string | null = APPLE_TEAM_ID) {
  return {
    applinks: {
      details: teamId
        ? [{ appIDs: [`${teamId}.${IOS_BUNDLE_ID}`], components: APP_LINK_PATHS.map((path) => ({ "/": path })) }]
        : [],
    },
  };
}

export function assetLinks(fingerprint: string | null = ANDROID_CERT_SHA256) {
  return fingerprint
    ? [
        {
          relation: ["delegate_permission/common.handle_all_urls"],
          target: { namespace: "android_app", package_name: ANDROID_PACKAGE, sha256_cert_fingerprints: [fingerprint] },
        },
      ]
    : [];
}
