// The web account page's banner when the terms or the privacy notice changed
// (components/consent-banner.tsx over lib/consent-agree.ts), pressed for real:
//   - it shows only what changed, the version of each, read links, and a button naming only that;
//   - a yes sends the version the banner showed, one agreement on a fast double click;
//   - a new version deployed while the banner is up: the server refuses with nothing recorded, the
//     page reads the account again and the banner shows (and then sends) the new version;
//   - thanks only once the server stopped asking.
import assert from "node:assert/strict";
import test from "node:test";
import type { AccountReply } from "@runout/api/account-contract";
import type { AccountCall } from "@runout/api/account-client";
import { CONSENT_CHANGED, CURRENT_VERSIONS } from "@runout/domain/accounts";
import { fileUrl, loadModule, Mini, nodes, reactStub, settle, text, type El } from "./mini-react.ts";

type Kind = "terms" | "privacy" | "marketing";
const rec = (kind: Kind, granted: boolean, current = true) => ({ kind, version: current ? CURRENT_VERSIONS[kind] : "2026-01-01-old", granted, at: "2026-12-18T15:00:00.000Z", current });
const account = (a: Partial<AccountReply> = {}): AccountReply => ({
  userId: "11111111-1111-4111-8111-111111111111",
  displayName: "Ann Lee",
  createdAt: "",
  updatedAt: "",
  roles: ["player"],
  players: [],
  consents: [rec("terms", true), rec("privacy", true), rec("marketing", false)],
  needsConsent: false,
  versions: { ...CURRENT_VERSIONS },
  ...a,
});
const stalePrivacy = () => account({ consents: [rec("terms", true), rec("privacy", true, false)], needsConsent: true });
const staleBoth = () => account({ consents: [rec("terms", true, false), rec("privacy", true, false)], needsConsent: true });

/** The server as the route behaves: a yes naming anything but its current version is refused (409 on `version`), nothing recorded. */
function server(start: AccountReply) {
  const current: Record<Kind, string> = { ...CURRENT_VERSIONS };
  const sent: { kind: string; granted: boolean; version?: string }[] = [];
  const recorded: { kind: string; version: string }[] = [];
  let now = start;
  const view = (a: AccountReply): AccountReply => {
    const consents = a.consents.map((c) => ({ ...c, current: c.version === current[c.kind] }));
    return { ...a, consents, needsConsent: !["terms", "privacy"].every((k) => consents.some((c) => c.kind === k && c.granted && c.current)), versions: { ...current } };
  };
  const client = {
    setConsent: async (kind: string, granted: boolean, version?: string): Promise<AccountCall<{ account: AccountReply | null }>> => {
      sent.push(version === undefined ? { kind, granted } : { kind, granted, version });
      await new Promise((r) => setTimeout(r, 1));
      if (version !== current[kind as Kind]) return { ok: false, code: "conflict", message: CONSENT_CHANGED[kind as Kind], field: "version", status: 409 };
      recorded.push({ kind, version });
      now = view({ ...now, consents: now.consents.filter((c) => c.kind !== kind).concat([{ kind: kind as Kind, version, granted, at: "2026-12-26T12:00:00.000Z", current: true }]) });
      return { ok: true, data: { account: now } };
    },
    get: async (): Promise<AccountCall<{ account: AccountReply | null }>> => ({ ok: true, data: { account: view(now) } }),
  };
  return { client, current, sent, recorded };
}

type Mod = { ConsentBanner: (p: Record<string, unknown>) => El | null };

async function draw(start: AccountReply) {
  const holder: { current: Mini | null } = { current: null };
  const mod = await loadModule<Mod>("components/consent-banner.tsx", {
    ...reactStub(holder),
    "@runout/api/account-consent": import.meta.resolve("@runout/api/account-consent"),
    "@/lib/consent-agree": fileUrl("lib/consent-agree.ts"),
  });
  const srv = server(start);
  const changes: (AccountReply | null)[] = [];
  const said: (string | null)[] = [];
  const props: Record<string, unknown> = {
    client: srv.client,
    account: start,
    onChange: (a: AccountReply | null) => {
      changes.push(a);
      props.account = a;
      m.render();
    },
    say: (n: string | null) => said.push(n),
  };
  const m = new Mini(() => ({ type: mod.ConsentBanner, props }));
  holder.current = m;
  m.render();
  await settle();
  const button = () => {
    const b = nodes(m.tree).filter((x) => x.type === "button");
    assert.equal(b.length, 1, "one agree button");
    return b[0];
  };
  const press = async () => {
    (button().props.onClick as () => void)();
    await settle(20);
  };
  return { m, srv, changes, said, props, button, press, shown: () => text(m.tree), links: () => nodes(m.tree).filter((x) => x.type === "a").map((a) => [text(a), a.props.href]) };
}


