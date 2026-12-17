// Checks that came from review findings and lessons (docs/process/checks-from-lessons.md).
// A correction that keeps coming back becomes a check here or in an ESLint config, so the
// local gate fails on it instead of a reviewer having to spot it again.
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (path) => readFileSync(join(ROOT, path), "utf8");

// ---------------------------------------------------------------------------------------
// Migrations

const MIGRATIONS = "packages/db/supabase/migrations";
const migrationFiles = () => readdirSync(join(ROOT, MIGRATIONS)).filter((f) => f.endsWith(".sql")).sort();

/** Every function a migration creates, with its header (arguments and options) and body. */
export function functionsIn(sql) {
  const out = [];
  const re = /create\s+(?:or\s+replace\s+)?function\s+([\w."]+)\s*\(([\s\S]*?)(\$\w*\$)([\s\S]*?)\3([^;]*);/gi;
  for (const m of sql.matchAll(re)) {
    const header = `${m[2]} ${m[5]}`;
    out.push({ name: m[1].replaceAll('"', ""), header, definer: /\bsecurity\s+definer\b/i.test(header) });
  }
  return out;
}

const searchPath = (header) => header.match(/\bset\s+search_path\s*(?:=|to)\s*([^\n]*?)(?:\s+(?:as|language|volatile|stable|immutable|security|set|returns)\b|$)/i)?.[1]?.trim();

// ALLOWLIST, to be emptied by issue #126: these migrations are applied
// and can't be edited (AGENTS.md: only add statements). They hold the old public functions the
// apps call straight from the browser (save_tournament, register_player, sign_up and the rest),
// which rely on Supabase's default grants and use `set search_path = public`. A later
// migration can re-pin them to '' (every name written in full) and the logic migration slices
// retire them; until then they skip the search_path and revoke checks.
const LEGACY_MIGRATIONS = new Set([
  "0001_tournaments.sql",
  "0002_signups.sql",
  "0003_save_rows.sql",
  "0010_event_lifecycle.sql",
  "0011_signup_codes.sql",
]);

test("migrations: every file has its own number (decision 0003)", () => {
  const seen = new Map();
  for (const f of migrationFiles()) {
    const n = f.match(/^(\d{4})_/)?.[1];
    assert.ok(n, `${f}: name it NNNN_what.sql`);
    assert.ok(!seen.has(n), `${f} and ${seen.get(n)} share number ${n}; take the next free one`);
    seen.set(n, f);
  }
});

test("migrations: security definer functions pin search_path to '' (Reviewer, #77 #137 #229)", () => {
  const problems = [];
  for (const f of migrationFiles()) {
    for (const fn of functionsIn(read(`${MIGRATIONS}/${f}`)).filter((x) => x.definer)) {
      const path = searchPath(fn.header);
      if (!path) problems.push(`${f}: ${fn.name} is security definer with no 'set search_path'`);
      else if (path !== "''" && !(LEGACY_MIGRATIONS.has(f) && path === "public"))
        problems.push(`${f}: ${fn.name} sets search_path = ${path}; use '' and write every name in full`);
    }
  }
  assert.deepEqual(problems, []);
});

test("migrations: new security definer functions revoke execute by name (Reviewer, #137 #229)", () => {
  // Supabase's default privileges grant anon and authenticated execute on new functions
  // directly, so revoking from public alone leaves them able to call it (NOTES, #229).
  const problems = [];
  for (const f of migrationFiles().filter((x) => !LEGACY_MIGRATIONS.has(x))) {
    const sql = read(`${MIGRATIONS}/${f}`);
    for (const fn of functionsIn(sql).filter((x) => x.definer)) {
      const name = fn.name.replace(/[.]/g, "\\.");
      const revokes = [...sql.matchAll(new RegExp(`revoke\\s+(?:all|execute)[^;]*?on\\s+function\\s+${name}\\s*\\([^;]*\\bfrom\\b([^;]*)`, "gi"))];
      const grants = [...sql.matchAll(new RegExp(`grant\\s+(?:all|execute)[^;]*?on\\s+function\\s+${name}\\s*\\([^;]*\\bto\\b([^;]*)`, "gi"))];
      const roles = (list) => new Set(list.flatMap((m) => m[1].split(",").map((r) => r.trim().toLowerCase())));
      const revoked = roles(revokes);
      const granted = roles(grants);
      // Each default caller is either revoked by name or granted on purpose in the same file.
      const left = ["public", "anon", "authenticated"].filter((r) => !revoked.has(r) && !granted.has(r));
      if (left.length) problems.push(`${f}: ${fn.name} is security definer; revoke execute from ${left.join(", ")} by name (or grant it on purpose)`);
    }
  }
  assert.deepEqual(problems, []);
});

test("functionsIn and searchPath read the shapes the migrations use", () => {
  const [a, b] = functionsIn(`create or replace function public.f(x uuid) returns void
language plpgsql security definer set search_path = '' as $$ begin perform 1; end $$;
create function g() returns int language sql as $body$ select 1 $body$;`);
  assert.equal(a.name, "public.f");
  assert.equal(a.definer, true);
  assert.equal(searchPath(a.header), "''");
  assert.equal(b.definer, false);
  assert.equal(searchPath("returns void security definer set search_path = public as"), "public");
  assert.equal(searchPath("returns void language sql"), undefined);
});

// ---------------------------------------------------------------------------------------
// Decision records

test("decisions: numbers are unique and each record has its index row (Reviewer, #266 #270 #276)", () => {
  const dir = "docs/decisions";
  const index = read(`${dir}/README.md`);
  const seen = new Map();
  const missing = [];
  for (const f of readdirSync(join(ROOT, dir)).filter((x) => /^\d{4}-.*\.md$/.test(x) && !x.startsWith("0000-"))) {
    const n = f.slice(0, 4);
    assert.ok(!seen.has(n), `${f} and ${seen.get(n)} share number ${n}; renumber the newer one`);
    seen.set(n, f);
    if (!index.includes(`](${f})`)) missing.push(f);
  }
  assert.deepEqual(missing, [], "add a row to the Index table in docs/decisions/README.md for each");
});

// ---------------------------------------------------------------------------------------
// Server-only entries

/** The files a module imports: relative paths and @runout/<pkg>/<export>, resolved to source files. */
function importsOf(file) {
  const src = readFileSync(file, "utf8");
  const out = [];
  for (const m of src.matchAll(/(?:^|\n)\s*(?:import|export)\s+(?!type\b)(?:[^"';]*?\sfrom\s+)?["']([^"']+)["']/g)) {
    const spec = m[1];
    if (spec.startsWith(".")) out.push(resolve(dirname(file), spec));
    else if (spec.startsWith("@runout/")) {
      const [, pkg, ...rest] = spec.split("/");
      const exportsMap = JSON.parse(read(`packages/${pkg}/package.json`)).exports ?? {};
      const target = exportsMap[rest.length ? `./${rest.join("/")}` : "."];
      if (typeof target === "string") out.push(join(ROOT, "packages", pkg, target));
    } else out.push(spec);
  }
  return out;
}

function reaches(entry, wanted) {
  const seen = new Set();
  const stack = [entry];
  while (stack.length) {
    const file = stack.pop();
    if (file === wanted) return true;
    if (seen.has(file) || !file.startsWith("/") || !existsSync(file)) continue;
    seen.add(file);
    stack.push(...importsOf(file));
  }
  return false;
}

test("every package's ./server export loads server-only, so a browser build refuses it (Reviewer, #189)", () => {
  // ESLint refuses a direct import in client code; server-only also stops one that comes in
  // through another module.
  const entries = [];
  for (const pkg of readdirSync(join(ROOT, "packages"))) {
    const manifest = join(ROOT, "packages", pkg, "package.json");
    if (!existsSync(manifest)) continue;
    const target = JSON.parse(readFileSync(manifest, "utf8")).exports?.["./server"];
    if (typeof target === "string") entries.push(join(ROOT, "packages", pkg, target));
  }
  assert.ok(entries.length >= 2, "expected @runout/api/server and @runout/db/server");
  assert.deepEqual(
    entries.filter((e) => !reaches(e, "server-only")).map((e) => e.slice(ROOT.length + 1)),
    [],
  );
});

// ---------------------------------------------------------------------------------------
// The ESLint checks are live: lint a probe file in each app and package and expect errors.
// This fails if someone drops a rule from a config, not only when code breaks one.

const { ESLint } = await import("eslint");

// Typed lint (lib/ and the domain) only reads files that exist, so probes borrow a real
// file's path; lintText lints the probe text, never the file on disk.
async function lintProbe(cwd, filePath, code) {
  const eslint = new ESLint({ cwd: join(ROOT, cwd) });
  const [result] = await eslint.lintText(code, { filePath: join(ROOT, cwd, filePath) });
  return result.messages.map((m) => `${m.ruleId}:${m.line}`);
}

const DATA_PROBE = `import { createClient } from "@supabase/supabase-js";
import { saveEvent } from "@runout/api";
import { storeFromEnv } from "@runout/db/server";
import { handle } from "@runout/api/server";
import { start } from "../packages/domain/src/engine";
export const all = [createClient, saveEvent, storeFromEnv, handle, start];
`;

for (const [app, file] of [
  ["apps/events", "components/probe.tsx"],
  ["apps/events", "lib/adopt.ts"],
  ["apps/events", "app/probe/page.tsx"],
  ["apps/venue", "components/probe.tsx"],
  ["apps/mobile", "lib/probe.ts"],
]) {
  test(`architecture: ${app}/${file} may not reach Supabase, the database or server code directly`, { timeout: 120_000 }, async () => {
    const found = await lintProbe(app, file, DATA_PROBE);
    assert.deepEqual(found, [1, 2, 3, 4, 5].map((line) => `no-restricted-imports:${line}`));
  });
}

test("architecture: server routes may use server code", { timeout: 120_000 }, async () => {
  assert.deepEqual(await lintProbe("apps/events", "app/api/v1/probe/route.ts", `import { handle } from "@runout/api/server";\nexport const h = handle;\n`), []);
});

test("events and venue: no live region mounted with its text, no silent empty catch", { timeout: 120_000 }, async () => {
  const code = `export function A({ m }: { m: string }) {
  try { JSON.parse(m); } catch {}
  return <div>{m && <p aria-live="polite">{m}</p>}{m ? <p aria-live="polite">{m}</p> : null}</div>;
}
export function B({ m }: { m: string }) {
  try { JSON.parse(m); } catch { /* a broken copy reads as no copy */ }
  return <p aria-live="polite">{m}</p>;
}
`;
  for (const app of ["apps/events", "apps/venue"]) {
    assert.deepEqual(await lintProbe(app, "components/probe.tsx", code), ["no-empty:2", "no-restricted-syntax:3", "no-restricted-syntax:3"], app);
  }
});

test("events data layer: a switch over a union names every case even with a default", { timeout: 120_000 }, async () => {
  const code = `type Outcome = "ok" | "offline" | "deleted";
export function f(o: Outcome): number {
  switch (o) {
    case "ok": return 1;
    default: return 0;
  }
}
`;
  assert.deepEqual(await lintProbe("apps/events", "lib/store.ts", code), ["@typescript-eslint/switch-exhaustiveness-check:3"]);
  assert.deepEqual(await lintProbe("packages/domain", "src/sync.ts", code), ["@typescript-eslint/switch-exhaustiveness-check:3"]);
});

test("domain: rules stay pure and take the time and dice as arguments", { timeout: 120_000 }, async () => {
  const code = `import { useState } from "react";
export const ok = (now = Date.now(), rng = Math.random) => [now, rng];
export const clock = () => Date.now();
export const dice = () => Math.random();
export const day = () => new Date();
export const net = () => fetch("/x");
export const s = useState;
`;
  assert.deepEqual(await lintProbe("packages/domain", "src/random.ts", code), [
    "no-restricted-imports:1",
    "no-restricted-syntax:3",
    "no-restricted-syntax:4",
    "no-restricted-syntax:5",
    "no-restricted-globals:6",
  ]);
});
