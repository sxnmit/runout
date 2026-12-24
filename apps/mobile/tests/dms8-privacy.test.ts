// DMS8 test-first (tests/dms8-contract.md), P: captains' phones and emails, and players'
// sign-up details, stay where they belong. Only lib/team-signup-server.ts names the team sign-up
// database functions; the team sign-up and check-in files keep nothing on the phone, log
// nothing, report nothing to Sentry and never share or copy a contact; check-in never touches one.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
function files(dir: string): string[] {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []));
}
const rel = (f: string) => f.slice(here.length + 1);
const appFiles = () => ["app", "components", "lib"].flatMap((d) => files(join(here, d)));
const read = (path: string) => (existsSync(join(here, path)) ? readFileSync(join(here, path), "utf8") : "");

/** The files DMS8 adds that hold team sign-up details (a captain's phone and email). */
const TEAM_SIGNUP_FILES = [
  "lib/team-signup-server.ts",
  "lib/team-signup.ts",
  "lib/use-team-signup-info.ts",
  "lib/director/team-signups.ts",
  "lib/director/use-team-signups.ts",
  "app/director/team/[id]/signups.tsx",
  "components/director/team/team-signups-context.tsx",
  "components/director/team/request-card.tsx",
  "components/live/team-page.tsx",
  "components/live/team-join-form.tsx",
];
const CHECK_IN_FILES = ["lib/director/check-in.ts", "components/director/signups/check-in.tsx"];

test("P: only lib/team-signup-server.ts names the five team sign-up database functions", () => {
  const users = appFiles().filter((f) => /\b(team_signup_info|register_team|set_team_signup|load_team_requests|set_team_request_status)\b/.test(readFileSync(f, "utf8")));
  assert.deepEqual(users.map(rel), ["lib/team-signup-server.ts"]);
});

test("P: the team sign-up calls use no Supabase client and no @runout/api database action (lint's architecture rule)", () => {
  const text = read("lib/team-signup-server.ts");
  assert.ok(text.length > 0);
  assert.doesNotMatch(text, /@supabase\/|from "@runout\/api"|authClient\(/);
  assert.match(text, /\/rest\/v1\/rpc\//);
  assert.doesNotMatch(text, /notBuilt\(/, "built, not the test-first stub");
});

test("P: every DMS8 file that holds sign-up details exists, and none stores, logs, reports to Sentry, shares or copies", () => {
  const found: string[] = [];
  for (const name of [...TEAM_SIGNUP_FILES, ...CHECK_IN_FILES]) {
    const text = read(name);
    if (!text) {
      found.push(`${name}: missing`);
      continue;
    }
    if (/\bsetItem(Async)?\(|\bCopyStore\b|deviceStore|expo-secure-store|expo-file-system|AsyncStorage|\blocalStorage\b|\.store\.save\(|copyStore\(/.test(text)) found.push(`${name}: device storage`);
    if (/\bconsole\.\w+\(/.test(text)) found.push(`${name}: console`);
    if (/@sentry\/|addBreadcrumb|captureException|captureMessage/.test(text)) found.push(`${name}: Sentry`);
    if (/expo-sharing|expo-clipboard|\bClipboard\b|\bShare\.share\(|from "react-native"[^;]*\bShare\b/.test(text)) found.push(`${name}: share or clipboard`);
  }
  assert.deepEqual(found, []);
});

test("P: check-in shows the name, rating and lives only: its files never touch a phone, email or Fargo ID", () => {
  const found = CHECK_IN_FILES.filter((name) => /\.phone\b|\.email\b|\bfargoId\b|\bcontactLine\b/.test(read(name)));
  assert.deepEqual(found, []);
  assert.ok(read("components/director/signups/check-in.tsx").length > 0, "the check-in view exists");
});

test("P: outside the director's sign-up files, no player screen shows a captain's contact", () => {
  const playerFiles = ["components/live/team-page.tsx"];
  for (const name of playerFiles) {
    const text = read(name);
    assert.ok(text.length > 0, `${name} exists`);
    assert.doesNotMatch(text, /contactLine|\.contact\b|\.phone\b|\.email\b|captainPhone/, name);
  }
});
