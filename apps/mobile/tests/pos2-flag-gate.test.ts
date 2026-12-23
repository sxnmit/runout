// POS2 (tests/pos2-contract.md, POS plan S-4): venue staff mode is off unless a build turns it
// on, and with it off no venue screen or venue read is reachable. With it on, the server still
// decides: an account on no venue's staff gets nothing. Reviewer ask on PR 358.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { VENUE_MODE_VARIABLE, venueModeFrom, venueModeOn } from "../lib/venue/flag.ts";
import { MESSAGES } from "../lib/api.ts";
import { canAct, createFloorActions } from "../lib/venue/actions.ts";
import { createFloorClient } from "../lib/venue/client.ts";
import { venueEntry } from "../lib/venue/entry.ts";
import { createFloorMemory, createFloorPoller } from "../lib/venue/poller.ts";
import { OTHER_VENUE, RATE, T1, TAB_ANN, err, fakeAppState, fakeServer, fakeTimers, myVenuesReply, ok, settle } from "./pos2-fakes.ts";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
const repo = join(here, "..", "..");
const read = (path: string) => readFileSync(join(here, path), "utf8");
const files = (dir: string): string[] =>
  existsSync(join(here, dir))
    ? readdirSync(join(here, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.[cm]?[jt]sx?$/.test(e.name) ? [join(dir, e.name)] : []))
    : [];

/** Runs fn with EXPO_PUBLIC_VENUE_MODE set to value (undefined: not set at all), then puts it back. */
async function withFlag<T>(value: string | undefined, fn: () => T | Promise<T>): Promise<T> {
  const before = Object.prototype.hasOwnProperty.call(process.env, VENUE_MODE_VARIABLE) ? process.env[VENUE_MODE_VARIABLE] : undefined;
  const had = before !== undefined;
  if (value === undefined) delete process.env[VENUE_MODE_VARIABLE];
  else process.env[VENUE_MODE_VARIABLE] = value;
  try {
    return await fn();
  } finally {
    if (had) process.env[VENUE_MODE_VARIABLE] = before;
    else delete process.env[VENUE_MODE_VARIABLE];
  }
}

// ---------- the flag itself ----------

test("S-4 venueModeOn is off with EXPO_PUBLIC_VENUE_MODE not set, and on only when a build sets it", async () => {
  assert.equal(VENUE_MODE_VARIABLE, "EXPO_PUBLIC_VENUE_MODE");
  await withFlag(undefined, () => assert.equal(venueModeOn(), false, "no variable: off"));
  await withFlag("", () => assert.equal(venueModeOn(), false, "empty: off"));
  await withFlag("0", () => assert.equal(venueModeOn(), false, "0: off"));
  await withFlag("1", () => assert.equal(venueModeOn(), true, "1: on"));
  await withFlag("true", () => assert.equal(venueModeOn(), true, "true: on"));
});

