// Design review 2 fixes on the web (preview/v1-look-r2b): the hall page's one yellow button, the
// home page's hall tiles show the hall's initials, and the leaderboard is on shadcn/ui.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { hallInitials } from "../lib/landing.ts";
import { hallMainAction } from "../lib/venue-form.ts";

const hall = { name: "Shy Lounge", addressLine: "12 King St W", city: "Toronto", region: "ON", postalCode: "M5H 1A1", timezone: "America/Toronto" };
// 7 PM on Thursday Dec 24 in Toronto.
const NOW = Date.parse("2026-12-25T00:00:00Z");
const event = (id: string, startsAt: string, eventId: string | null) => ({ id, title: `Event ${id}`, startsAt, endsAt: null, eventId, note: "" });

test("hall page: tonight's Runout event on the hall's own day is the one yellow button", () => {
  const tonight = hallMainAction(hall, [event("a", "2026-12-25T00:30:00Z", "ev1")], NOW);
  assert.deepEqual(tonight, { kind: "tonight", eventId: "ev1", title: "Event a" });
});

test("hall page: otherwise directions to the hall's address, never a posted non-Runout event", () => {
  const later = hallMainAction(hall, [event("b", "2026-12-27T00:30:00Z", "ev2"), event("c", "2026-12-25T00:30:00Z", null)], NOW);
  assert.equal(later?.kind, "directions");
  assert.ok(later?.kind === "directions" && later.href.startsWith("https://www.google.com/maps/search/?api=1&query="));
  assert.ok(later?.kind === "directions" && decodeURIComponent(later.href).includes("Shy Lounge, 12 King St W, Toronto, ON, M5H 1A1"));
  assert.equal(hallMainAction({ ...hall, addressLine: "", city: "", region: "", postalCode: "" }, [], NOW), null);
});

test("home hall tiles show initials, not a number that reads like a table", () => {
  assert.equal(hallInitials("Shy Lounge"), "SL");
  assert.equal(hallInitials("The Break Room"), "BR");
  assert.equal(hallInitials("Rack 'n' Roll Billiards"), "RN");
  assert.equal(hallInitials("Corner"), "C");
  assert.equal(hallInitials("The"), "T");
  assert.doesNotMatch(readFileSync(new URL("../components/landing.tsx", import.meta.url), "utf8"), /tablesCount/);
});

test("web leaderboard: segmented game filter, no native select, no bare breadcrumb, on Tailwind", () => {
  const board = readFileSync(new URL("../components/rankings/leaderboard.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(board, /<select/);
  assert.match(board, /role="radiogroup" aria-label="Game"/);
  assert.match(board, /back=\{false\}/);
  const config = readFileSync(new URL("../tailwind.config.ts", import.meta.url), "utf8");
  assert.match(config, /components\/rankings\/leaderboard\.tsx/);
});
