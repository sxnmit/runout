// POS3-4 phone test-first (tests/pos34-contract.md) W and G: the new venue screens exist under
// app/venue (so POS2's flag-gate tests hold them behind EXPO_PUBLIC_VENUE_MODE and VenueGate),
// are wired to the tested modules, carry no card code, and keep names off the device.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path: string) => readFileSync(join(here, path), "utf8");
const noComments = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

const ADD = "app/venue/[venueId]/tab/[tabId]/add.tsx";
const CHECKOUT = "app/venue/[venueId]/tab/[tabId]/checkout.tsx";
const RECEIPT = "app/venue/[venueId]/tab/[tabId]/receipt/[paymentId].tsx";
const TAB = "app/venue/[venueId]/tab/[tabId].tsx";
const NEW_LIB = ["pos-client.ts", "pos-paths.ts", "closed.ts", "menu-view.ts", "tab-lines.ts", "order-actions.ts", "checkout.ts", "checkout-flow.ts", "receipt-view.ts", "use-pos.ts"].map((f) => `lib/venue/${f}`);

test("G1 the add, checkout and receipt screens exist under app/venue, inside VenueGate", () => {
  for (const path of [ADD, CHECKOUT, RECEIPT]) {
    assert.ok(existsSync(join(here, path)), `${path} exists`);
    assert.match(read(path), /<VenueGate>/, `${path} renders inside VenueGate`);
  }
});

test("W1 lib/venue/use-pos.ts builds the app's PosClient on lib/api.ts's api", () => {
  const hook = read("lib/venue/use-pos.ts");
  assert.match(hook, /createPosClient\(api\)/);
  assert.match(hook, /export const posClient/);
});

test("W2 the add screen shows menuView's sections and adds through createOrderActions, with stock and sold-out shown", () => {
  const add = read(ADD);
  for (const name of ["posClient.menu(", "menuView(", "createOrderActions(", "MENU_EMPTY", "stockText", "canAdd", "maxQuantity", "useFloor", "canAct(", "closedLine(", "isVenueClosed("]) assert.ok(add.includes(name), name);
  assert.match(add, /disabled/);
  assert.match(add, /aria-live|accessibilityLiveRegion/);
});

test("W3 the tab screen lists linesView, the running total, quantity steps, void with a reason, Add items and Close tab", () => {
  const tab = read(TAB);
  for (const name of ["linesView(", "runningTotals(", "nextQuantity(", "createOrderActions(", ".change(", ".voidLine(", "tabButtons(", "Add items", "Close tab", "closedLine("]) assert.ok(tab.includes(name), name);
  assert.match(tab, /accessibilityLabel="[^"]*[Rr]eason/, "a labelled reason box for a void");
  // POS2's screen test still reads these.
  for (const name of ["tabView(", "renameTab(", "closeTab"]) assert.ok(tab.includes(name), name);
});

test("W4 the checkout screen: cash totals, tip, tendered with one-tap amounts, change, rounding, one key, then the receipt", () => {
  const co = read(CHECKOUT);
  for (const name of ["cashTotals(", "createCheckout(", "parseMoney(", "quickTendered(", "changeDue(", "signedCents(", "checkoutLabel(", "newCheckoutKey(", "receiptPath(", ".retry(", "STALE", "nothingOwed", "closedLine("]) assert.ok(co.includes(name), name);
  assert.match(co, /router\.replace\(/, "the receipt replaces checkout, so Back can't reopen a paid checkout");
  assert.match(co, /aria-live|accessibilityLiveRegion/);
});

test("W5 the receipt screen reads the receipt and shares it as text through React Native's Share", () => {
  const r = read(RECEIPT);
  for (const name of ["posClient.receipt(", "receiptView(", "receiptShareText(", "Share.share(", "isVenueClosed("]) assert.ok(r.includes(name), name);
  assert.match(r, /import \{[^}]*\bShare\b[^}]*\} from "react-native"/);
  assert.doesNotMatch(r, /expo-sharing|expo-file-system/, "no receipt file on the device (it carries a customer's name)");
});

test("G2 no card code: no card route, method, reader or Stripe in the new modules and screens", () => {
  const bad: string[] = [];
  for (const path of NEW_LIB) {
    if (!existsSync(join(here, path))) continue;
    if (/\bcard\b|stripe|terminal/i.test(noComments(read(path)))) bad.push(path);
  }
  for (const path of [ADD, CHECKOUT, RECEIPT, TAB]) {
    if (!existsSync(join(here, path))) continue;
    if (/stripe|terminal|card-payment|cardPayment|method:\s*"card"|"card"/i.test(noComments(read(path)))) bad.push(path);
  }
  assert.deepEqual(bad, []);
});

test("G3 only POS3 and POS4 routes: the new modules call no floor, table, rate or menu-changing route", () => {
  const client = noComments(read("lib/venue/pos-client.ts"));
  assert.doesNotMatch(client, /\/floor|\/tables|\/rates|\/table-time|\/card|\/terminal/);
  for (const path of NEW_LIB.filter((p) => p !== "lib/venue/pos-client.ts" && p !== "lib/venue/use-pos.ts")) {
    if (!existsSync(join(here, path))) continue;
    assert.doesNotMatch(noComments(read(path)), /api\.(get|post|patch|put|delete)\b/, `${path} goes through PosClient`);
  }
});
