import test from "node:test";
import assert from "node:assert/strict";
import { decideDatabase, type DatabaseConfig } from "../lib/database.ts";

const LIVE = "https://liveref.supabase.co";
const TEST = "https://testref.supabase.co";
const base: DatabaseConfig = { url: LIVE, anon: "key", deployment: "production", productionUrl: LIVE };
const decide = (over: Partial<DatabaseConfig>) => decideDatabase({ ...base, ...over });

test("the production site uses the live database", () => {
  assert.deepEqual(decide({}), { status: "production" });
  assert.deepEqual(decide({ productionUrl: undefined }), { status: "production" });
});

test("a preview with its own database uses it", () => {
  assert.deepEqual(decide({ deployment: "preview", url: TEST }), { status: "test" });
});

test("local development with the test database uses it, and with none it stays on the device", () => {
  assert.deepEqual(decide({ deployment: undefined, url: TEST }), { status: "test" });
  assert.deepEqual(decide({ deployment: undefined, url: undefined, anon: undefined }), { status: "off" });
});

test("unset or blank variables mean device-only, whatever the environment", () => {
  for (const deployment of ["production", "preview", "development", undefined]) {
    assert.deepEqual(decide({ deployment, url: undefined }), { status: "off" });
    assert.deepEqual(decide({ deployment, anon: undefined }), { status: "off" });
    assert.deepEqual(decide({ deployment, url: "  ", anon: "" }), { status: "off" });
  }
});

test("a preview or local build pointed at the live database is refused", () => {
  for (const deployment of ["preview", "development", undefined, "", "Production"]) {
    const result = decide({ deployment });
    assert.equal(result.status, "blocked");
    assert.match(result.status === "blocked" ? result.message : "", /live database/);
  }
});

test("the live database is recognised however the address is written", () => {
  for (const url of ["https://LIVEREF.supabase.co", "https://liveref.supabase.co/", "  https://liveref.supabase.co/rest/v1 "]) {
    assert.equal(decide({ deployment: "preview", url }).status, "blocked", url);
  }
  assert.equal(decide({ deployment: "preview", url: "liveref.supabase.co" }).status, "blocked");
});

test("a project that only looks similar to the live one is not blocked", () => {
  assert.equal(decide({ deployment: "preview", url: "https://liveref2.supabase.co" }).status, "test");
  assert.equal(decide({ deployment: "preview", url: "https://xliveref.supabase.co" }).status, "test");
});

test("a non-production build that cannot tell which database is live is refused", () => {
  for (const productionUrl of [undefined, "", "   "]) {
    const result = decide({ deployment: "preview", url: TEST, productionUrl });
    assert.equal(result.status, "blocked");
    assert.match(result.status === "blocked" ? result.message : "", /NEXT_PUBLIC_PRODUCTION_SUPABASE_URL/);
  }
});
