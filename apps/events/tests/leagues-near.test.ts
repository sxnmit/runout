// "Leagues near you" on /leagues (lib/leagues/near.ts and
// app/leagues/leagues-near.tsx): the search each page sends to
// GET /api/v1/leagues/near, the words on each league card, and source checks
// on the section: location only on a tap (or a permission already given), a
// city to fall back on, an empty state that points to the venue finder, and
// no contact field read from the reply.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { addPage, distanceText, hallAddress, hallText, nearPath, nearStatus, NEAR_PAGE, NEAR_RADII, seasonNext, seasonStart, seasonTag, seasonTeams, seasonWhen, type FoundLeague, type LeaguesNearReply } from "../lib/leagues/near.ts";
import { MAX_RADIUS_KM } from "@runout/domain/venue-finder";

const root = new URL("..", import.meta.url).pathname;
const read = (p: string) => readFileSync(join(root, p), "utf8");

const league = (id: string, extra: Partial<FoundLeague> = {}): FoundLeague => ({
  id,
  name: `League ${id}`,
  distanceKm: 4.24,
  hall: { id: `h${id}`, name: "Shy Lounge", addressLine: "123 Queen St W", city: "Toronto", region: "ON", country: "CA" },
  seasons: [{ id: `s${id}`, name: "Winter", gameType: "8-ball", status: "open", startsOn: "2027-01-12", weekday: 2, rosterMin: 3, rosterMax: 6, teams: 4 }],
  ...extra,
});
const page = (over: Partial<LeaguesNearReply> = {}): LeaguesNearReply =>
  ({ mode: "near", latitude: 43.65, longitude: -79.38, radiusKm: 25, limit: NEAR_PAGE, offset: 0, nextOffset: null, results: [], ...over }) as LeaguesNearReply;

test("a search near the browser's location sends the point rounded to about 10 m, the radius and the page", () => {
  const path = nearPath({ latitude: 43.645312345, longitude: -79.380678901, radiusKm: 50 });
  assert.equal(path, `/near?latitude=43.6453&longitude=-79.3807&radiusKm=50&limit=${NEAR_PAGE}`);
  assert.equal(nearPath({ latitude: 1, longitude: 2, radiusKm: 25 }, 10), `/near?latitude=1&longitude=2&radiusKm=25&limit=${NEAR_PAGE}&offset=10`);
});

test("a city search sends the city, trimmed and escaped", () => {
  assert.equal(nearPath({ city: "  St. John's & Area " }), `/near?city=St.+John%27s+%26+Area&limit=${NEAR_PAGE}`);
});

test("the distances offered are all inside the server's cap", () => {
  for (const km of NEAR_RADII) assert.ok(km >= 1 && km <= MAX_RADIUS_KM, `${km}`);
  assert.equal(NEAR_RADII.at(-1), MAX_RADIUS_KM);
});

test("a league card reads its hall, distance and seasons in plain words", () => {
  const l = league("a");
  assert.equal(distanceText(l), "4.2 km");
  assert.equal(distanceText({ distanceKm: null }), null);
  assert.equal(distanceText({ distanceKm: 0.31 }), "310 m");
  assert.equal(hallText(l), "Shy Lounge, 123 Queen St W, Toronto");
  assert.equal(hallText(league("b", { hall: { ...l.hall, addressLine: " " } })), "Shy Lounge, Toronto");
  assert.equal(hallAddress(l), "123 Queen St W, Toronto");
  assert.equal(hallAddress(league("c", { hall: { ...l.hall, addressLine: "" } })), "Toronto");
  assert.equal(seasonStart(l.seasons[0]), "Starts Tue, Jan 12");
  assert.equal(seasonStart({ status: "running", startsOn: "2027-01-12" }), "Started Tue, Jan 12");
  assert.equal(seasonWhen(l.seasons[0]), "Tuesday nights · 8-ball");
  assert.equal(seasonWhen({ gameType: "9-ball", weekday: 0 }), "Sunday nights · 9-ball");
  assert.equal(seasonTeams(l.seasons[0]), "4 teams so far · 3 to 6 players a team");
  assert.equal(seasonTeams({ status: "open", teams: 0, rosterMin: 4, rosterMax: 4 }), "No teams yet · 4 players a team");
  assert.equal(seasonTeams({ status: "open", teams: 1, rosterMin: 2, rosterMax: 5 }), "1 team so far · 2 to 5 players a team");
  assert.equal(seasonTeams({ status: "running", teams: 6, rosterMin: 3, rosterMax: 6 }), "6 teams");
  assert.equal(seasonTag({ status: "open" }), "Taking teams");
  assert.equal(seasonTag({ status: "running" }), "In play");
});

