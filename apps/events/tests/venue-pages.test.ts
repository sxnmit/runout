// The venue finder's results and a hall's page (UI QA round 2, dev 5d7edf0):
// - #346: an event posted on a hall's page opens the sign-up page or the live
//   view, never the director view (/t/<id>), which dead-ends for players;
// - #347: results are one card per hall, no bullets and no box around the
//   cards, name and address on their own lines; Tables and Upcoming events
//   are plain rows inside their section card.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { venueEventLink } from "../lib/venue-event-link.ts";

const root = new URL("..", import.meta.url).pathname;
const read = (p: string) => readFileSync(join(root, p), "utf8");

test("a hall's event opens the sign-up page until it starts, then the live view (#346)", () => {
  assert.deepEqual(venueEventLink("ev1", "setup"), { href: "/join/ev1", tag: null });
  assert.deepEqual(venueEventLink("ev1", "running"), { href: "/live/ev1", tag: "Live now" });
  assert.deepEqual(venueEventLink("ev1", "done"), { href: "/live/ev1", tag: "Finished" });
});

test("before its state is read, or when the read fails, the sign-up page is the default (#346)", () => {
  assert.deepEqual(venueEventLink("ev1", null), { href: "/join/ev1", tag: null });
});

test("a deleted event gets no link, and odd ids can't break out of the path (#346)", () => {
  assert.equal(venueEventLink("ev1", "missing"), null);
  assert.equal(venueEventLink("a/b?c#d", "setup")?.href, "/join/a%2Fb%3Fc%23d");
  assert.equal(venueEventLink("../t/x", "running")?.href, "/live/..%2Ft%2Fx");
});

test("no link on the venue pages opens the director view (#346)", () => {
  const src = read("components/venues.tsx") + read("components/hall-events.tsx");
  assert.doesNotMatch(src, /href=\{`\/t\//);
  assert.match(read("components/hall-events.tsx"), /venueEventLink\(/);
});

test("a started event's sign-up page links to its live view (#346)", () => {
  assert.match(read("components/join.tsx"), /info\.started && \([\s\S]{0,120}href=\{`\/live\/\$\{id\}`\}/);
});

test("finder results are cards in a plain list, not a card inside the boxed .list (#347)", () => {
  const src = read("components/venues.tsx");
  assert.match(src, /<ul className="venue-results" aria-label="Venues">/);
  // .list is a bordered card of its own; none of the venue pages' lists use it now.
  assert.doesNotMatch(src, /className="[^"]*\blist\b[^"]*"/);
  assert.match(src, /<ul className="venue-rows">/);
});

test("the hall's name, address and details are spaced apart in the link's name (#347)", () => {
  const src = read("components/venues.tsx");
  assert.match(src, /\{v\.name\}<\/span>\{" "\}/);
  assert.match(src, /\{v\.city\}\s*<\/span>\{" "\}/);
});

test("venue lists have no bullets and a result card stacks its lines (#347)", () => {
  const css = read("app/venues.css");
  const rule = (sel: string) => {
    const m = css.match(new RegExp(`(?:^|\\n)${sel.replace(/[.]/g, "\\.")} \\{([^}]*)\\}`));
    assert.ok(m, `no ${sel} rule`);
    return m[1];
  };
  for (const sel of [".venue-results", ".venue-rows"]) {
    assert.match(rule(sel), /list-style: none/, sel);
    assert.match(rule(sel), /padding: 0/, sel);
  }
  const card = rule(".venue-card");
  assert.doesNotMatch(card, /display: block/);
  assert.match(card, /display: flex/);
  assert.match(card, /flex-direction: column/);
});

test("table counts use one sign for 'times' (N5)", () => {
  assert.doesNotMatch(read("components/venues.tsx"), /\{v\.tables\[s\]\} x /);
});
