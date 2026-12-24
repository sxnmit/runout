// Site navigation and sign-in links (browser QA on dev 1255bb9):
// - the site nav lists every area, memberships included, and marks the page
//   you are on (also for pages under an area);
// - no page wraps the Logo (already a link home) in another link;
// - the area pages that had only a logo show the shared site header;
// - sign-in prompts link to the sign-in page;
// - a venue that can't be read is not called "not found" unless it is a 404.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { SITE_LINKS, isHere } from "../lib/site-links.ts";
import { venueErrorView } from "../lib/venue-form.ts";

const root = new URL("..", import.meta.url).pathname;
const read = (p: string) => readFileSync(join(root, p), "utf8");

function tsxFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(join(root, dir))) {
    const p = join(dir, name);
    if (statSync(join(root, p)).isDirectory()) out.push(...tsxFiles(p));
    else if (p.endsWith(".tsx")) out.push(p);
  }
  return out;
}

test("the site nav links every area, with memberships, each once", () => {
  const hrefs = SITE_LINKS.map((l) => l.href);
  for (const h of ["/venues", "/me", "/practice", "/memberships", "/leagues", "/rankings"]) assert.ok(hrefs.includes(h), h);
  assert.equal(new Set(hrefs).size, hrefs.length);
  for (const l of SITE_LINKS) assert.ok(l.label.trim().length > 0);
});

test("a link is current on its own page and pages under it, not on look-alikes", () => {
  assert.ok(isHere("/practice", "/practice"));
  assert.ok(isHere("/practice/shared/abc", "/practice"));
  assert.ok(isHere("/memberships/venue/x", "/memberships"));
  assert.ok(!isHere("/practiced", "/practice"));
  assert.ok(!isHere("/", "/venues"));
});

test("no page wraps the Logo, which is a link home, in another link", () => {
  for (const f of [...tsxFiles("components"), ...tsxFiles("app")]) {
    const src = read(f);
    assert.doesNotMatch(src, /<Link[^>]*>\s*<Logo\s*\/>/, `${f} nests the Logo's link in a link`);
    assert.doesNotMatch(src, /<a[^>]*>\s*<Logo\s*\/>/, `${f} nests the Logo's link in a link`);
  }
});

test("home, practice, venues, memberships and rankings show the shared site header", () => {
  for (const f of ["app/page.tsx", "components/practice.tsx", "components/practice-shared.tsx", "components/venues.tsx", "components/memberships.tsx", "components/rankings/common.tsx"]) {
    assert.match(read(f), /<SiteHeader \/>/, f);
  }
});

test("the rankings are reachable: the site nav links the leaderboard and its pages are under it (#348)", () => {
  const rankings = SITE_LINKS.find((l) => l.href === "/rankings");
  assert.ok(rankings, "no Rankings link in the site nav");
  assert.equal(rankings.label, "Rankings");
  assert.ok(isHere("/rankings/players/abc", "/rankings"));
  // The rankings pages draw their own header no more: the shared one carries the site nav.
  assert.doesNotMatch(read("components/rankings/common.tsx"), /<header/);
});

test("sign-in prompts on practice and the rankings desk link to the sign-in page", () => {
  for (const f of ["components/practice.tsx", "components/practice-shared.tsx", "components/rankings/manage.tsx"]) {
    assert.match(read(f), /href="\/account\/sign-in"/, f);
  }
});

test("memberships are reachable from the account page and a venue's staff page", () => {
  assert.match(read("components/account.tsx"), /href="\/memberships"/);
  assert.match(read("components/venue-staff.tsx"), /href=\{`\/memberships\/manage\/\$\{venueId\}`\}/);
});

test("only a 404 says the venue isn't there; other failures offer a retry", () => {
  assert.deepEqual(venueErrorView(404), { title: "Venue not found", retry: false });
  for (const status of [500, 503, 0, 400, 429]) {
    const v = venueErrorView(status);
    assert.equal(v.retry, true, String(status));
    assert.notEqual(v.title, "Venue not found");
  }
});

test("home has its own pill, current only on the home page (design review 1)", () => {
  assert.equal(SITE_LINKS[0]?.href, "/");
  assert.ok(isHere("/", "/"));
  for (const p of ["/venues", "/rankings/players/abc", "/me"]) assert.ok(!isHere(p, "/"), p);
});

test("the site header is one row: wordmark and pills side by side, full width (design review 1)", () => {
  const nav = read("components/site-nav.tsx");
  assert.match(nav, /<div className="site-top-row">\s*<Logo \/>\s*<nav className="site-nav"/);
  const css = read("app/site-nav.css");
  assert.doesNotMatch(css, /flex-wrap:\s*wrap/);
  assert.doesNotMatch(css, /flex: 1 0 100%/);
});

test("body text has no tabular figures: they widen Inter's hyphen into 'sign - ups' (design review 1)", () => {
  const theme = readFileSync(join(root, "../../packages/ui/src/theme.css"), "utf8");
  const body = /html,\s*body\s*\{([^}]*)\}/.exec(theme)?.[1] ?? "";
  assert.ok(body.includes("font-family"), "html, body rule not found");
  assert.doesNotMatch(body, /tabular-nums|tnum/);
});