test("the status line says how many were found and where, and when more follow", () => {
  assert.equal(nearStatus(page(), 0), "No leagues within 25 km with a season taking teams or in play.");
  assert.equal(nearStatus(page({ mode: "city", city: "Hamilton" } as Partial<LeaguesNearReply>), 1), "1 league in Hamilton.");
  assert.equal(nearStatus(page({ nextOffset: 10 }), 10), "10 leagues within 25 km, more below.");
});

test("a further page adds only leagues not already shown, in order", () => {
  const shown = [league("a"), league("b")];
  assert.deepEqual(addPage(shown, [league("b"), league("c")]).map((l) => l.id), ["a", "b", "c"]);
});

test("the path the section calls is the server's route", () => {
  assert.match(read("../../packages/api/src/server/league/near.ts"), /pattern: "\/api\/v1\/leagues\/near"/);
  assert.match(read("lib/leagues/near.ts"), /return `\/near\?\$\{q\.toString\(\)\}`/);
});

test("the leagues home shows the section, above starting or opening a league", () => {
  const home = read("app/leagues/leagues-home.tsx");
  assert.match(home, /import \{ LeaguesNear \} from "\.\/leagues-near"/);
  assert.ok(home.indexOf("<LeaguesNear />") > 0 && home.indexOf("<LeaguesNear />") < home.indexOf("<OpenLeague />"));
});

test("the location is read only on a tap, or at once when the site already has permission", () => {
  const src = read("app/leagues/leagues-near.tsx");
  assert.equal(src.match(/getCurrentPosition\(/g)?.length, 1, "one place reads the location");
  assert.match(src, /onClick=\{\(\) => locate\(radius\)\}/);
  assert.match(src, /p\.state === "granted"\) locate\(/);
  // When the location isn't shared, the person is sent to the city field.
  assert.match(src, /Type a city instead\.[\s\S]{0,200}cityInput\.current\?\.focus\(\)/);
  assert.match(src, /autoComplete="address-level2"/);
});

test("nothing found points to the venue finder; the section never reads a contact field", () => {
  const src = read("app/leagues/leagues-near.tsx");
  assert.match(src, /shown\.length === 0 && \([\s\S]{0,400}href="\/venues"[\s\S]{0,80}Find a place to play/);
  assert.doesNotMatch(src, /\.(phone|email)\b/);
  assert.doesNotMatch(src, /#[0-9a-f]{3,8}\b|rgba?\(/i, "colours only as theme tokens");
});

test("each season's next step: an open one opens its page with the team form, one in play opens its standings", () => {
  assert.deepEqual(seasonNext("abc", { id: "s1", status: "open" }), { label: "Register a team", href: "/leagues/abc?season=s1&team=new", primary: true });
  assert.deepEqual(seasonNext("abc", { id: "s1", status: "running" }), { label: "See standings", href: "/leagues/abc?season=s1", primary: false });
  const src = read("app/leagues/leagues-near.tsx");
  // The card: league name as a heading, hall, then per season its start, teams and the step.
  assert.match(src, /<h3 className="lg-near-title">[\s\S]{0,120}\{l\.name\}/);
  assert.match(src, /\{seasonStart\(s\)\}[\s\S]{0,400}\{seasonTeams\(s\)\}[\s\S]{0,300}href=\{next\.href\}/);
  assert.ok(src.indexOf("{l.name}") < src.indexOf("{l.hall.name}") && src.indexOf("{l.hall.name}") < src.indexOf("{seasonStart(s)}"), "name, then hall, then the season");
});

test("the league page opens the season from ?season= and the captain's team form from ?team=new, only while it takes teams", () => {
  const route = read("app/leagues/(public)/[leagueId]/page.tsx");
  assert.match(route, /seasonId=\{one\(q\.season\)\?\.toLowerCase\(\)\} startTeam=\{one\(q\.team\) === "new"\}/);
  const page = read("app/leagues/league-page.tsx");
  assert.match(page, /useState<string \| null>\(seasonId \?\? null\)/);
  assert.match(page, /startTeam=\{startTeam && season\.id === seasonId\}/);
  assert.match(page, /const \[adding, setAdding\] = useState\(startTeam && season\.status === "open"\)/);
});
