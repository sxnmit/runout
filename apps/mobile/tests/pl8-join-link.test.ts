// PR 343 review fix: on a phone, the join screen must use only the link that opened it.
// expo-linking's useLinkingURL starts from the app's cached deep link, which stays until
// clearInitialURL, so an invite opened earlier must not refill a later "Join with a code" visit,
// and the code field must always show so the person can see and change the code.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { LINK_HOST } from "../lib/links.ts";
import { inviteCodeFrom, takeOpenedInvite } from "../components/leagues/invite.ts";
import { joinCodeField } from "../components/leagues/view.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const A = "Invite_A-1234";
const B = "Invite_B-5678";
const invite = (code: string) => `https://${LINK_HOST}/leagues/team/join#${code}`;

/** A phone's linking cache as expo-linking keeps it: the last deep link until it is cleared. */
function phoneLinks(first: string | null) {
  let cached = first;
  return {
    receive(url: string) {
      cached = url;
    },
    /** One visit to the join screen: what it reads, the way join.tsx reads it. */
    visit(): string | null {
      const opened = cached;
      return takeOpenedInvite(opened ? inviteCodeFrom(opened) : null, () => {
        cached = null;
      });
    },
    get cached() {
      return cached;
    },
  };
}

test("join link: the invite that opened the app fills the form once, a later visit starts empty", () => {
  const phone = phoneLinks(invite(A));
  assert.equal(phone.visit(), A, "the opening invite fills the code");
  assert.equal(phone.cached, null, "the cached link is cleared once its code is read");
  assert.equal(phone.visit(), null, "tapping Join a team with a code later shows no old invite");
});

test("join link: a newer invite is the one used, never the older one", () => {
  const phone = phoneLinks(invite(A));
  phone.visit();
  phone.receive(invite(B));
  assert.equal(phone.visit(), B);
  assert.equal(phone.visit(), null);
});

test("join link: an address that is not an invite is left alone", () => {
  let cleared = 0;
  assert.equal(takeOpenedInvite(inviteCodeFrom(`https://${LINK_HOST}/event/abc`), () => cleared++), null);
  assert.equal(takeOpenedInvite(null, () => cleared++), null);
  assert.equal(cleared, 0);
});

test("join link: the code field shows and can be edited, also when the link filled it", () => {
  assert.deepEqual(joinCodeField(null).value, "");
  const filled = joinCodeField(A);
  assert.equal(filled.value, A, "the link's code is shown in the field");
  assert.match(filled.hint, /invite link/i, "the hint says where the code came from");
  assert.notEqual(filled.hint, joinCodeField(null).hint);

  const form = readFileSync(join(root, "components/leagues/join-form.tsx"), "utf8");
  assert.match(form, /<Field label="Join code" value=\{form\.code\} onChangeText=\{set\("code"\)\}/, "the code field is editable");
  assert.doesNotMatch(form, /\{\s*code\s*\?\s*null\s*:/, "the code field is never hidden when a code was filled");
  assert.match(form, /joinCodeField\(code\)/, "the form starts from joinCodeField");

  const screen = readFileSync(join(root, "app/leagues/team/join.tsx"), "utf8");
  assert.match(screen, /takeOpenedInvite\([^;]*Linking\.clearInitialURL\)/, "the join screen clears the cached link once read");
});