test("S-4 the flag reads process.env.EXPO_PUBLIC_VENUE_MODE by its exact name, the only form Expo inlines", () => {
  const flag = read("lib/venue/flag.ts");
  assert.match(flag, /venueModeOn\s*=\s*\(\)\s*:\s*boolean\s*=>\s*venueModeFrom\(process\.env\.EXPO_PUBLIC_VENUE_MODE\)/);
  assert.doesNotMatch(flag, /process\.env\[/, "a computed process.env read isn't inlined by Expo, so the store build would never see the value");
});

// ---------- VenueGate, run for real ----------

type El = { type: unknown; props: { children?: unknown; [k: string]: unknown } };
const isEl = (v: unknown): v is El => typeof v === "object" && v !== null && "props" in v && "type" in v;
function contains(node: unknown, target: unknown): boolean {
  if (node === target) return true;
  if (Array.isArray(node)) return node.some((n) => contains(n, target));
  if (isEl(node)) return Object.values(node.props).some((v) => contains(v, target));
  return false;
}
function texts(node: unknown): string[] {
  if (typeof node === "string") return [node];
  if (Array.isArray(node)) return node.flatMap(texts);
  if (isEl(node)) return Object.values(node.props).flatMap(texts);
  return [];
}

/**
 * components/venue/venue-gate.tsx compiled with TypeScript and loaded with the real
 * lib/venue/flag.ts and lib/api.ts; the kit's components are stand-ins (a gate built on them
 * isn't rendered further, so only what VenueGate returns matters).
 */
async function loadVenueGate(): Promise<{ VenueGate: (p: { children: unknown }) => unknown; createElement: (t: string) => unknown; cleanup: () => void }> {
  const src = read("components/venue/venue-gate.tsx");
  const out = ts.transpileModule(src, {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, verbatimModuleSyntax: false },
  }).outputText;
  const dir = mkdtempSync(join(tmpdir(), "venue-gate-"));
  const stub = join(dir, "kit-stub.mjs");
  writeFileSync(
    stub,
    ["Screen", "Card", "CardHeader", "CardTitle", "CardDescription", "CardContent", "CardFooter", "Text", "Button"]
      .map((name) => `export function ${name}(props) { return null; }\n`)
      .join(""),
  );
  const req = createRequire(join(here, "package.json"));
  const real: Record<string, string> = {
    "@/lib/venue/flag": join(here, "lib/venue/flag.ts"),
    "@/lib/api": join(here, "lib/api.ts"),
    "react/jsx-runtime": req.resolve("react/jsx-runtime"),
  };
  const kit = new Set(["@/components/screen", "@/components/ui/card", "@/components/ui/text", "@/components/ui/button"]);
  const unknown: string[] = [];
  const code = out.replace(/from\s+["']([^"']+)["']/g, (_m, spec: string) => {
    if (real[spec]) return `from ${JSON.stringify(pathToFileURL(real[spec]).href)}`;
    if (kit.has(spec)) return `from ${JSON.stringify(pathToFileURL(stub).href)}`;
    unknown.push(spec);
    return `from ${JSON.stringify(spec)}`;
  });
  assert.deepEqual(unknown, [], "venue-gate.tsx imports something this test doesn't know: add it to loadVenueGate");
  const file = join(dir, "venue-gate.mjs");
  writeFileSync(file, code);
  const mod = (await import(pathToFileURL(file).href)) as { VenueGate: (p: { children: unknown }) => unknown };
  const react = req("react") as { createElement: (t: string) => unknown };
  return { VenueGate: mod.VenueGate, createElement: react.createElement, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

test("S-4 VenueGate shows the venue screen only with the flag on; with it off (or unset) the screen isn't in what it renders", async () => {
  const { VenueGate, createElement, cleanup } = await loadVenueGate();
  try {
    const screen = createElement("venue-screen");
    for (const off of [undefined, "", "0", "false"]) {
      const got = await withFlag(off, () => VenueGate({ children: screen }));
      assert.equal(contains(got, screen), false, `flag ${String(off)}: the venue screen must not be rendered`);
      assert.ok(texts(got).includes(MESSAGES["use-legacy"]), `flag ${String(off)}: shows the not-in-this-build message`);
    }
    const on = await withFlag("1", () => VenueGate({ children: screen }));
    assert.equal(contains(on, screen), true, "flag 1: the venue screen is rendered");
    assert.equal(texts(on).includes(MESSAGES["use-legacy"]), false);
  } finally {
    cleanup();
  }
});

// ---------- every venue route sits behind VenueGate ----------

const parse = (path: string) => ts.createSourceFile(path, read(path), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const isFunctionLike = (n: ts.Node) => ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) || ts.isArrowFunction(n) || ts.isMethodDeclaration(n);

/** Calls (and `new`) in node, not counting those inside functions it declares. */
function callsOutsideFunctions(node: ts.Node, src: ts.SourceFile): string[] {
  const found: string[] = [];
  const walk = (n: ts.Node) => {
    if (n !== node && isFunctionLike(n)) return;
    if (ts.isCallExpression(n) || ts.isNewExpression(n)) found.push(n.expression.getText(src));
    ts.forEachChild(n, walk);
  };
  walk(node);
  return found;
}

/** Every call made in a function's body, nested functions included. */
function allCalls(node: ts.Node, src: ts.SourceFile): string[] {
  const found: string[] = [];
  const walk = (n: ts.Node) => {
    if (ts.isCallExpression(n) || ts.isNewExpression(n)) found.push(n.expression.getText(src));
    ts.forEachChild(n, walk);
  };
  ts.forEachChild(node, walk);
  return found;
}

const unwrap = (e: ts.Expression): ts.Expression => (ts.isParenthesizedExpression(e) ? unwrap(e.expression) : e);
const hasModifier = (n: ts.Node, kind: ts.SyntaxKind) => (ts.canHaveModifiers(n) ? (ts.getModifiers(n) ?? []).some((m) => m.kind === kind) : false);

test("S-4 every screen under app/venue renders only inside VenueGate, and runs nothing before it", () => {
  const screens = files("app/venue");
  for (const known of ["app/venue/index.tsx", "app/venue/[venueId]/floor.tsx", "app/venue/[venueId]/tab/[tabId].tsx"]) {
    assert.ok(screens.includes(known), `${known} is a venue screen this test expects`);
  }
  for (const path of screens) {
    const src = parse(path);
    const text = src.getFullText();
    assert.match(text, /import \{ VenueGate \} from "@\/components\/venue\/venue-gate";/, `${path} imports VenueGate`);

    const defaults: ts.FunctionDeclaration[] = [];
    for (const st of src.statements) {
      // Module level runs on import, before any gate: no calls there.
      if (ts.isExpressionStatement(st)) assert.fail(`${path}: a statement runs at module level: ${st.getText(src)}`);
      if (ts.isVariableStatement(st)) {
        assert.deepEqual(callsOutsideFunctions(st, src), [], `${path}: module-level values may not call anything: ${st.getText(src).slice(0, 80)}`);
        assert.equal(hasModifier(st, ts.SyntaxKind.ExportKeyword), false, `${path}: only the default export may be exported (expo-router reads others, like ErrorBoundary, outside the gate)`);
      }
      if (ts.isExportAssignment(st)) assert.fail(`${path}: use 'export default function', so this test can read the screen`);
      if (ts.isExportDeclaration(st) && !st.isTypeOnly) assert.fail(`${path}: only the default export may be exported`);
      if (ts.isFunctionDeclaration(st) && hasModifier(st, ts.SyntaxKind.ExportKeyword)) {
        if (hasModifier(st, ts.SyntaxKind.DefaultKeyword)) defaults.push(st);
        else assert.fail(`${path}: only the default export may be exported, not ${st.name?.text}`);
      }
    }
    assert.equal(defaults.length, 1, `${path} has one default export function`);
    const screen = defaults[0];
    assert.ok(screen.body, `${path}: the default export has a body`);

    // Its only hook is reading the route's params; everything else waits behind the gate.
    const calls = allCalls(screen.body!, src);
    assert.deepEqual(
      calls.filter((c) => c !== "useLocalSearchParams"),
      [],
      `${path}: the default export may only read the route's params before VenueGate; it calls ${calls.join(", ")}`,
    );

    // Every return is <VenueGate>...</VenueGate>.
    const returns: ts.ReturnStatement[] = [];
    const findReturns = (n: ts.Node) => {
      if (n !== screen.body && isFunctionLike(n)) return;
      if (ts.isReturnStatement(n)) returns.push(n);
      ts.forEachChild(n, findReturns);
    };
    ts.forEachChild(screen.body!, findReturns);
    assert.ok(returns.length > 0, `${path}: the default export returns something`);
    for (const r of returns) {
      const e = r.expression ? unwrap(r.expression) : null;
      assert.ok(e && ts.isJsxElement(e) && e.openingElement.tagName.getText(src) === "VenueGate", `${path}: every return is <VenueGate>…</VenueGate>, found ${r.getText(src).slice(0, 80)}`);
    }
  }
});

test("S-4 no screen outside app/venue reaches venue code, except the Me tab's flag-checked entry", () => {
  const outside = files("app").filter((p) => !p.startsWith(join("app", "venue")));
  const reaching = outside.filter((p) => /(lib|components)\/venue\/|app\/venue/.test(read(p)));
  assert.deepEqual(reaching, [join("app", "(tabs)", "me.tsx")], "only the Me tab may import venue code; a new one needs this test and the gate");
  // The Me tab imports only the entry, the flag and the client for the venues read (no floor, no screens).
  const me = read("app/(tabs)/me.tsx");
  const venueImports = [...me.matchAll(/import \{([^}]+)\} from "@\/lib\/venue\/([\w-]+)";/g)].map((m) => `${m[2]}:${m[1].trim()}`);
  assert.deepEqual(venueImports.sort(), ["entry:venueEntry", "flag:venueModeOn", "use-floor:floorClient"]);
  assert.doesNotMatch(me, /components\/venue\//);
  // The venues read only happens with the flag on and someone signed in.
  assert.match(me, /const flagOn = venueModeOn\(\);/);
  assert.match(me, /if \(!flagOn \|\| !signedIn\) return;\s*let live = true;\s*floorClient\.myVenues\(\)/);
  assert.equal([...me.matchAll(/floorClient\./g)].length, 1, "one venue call in the Me tab, the flag-checked venues read");
  assert.match(me, /return venueEntry\(\{ flagOn, signedIn,/);
});

// ---------- nothing in the repo turns it on ----------

function walkJson(value: unknown, path: string, found: string[]) {
  if (Array.isArray(value)) value.forEach((v, i) => walkJson(v, `${path}[${i}]`, found));
  else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      if (k === VENUE_MODE_VARIABLE) found.push(`${path}.${k}=${JSON.stringify(v)}`);
      walkJson(v, `${path}.${k}`, found);
    }
  } else if (typeof value === "string" && value.includes(VENUE_MODE_VARIABLE)) found.push(`${path}: ${value}`);
}
const onInText = new RegExp(`${VENUE_MODE_VARIABLE}["']?\\s*[:=]\\s*["']?\\s*(1|true)\\b`, "i");

test("S-4 no app config, build profile, env example, script or workflow turns venue mode on", () => {
  // app.json and any app.config: the flag has no place there at all.
  const appJson: string[] = [];
  walkJson(JSON.parse(read("app.json")), "app.json", appJson);
  assert.deepEqual(appJson, [], "app.json mentions EXPO_PUBLIC_VENUE_MODE");
  for (const name of ["app.config.js", "app.config.ts", "app.config.mjs", "app.config.cjs"]) {
    if (existsSync(join(here, name))) assert.doesNotMatch(read(name), new RegExp(VENUE_MODE_VARIABLE), `${name} mentions EXPO_PUBLIC_VENUE_MODE`);
  }

  // eas.json (once one exists, here or at the root): no build profile sets it on.
  for (const eas of [join(here, "eas.json"), join(repo, "eas.json")]) {
    if (!existsSync(eas)) continue;
    const found: string[] = [];
    walkJson(JSON.parse(readFileSync(eas, "utf8")), relative(repo, eas), found);
    const on = found.filter((f) => {
      const set = /=(.*)$/.exec(f);
      return set ? venueModeFrom(String(JSON.parse(set[1]))) : onInText.test(f);
    });
    assert.deepEqual(on, [], `${relative(repo, eas)} turns venue mode on for a build`);
  }

  // .env.example is copied to .env: it must not set it on.
  const example = read(".env.example");
  for (const line of example.split("\n")) {
    const m = new RegExp(`^\\s*${VENUE_MODE_VARIABLE}\\s*=\\s*(.*)$`).exec(line);
    if (m) assert.equal(venueModeFrom(m[1].replace(/^["']|["']$/g, "")), false, ".env.example sets EXPO_PUBLIC_VENUE_MODE on");
  }

  // Scripts, turbo and CI.
  const texts: string[] = [join(here, "package.json"), join(repo, "package.json"), join(repo, "turbo.json")];
  const workflows = join(repo, ".github", "workflows");
  if (existsSync(workflows)) texts.push(...readdirSync(workflows).filter((f) => /\.ya?ml$/.test(f)).map((f) => join(workflows, f)));
  for (const file of texts) {
    if (!existsSync(file)) continue;
    assert.doesNotMatch(readFileSync(file, "utf8"), onInText, `${relative(repo, file)} turns venue mode on`);
  }
});

test("S-4 the config check above catches a build that turns it on", () => {
  for (const on of ['EXPO_PUBLIC_VENUE_MODE=1 expo export', '"EXPO_PUBLIC_VENUE_MODE": "true"', "EXPO_PUBLIC_VENUE_MODE: 1"]) assert.match(on, onInText, on);
  for (const off of ['EXPO_PUBLIC_VENUE_MODE=0', '"EXPO_PUBLIC_VENUE_MODE": ""', "EXPO_PUBLIC_VENUE_MODE: false"]) assert.doesNotMatch(off, onInText, off);
  const found: string[] = [];
  walkJson({ build: { production: { env: { EXPO_PUBLIC_VENUE_MODE: "1" } } } }, "eas.json", found);
  assert.deepEqual(found, ['eas.json.build.production.env.EXPO_PUBLIC_VENUE_MODE="1"']);
});

// ---------- flag on: the server still decides ----------

test("S-4 with the flag on, a signed-in account on no venue's staff gets no entry, no floor and can send nothing", async () => {
  await withFlag("1", async () => {
    assert.equal(venueModeOn(), true);
    // The server: this account is on no venue's staff, and every floor or tab address is not found.
    const server = fakeServer((s) => (s.method === "GET" && s.path === "/venues" ? ok(myVenuesReply([])) : err(404, "not-found", "There is no such venue.")));
    const client = createFloorClient(server.api);

    const venues = await client.myVenues();
    assert.ok(venues.ok);
    assert.deepEqual(venueEntry({ flagOn: venueModeOn(), signedIn: true, venues }), { show: false }, "no Venue staff row");

    // Someone opens /venue/<id>/floor by link anyway: the floor read is refused and nothing shows.
    const timers = fakeTimers();
    const poller = createFloorPoller({
      venueId: OTHER_VENUE,
      read: (signal) => client.floor(OTHER_VENUE, signal),
      appState: fakeAppState(),
      memory: createFloorMemory(),
      onChange: () => {},
      setInterval: timers.setInterval,
      clearInterval: timers.clearInterval,
    });
    poller.start();
    await settle();
    await settle();
    const snap = poller.snapshot();
    assert.equal(snap.load, "gone");
    assert.equal(snap.received, null, "no floor data on screen");
    assert.equal(canAct(snap, false), false, "every button off");

    const tab = await client.tab(OTHER_VENUE, TAB_ANN);
    assert.equal(!tab.ok && tab.code, "not-found");

    // And a tap that got through anyway sends no write.
    const actions = createFloorActions({ client, venueId: OTHER_VENUE, floor: poller });
    const got = await actions.start({ tableId: T1, rateId: RATE, label: "", tabId: null });
    assert.equal(got.ok, false);
    poller.stop();
    assert.deepEqual(
      server.sent.filter((s) => s.method !== "GET"),
      [],
      "nothing but reads went to the server",
    );
  });
});
