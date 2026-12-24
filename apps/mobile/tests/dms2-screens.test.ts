// DMS2: the create and share screens are wired to the tested modules (source checks, since
// screens can't render in Node; how they look and work on a phone is the QA walk in the PR).
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path: string) => readFileSync(join(here, path), "utf8");

test("the events list opens New event, and the event shell opens Share", () => {
  assert.match(read("app/director/index.tsx"), /router\.push\("\/director\/new"\)/);
  const shell = read("app/director/[id]/_layout.tsx");
  assert.match(shell, /`\$\{base\}\/share`/);
  assert.ok(existsSync(join(here, "app", "director", "new.tsx")));
  assert.ok(existsSync(join(here, "app", "director", "[id]", "share.tsx")));
});

test("the create form checks with readCreateForm, creates with the secure source and opens the new event", () => {
  assert.match(read("app/director/new.tsx"), /<CreateEventForm \/>/);
  const form = read("components/director/create/create-form.tsx");
  for (const name of ["readCreateForm(", "createEvent(", "secureRandom", "newKey", "newSaveId", "router.replace(result.path)", "director()"]) assert.ok(form.includes(name), name);
  for (const label of ["Entry fee ($)", "Your cut each ($)", "1st gets (%)", "Tables", "Deposit needed to hold a spot"]) assert.ok(form.includes(label), label);
});

test("lives is the only format: no game type and no other format in the create code (F-2, F-7)", () => {
  for (const file of ["components/director/create/create-event.ts", "components/director/create/create-form.tsx", "app/director/new.tsx"]) {
    const code = read(file)
      .split("\n")
      .filter((l) => !l.trim().startsWith("//"))
      .join("\n");
    assert.equal(/\bgame\b|gameType|8-ball|10-ball|elimination|round robin/i.test(code), false, file);
  }
});

test("the share screen builds links in one place and says when the event isn't online yet", () => {
  const share = read("app/director/[id]/share.tsx");
  for (const name of ["useOpenDirectorEvent", "eventLinks(", "isOnline(", "NOT_ONLINE_YET", "<ShareLinks"]) assert.ok(share.includes(name), name);
  const panel = read("components/director/share/share-panel.tsx");
  for (const name of ["Share.share(", "sharePayload(", "DIRECTOR_WARNING", "Keep it private", "BRIGHTNESS_HINT", "<Modal", "QR_ITEMS.map"]) assert.ok(panel.includes(name), name);
  // The director link goes out only after the warning's own Share it button.
  assert.match(panel, /setAskDirector\(true\)/);
});

test("the QR code is drawn with react-native-svg from the kit's tokens, with no colour written in the code", () => {
  const qr = read("components/director/share/qr-code.tsx");
  assert.match(qr, /from "react-native-svg"/);
  assert.match(qr, /bg-foreground/);
  assert.match(qr, /text-background/);
  assert.equal(/#[0-9a-fA-F]{3,8}\b|rgba?\(/.test(qr), false);
});
