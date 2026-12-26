// The leaderboard's filters (components/rankings/leaderboard.tsx) keep their
// place in the address, and the router changes the address only once the next
// page has loaded. A tap must show at once all the same: a box tied to the
// address alone sprang back unticked until then (dev e2e, rankings.spec), and
// a second change made meanwhile built on the old address and undid the first.
//
// The real component runs here with stand-in hooks: it is transpiled with
// TypeScript, its imports are answered by the stubs below, and each "render"
// is a call to it, so pressing a control is a call to its onChange.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { GAME_TYPES, isGameType } from "@runout/domain/rating";

type El = { type: unknown; props: Record<string, unknown> };

function loadLeaderboard() {
  const source = readFileSync(new URL("../components/rankings/leaderboard.tsx", import.meta.url), "utf8");
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;

  // One hook list for the one component; each render reads it from the start.
  const slots: unknown[] = [];
  let slot = 0;
  let rerender = false;
  const react = {
    useState<T>(first: T | (() => T)) {
      const i = slot++;
      if (!(i in slots)) slots[i] = typeof first === "function" ? (first as () => T)() : first;
      const set = (next: T | ((now: T) => T)) => {
        slots[i] = typeof next === "function" ? (next as (now: T) => T)(slots[i] as T) : next;
        rerender = true;
      };
      return [slots[i] as T, set] as const;
    },
    useEffect() {},
  };

  let address = "/rankings";
  const replaced: string[] = [];
  const router = { replace: (to: string) => void replaced.push(to) };
  const element = (type: unknown, props: Record<string, unknown>) => ({ type, props });
  const stubs: Record<string, unknown> = {
    react,
    "react/jsx-runtime": { jsx: element, jsxs: element, Fragment: "fragment" },
    "next/link": { default: "a" },
    "next/navigation": { useRouter: () => router, useSearchParams: () => new URLSearchParams(address.split("?")[1] ?? "") },
    // The board's own read never answers here: only the filters are under test.
    "@runout/api/rankings-client": { leaderboardFromServer: () => new Promise(() => {}) },
    "@runout/domain/rating": { isGameType },
    "./common": {
      GAME_LABEL: Object.fromEntries(GAME_TYPES.map((g) => [g, g])),
      GAME_OPTIONS: GAME_TYPES.map((g) => ({ value: g, label: g })),
      NOT_FARGO: "",
      PROVISIONAL_NOTE: "",
      Page: "page",
    },
  };
  const loaded = { exports: {} as { default: () => El } };
  const require = (name: string) => {
    if (!(name in stubs)) throw new Error(`no stub for ${name}`);
    return stubs[name];
  };
  new Function("require", "module", "exports", js)(require, loaded, loaded.exports);
  const Leaderboard = loaded.exports.default;

  /** Renders until the state settles (a set during render asks for one more pass, as React does). */
  const render = () => {
    let tree: El;
    let passes = 0;
    do {
      rerender = false;
      slot = 0;
      tree = Leaderboard();
      assert.ok(++passes < 10, "the component kept setting state while drawing");
    } while (rerender);
    return tree;
  };
  const find = (tree: unknown, match: (el: El) => boolean): El | null => {
    if (Array.isArray(tree)) {
      for (const t of tree) {
        const hit = find(t, match);
        if (hit) return hit;
      }
      return null;
    }
    if (!tree || typeof tree !== "object" || !("props" in tree)) return null;
    const el = tree as El;
    return match(el) ? el : find(el.props.children, match);
  };
  const box = () => find(render(), (el) => el.type === "input" && el.props.type === "checkbox")!;
  const picker = () => find(render(), (el) => el.type === "select")!;
  return {
    box,
    picker,
    replaced,
    /** The address changes (the router's replace landed, or back): the page draws again, as it does on each change. */
    land: (to = replaced.at(-1)!) => {
      address = to;
      render();
    },
    tick: (checked: boolean) => (box().props.onChange as (e: unknown) => void)({ target: { checked } }),
    pick: (value: string) => (picker().props.onChange as (e: unknown) => void)({ target: { value } }),
  };
}

const [GAME] = GAME_TYPES;

test("a tick shows at once, before the address has changed", () => {
  const page = loadLeaderboard();
  assert.equal(page.box().props.checked, false);
  page.tick(true);
  assert.deepEqual(page.replaced, ["/rankings?provisional=1"]);
  assert.equal(page.box().props.checked, true, "the box sprang back while the next page loads");
  page.land();
  assert.equal(page.box().props.checked, true);
});

test("a game picked while the tick is on its way keeps the tick", () => {
  const page = loadLeaderboard();
  page.tick(true);
  page.pick(GAME);
  assert.equal(page.picker().props.value, GAME);
  assert.equal(page.box().props.checked, true);
  const last = new URLSearchParams(page.replaced.at(-1)!.split("?")[1]);
  assert.equal(last.get("provisional"), "1", "the second change undid the first");
  assert.equal(last.get("game"), GAME);
});

test("once the address has caught up, the filters follow it again (back, a shared link)", () => {
  const page = loadLeaderboard();
  page.tick(true);
  page.land();
  // The person goes back: the address loses the tick, and the box with it.
  page.land("/rankings");
  assert.equal(page.box().props.checked, false);
  assert.equal(page.picker().props.value, "");
});

test("an untick before the tick has landed leaves the box unticked", () => {
  const page = loadLeaderboard();
  page.tick(true);
  page.tick(false);
  assert.equal(page.box().props.checked, false);
  assert.equal(page.replaced.at(-1), "/rankings");
});

test("a game picked, then a tick before the game has landed, keeps the game", () => {
  const page = loadLeaderboard();
  page.pick(GAME);
  page.tick(true);
  assert.equal(page.picker().props.value, GAME, "the tick undid the game");
  assert.equal(page.box().props.checked, true);
  const last = new URLSearchParams(page.replaced.at(-1)!.split("?")[1]);
  assert.equal(last.get("game"), GAME, "the second change built on the old address and lost the game");
  assert.equal(last.get("provisional"), "1");
});

test("going somewhere else before the tick lands (back, All venues) follows the new address", () => {
  // "All venues" drops the venue and the tick from the address.
  const venues = loadLeaderboard();
  venues.land("/rankings?venue=v1");
  venues.tick(true);
  assert.equal(venues.box().props.checked, true);
  venues.land("/rankings");
  assert.equal(venues.box().props.checked, false, "the box stayed ticked on a board with no provisional players");

  // Back, from a game's board to the board before it, while the tick is on its way.
  const back = loadLeaderboard();
  back.land(`/rankings?game=${GAME}`);
  back.tick(true);
  back.land("/rankings");
  assert.equal(back.box().props.checked, false, "the box stayed ticked after back");
  assert.equal(back.picker().props.value, "", "the game stayed picked after back");
});
