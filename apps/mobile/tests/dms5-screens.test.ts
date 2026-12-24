// DMS5 test-first (tests/dms5-contract.md), W: the Payouts tab, the Finish screen and the
// left-running banner are wired to the tested modules and change the event only through the
// open event's apply. These read the source, since screens can't render in Node; how they
// look is the QA walk in the contract. No screen takes or sends a payment.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path: string) => (existsSync(join(here, path)) ? readFileSync(join(here, path), "utf8") : "");
const PAYOUTS = "app/director/[id]/payouts.tsx";
const FINISH = "app/director/[id]/finish.tsx";
const BANNER = "components/director/finish/left-running-banner.tsx";
const SHELL = "app/director/[id]/_layout.tsx";

const uses = (file: string, names: string[]) => {
  const src = read(file);
  assert.ok(src.length > 0, `${file} exists`);
  for (const name of names) assert.ok(src.includes(name), `${file} uses ${name}`);
};

test("the Payouts tab reads the open event and shows only the payouts view's money", () => {
  uses(PAYOUTS, ["useOpenDirectorEvent", "payoutsView(", "settingChange(", "fieldLocked(", "SETTING_FIELDS", "paidRows(", "paidStep(", "PAID_OPTS", "depositStep(", "resultView(", ".apply("]);
});

test("the Payouts tab works out no money itself: no payouts(), Math or engine money calls in the screen", () => {
  const src = read(PAYOUTS);
  assert.ok(src.length > 0);
  for (const banned of ["payouts(", "splitPrize(", "directorPot(", "Math.round", "Math.floor", "parseWhole(", "parseFloat(", "Number(", "updateSettings(", "setPaid("]) {
    assert.equal(src.includes(banned), false, `${PAYOUTS} must not call ${banned}: that is the payouts view's job`);
  }
});

test("the Finish screen previews places and money, shows the engine's refusal, and applies finishStep", () => {
  uses(FINISH, ["useOpenDirectorEvent", "finishPreview(", "finishPick(", "finishStep(", "winnerLabel(", "runnerUpLabel(", "finishHeading(", "NOTE_LABEL", "UNDO_NOTE", ".apply("]);
  const src = read(FINISH);
  for (const banned of ["finishWith(", "finishRefusal("]) assert.equal(src.includes(banned), false, `${FINISH} goes through finish-view, not ${banned}`);
});

test("the left-running banner uses the tested rule and buttons, and the shell shows it above every tab", () => {
  uses(BANNER, ["showLeftRunning(", "bannerActions(", "LEFT_RUNNING_TITLE", "LEFT_RUNNING_TEXT", "createStillPlaying(", "forgetsStillPlaying("]);
  uses(SHELL, ["LeftRunningBanner"]);
});

test("payouts and finish change the event only through apply: no store, sync or server of their own", () => {
  for (const file of [PAYOUTS, FINISH, BANNER]) {
    const src = read(file);
    for (const banned of ["store.save", "store.update", "createDirectorSync", "createDirectorServer", "saveEventOnServer", "fetch("]) {
      assert.equal(src.includes(banned), false, `${file} must not use ${banned}`);
    }
  }
});

function files(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []));
}

test("no payment is taken or sent: DMS5 files name no payment service, checkout or card", () => {
  const mine = [
    ...files(join(here, "components", "director", "payouts")),
    ...files(join(here, "components", "director", "finish")),
    join(here, PAYOUTS),
    join(here, FINISH),
  ].filter((f) => existsSync(f));
  assert.ok(mine.length >= 3);
  const found = mine
    .filter((f) => /stripe|checkout|paymentIntent|payment_intent|terminal|applePay|googlePay|interac|card ?number|\/api\/v1\/memberships|\/api\/v1\/pay/i.test(readFileSync(f, "utf8")))
    .map((f) => f.slice(here.length + 1));
  assert.deepEqual(found, []);
});