test("banner: nothing when the server doesn't ask", async () => {
  const b = await draw(account());
  assert.equal(b.m.tree, null);
});

test("banner: only the changed document, its version, its read link, and a button naming only it", async () => {
  const b = await draw(stalePrivacy());
  assert.match(b.shown(), /The privacy notice changed\./);
  assert.match(b.shown(), new RegExp(`Privacy notice: version ${CURRENT_VERSIONS.privacy}`));
  assert.doesNotMatch(b.shown(), /Terms of use: version/);
  assert.deepEqual(b.links(), [["Read the privacy notice", "/privacy"]]);
  assert.equal(text(b.button()), "I agree to the new privacy notice");

  const both = await draw(staleBoth());
  assert.equal(text(both.button()), "I agree to the new terms and privacy notice");
  assert.deepEqual(both.links(), [["Read the terms", "/terms"], ["Read the privacy notice", "/privacy"]]);
  assert.match(both.shown(), new RegExp(`Terms of use: version ${CURRENT_VERSIONS.terms}`));
});

test("banner: a yes sends the version shown, once on a fast double click; thanks once the server stops asking", async () => {
  const b = await draw(staleBoth());
  (b.button().props.onClick as () => void)();
  (b.button().props.onClick as () => void)();
  await settle(20);
  assert.deepEqual(b.srv.sent, [
    { kind: "terms", granted: true, version: CURRENT_VERSIONS.terms },
    { kind: "privacy", granted: true, version: CURRENT_VERSIONS.privacy },
  ]);
  assert.equal(b.changes.length, 1);
  assert.equal(b.changes[0]?.needsConsent, false);
  assert.deepEqual(b.said, [null, "Thanks. You agreed to the new terms and privacy notice."]);
  assert.equal(b.m.tree, null, "the banner goes");
});

test("banner: a new version deploys while it is up: refused, nothing recorded, the page reads again, shows the new version and sends it next", async () => {
  const b = await draw(stalePrivacy());
  b.srv.current.privacy = "2027-01-05-lawyer";
  await b.press();
  assert.deepEqual(b.srv.recorded, [], "no agreement to a version the person didn't see");
  assert.deepEqual(b.srv.sent, [{ kind: "privacy", granted: true, version: CURRENT_VERSIONS.privacy }]);
  assert.deepEqual(b.said, [null, CONSENT_CHANGED.privacy]);
  assert.equal(b.changes.length, 1, "the account read again");
  assert.equal(b.changes[0]?.versions.privacy, "2027-01-05-lawyer");
  assert.match(b.shown(), /Privacy notice: version 2027-01-05-lawyer/);
  assert.doesNotMatch(b.shown(), new RegExp(CURRENT_VERSIONS.privacy));

  await b.press();
  assert.deepEqual(b.srv.recorded, [{ kind: "privacy", version: "2027-01-05-lawyer" }]);
  assert.equal(b.said.at(-1), "Thanks. You agreed to the new privacy notice.");
});

test("banner: the terms saved but the privacy notice changed meanwhile: the terms yes stands and the banner then asks only for the new privacy notice", async () => {
  const b = await draw(staleBoth());
  b.srv.current.privacy = "2027-01-05-lawyer";
  await b.press();
  assert.deepEqual(b.srv.recorded, [{ kind: "terms", version: CURRENT_VERSIONS.terms }]);
  assert.equal(text(b.button()), "I agree to the new privacy notice");
  assert.match(b.shown(), /Privacy notice: version 2027-01-05-lawyer/);
});

test("banner: if the server still asks after a yes, no thanks: it says so and the banner stays", async () => {
  const b = await draw(stalePrivacy());
  const real = b.srv.client.setConsent;
  b.srv.client.setConsent = async (...a) => {
    const r = await real(...a);
    return r.ok && r.data.account ? { ok: true, data: { account: { ...r.data.account, needsConsent: true } } } : r;
  };
  await b.press();
  assert.match(String(b.said.at(-1)), /still needs your agreement to the newest version/);
  assert.ok(!b.said.some((s) => s?.startsWith("Thanks")));
  assert.notEqual(b.m.tree, null, "the banner stays");
});
