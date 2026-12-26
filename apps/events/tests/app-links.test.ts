import { test } from "node:test";
import assert from "node:assert/strict";
import { appleAppSiteAssociation, assetLinks, IOS_BUNDLE_ID } from "../lib/app-links.ts";

test("without the app ids, the files list no app, so links keep opening in the browser", () => {
  assert.deepEqual(appleAppSiteAssociation(null), { applinks: { details: [] } });
  assert.deepEqual(assetLinks(null), []);
});

test("with the app ids, iOS and Android get the app and its paths", () => {
  const ios = appleAppSiteAssociation("ABCDE12345");
  assert.deepEqual(ios.applinks.details[0].appIDs, [`ABCDE12345.${IOS_BUNDLE_ID}`]);
  assert.deepEqual(
    ios.applinks.details[0].components.map((c) => c["/"]),
    ["/live/*", "/join/*", "/leagues/team/join", "/account/reset", "/practice/shared/*", "/leagues/????????-????-????-????-????????????", "/venue-invite"],
  );
  const android = assetLinks("AA:BB");
  assert.equal(android[0].target.namespace, "android_app");
  assert.deepEqual(android[0].target.sha256_cert_fingerprints, ["AA:BB"]);
  assert.deepEqual(android[0].relation, ["delegate_permission/common.handle_all_urls"]);
});
