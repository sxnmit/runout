// device-keys.ts: a device key is looked up only when it has a device key's shape, and stands
// for whatever the lookup answers in that scope; any other key is checked as its own hash.

import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { isDeviceKey, type DirectorKey } from "@runout/domain/access";
import { newDeviceKey, presentedHash } from "../src/server/device-keys.ts";
import { presentedHashWith } from "../src/server/device-keys.ts";

const sha = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

test("new device keys have the shape, are random and pass as director keys", () => {
  const a = newDeviceKey();
  const b = newDeviceKey();
  assert.ok(isDeviceKey(a) && isDeviceKey(b));
  assert.notEqual(a, b);
  assert.equal(a.length, 47);
  assert.ok(!isDeviceKey("rk1_short") && !isDeviceKey(`rk1_${"A".repeat(42)}!`) && !isDeviceKey(`xx1_${"A".repeat(43)}`));
});

test("presentedHash asks the store only for device keys, in the request's scope", async () => {
  const asked: unknown[] = [];
  const store = {
    access: {
      resolve: async (hash: string, scope: unknown) => {
        asked.push([hash, scope]);
        return hash === sha(DEVICE) ? "stored-hash" : null;
      },
    },
  } as unknown as Parameters<typeof presentedHash>[0];
  const DEVICE = newDeviceKey();
  const OTHER = newDeviceKey();
  const plain = "an-ordinary-director-key-0123" as DirectorKey;
  assert.equal(await presentedHash(store, plain, { event: "ev1abc" }), sha(plain));
  assert.deepEqual(asked, [], "no lookup for an ordinary key");
  assert.equal(await presentedHash(store, DEVICE, { event: "ev1abc" }), "stored-hash");
  assert.equal(await presentedHash(store, OTHER, { league: "x" }), sha(OTHER), "a device key that stands for nothing here is its own hash");
  assert.deepEqual(asked, [[sha(DEVICE), { event: "ev1abc" }], [sha(OTHER), { league: "x" }]]);
  assert.equal(await presentedHash({}, DEVICE, { event: "ev1abc" }), sha(DEVICE), "no access store: its own hash");
  assert.equal(await presentedHashWith(async () => "stored", DEVICE, "ev1abc"), "stored");
  assert.equal(await presentedHashWith(async () => "stored", plain, "ev1abc"), sha(plain));
  assert.equal(await presentedHashWith(undefined, DEVICE, "ev1abc"), sha(DEVICE));
});
