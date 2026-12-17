// Member prices on the sign-up page (lib/event-venue.ts): reading a director
// link, an entry fee in cents, and the line a member sees.

import test from "node:test";
import assert from "node:assert/strict";
import { entryCents, memberPriceLine, parseDirectorLink } from "../lib/event-venue.ts";

const KEY = "0f6c1d2e-3a4b-4c5d-8e9f-0a1b2c3d4e5f";

test("a director link gives its event id and key; anything else gives null", () => {
  assert.deepEqual(parseDirectorLink(`https://runout.app/t/abc123#k=${KEY}`), { eventId: "abc123", key: KEY });
  assert.deepEqual(parseDirectorLink(`  https://runout-dev.vercel.app/team/abcdef99/#k=${KEY}  `), { eventId: "abcdef99", key: KEY });
  assert.equal(parseDirectorLink(`https://runout.app/live/abc123`), null);
  assert.equal(parseDirectorLink(`https://runout.app/t/abc123#k=short`), null);
  assert.equal(parseDirectorLink(`https://runout.app/t/ABC#k=${KEY}`), null);
  assert.equal(parseDirectorLink(`javascript:alert(1)//abc123#k=${KEY}`), null);
  assert.equal(parseDirectorLink("abc123"), null);
  assert.equal(parseDirectorLink(""), null);
});

test("an entry fee in dollars becomes whole cents, or null", () => {
  assert.equal(entryCents(30), 3000);
  assert.equal(entryCents(12.5), 1250);
  assert.equal(entryCents(0), 0);
  assert.equal(entryCents(-1), null);
  assert.equal(entryCents(Number.NaN), null);
  assert.equal(entryCents("30"), null);
  assert.equal(entryCents(200_000), null);
});

test("only a member who saves something sees the member price line", () => {
  assert.equal(
    memberPriceLine({ cents: 2400, member: true, venueName: "Shy Lounge" }, 3000),
    "Member price at Shy Lounge: $24 (you save $6). Show your membership to the host when you pay.",
  );
  assert.equal(memberPriceLine({ cents: 2250, member: true, venueName: null }, 2500), "Member price: $22.50 (you save $2.50). Show your membership to the host when you pay.");
  assert.equal(memberPriceLine({ cents: 3000, member: true, venueName: "Shy Lounge" }, 3000), null);
  assert.equal(memberPriceLine({ cents: 3000, member: false, venueName: "Shy Lounge" }, 3000), null);
});
