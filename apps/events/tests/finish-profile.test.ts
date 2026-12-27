// The web's finish-your-account form (components/finish-profile.tsx over lib/finish-profile.ts),
// pressed for real:
//   - each box shows the version of its document from the server's reply, and Finish sends exactly
//     those versions with the ticks;
//   - a new version deployed while the form is open: the server refuses with nothing made, the form
//     reads the versions again, shows the new one with its box unticked, and the next Finish sends it;
//   - another tab finished the account meanwhile: the conflict answer shows that account.
import assert from "node:assert/strict";
import test from "node:test";
import type { AccountReply, CreateAccountBody, GetAccountReply } from "@runout/api/account-contract";
import type { AccountCall } from "@runout/api/account-client";
import { CONSENT_CHANGED, CURRENT_VERSIONS, MARKETING_BOX } from "@runout/domain/accounts";
import { dataUrl, fileUrl, loadModule, Mini, nodes, reactStub, settle, text, type El } from "./mini-react.ts";

type Kind = "terms" | "privacy" | "marketing";

/** The server as the route behaves: a sign-up naming anything but the current versions is refused (409 on `versions.<kind>`), nothing made. */
function server() {
  const current: Record<Kind, string> = { ...CURRENT_VERSIONS };
  const sent: CreateAccountBody[] = [];
  let made: AccountReply | null = null;
  const client = {
    create: async (body: CreateAccountBody): Promise<AccountCall<GetAccountReply>> => {
      sent.push(body);
      await new Promise((r) => setTimeout(r, 1));
      for (const kind of ["terms", "privacy"] as const) {
        const v = body.versions?.[kind];
        if (v === undefined) return { ok: false, code: "invalid", message: "no version", field: `versions.${kind}`, status: 400 };
        if (v !== current[kind]) return { ok: false, code: "conflict", message: CONSENT_CHANGED[kind], field: `versions.${kind}`, status: 409 };
      }
      // As the route does (D-A12): a marketing yes names the version of the words shown, only the current one.
      if (body.consents.marketing === true) {
        const v = body.versions?.marketing;
        if (v === undefined) return { ok: false, code: "invalid", message: "no version", field: "versions.marketing", status: 400 };
        if (v !== current.marketing) return { ok: false, code: "conflict", message: CONSENT_CHANGED.marketing, field: "versions.marketing", status: 409 };
      }
      made = {
        userId: "11111111-1111-4111-8111-111111111111",
        displayName: body.displayName,
        createdAt: "",
        updatedAt: "",
        roles: ["player"],
        players: [],
        consents: (["terms", "privacy", "marketing"] as const).map((kind) => ({ kind, version: current[kind], granted: kind === "marketing" ? body.consents.marketing === true : true, at: "", current: true })),
        needsConsent: false,
        versions: { ...current },
      };
      return { ok: true, data: { account: made, versions: { ...current } } };
    },
    get: async (): Promise<AccountCall<GetAccountReply>> => ({ ok: true, data: { account: made, versions: { ...current } } }),
  };
  return { client, current, sent, finishElsewhere: (a: AccountReply) => (made = a), made: () => made };
}

type Mod = { FinishProfile: (p: Record<string, unknown>) => El | null };

async function draw(versions: { terms: string; privacy: string } = { terms: CURRENT_VERSIONS.terms, privacy: CURRENT_VERSIONS.privacy }) {
  const holder: { current: Mini | null } = { current: null };
  const mod = await loadModule<Mod>("components/finish-profile.tsx", {
    ...reactStub(holder),
    "@runout/domain/accounts": import.meta.resolve("@runout/domain/accounts"),
    "@runout/api/account-consent": import.meta.resolve("@runout/api/account-consent"),
    "@/lib/finish-profile": fileUrl("lib/finish-profile.ts"),
  });
  const srv = server();
  const done: (AccountReply | null)[] = [];
  const props: Record<string, unknown> = { client: srv.client, email: "ann@example.com", versions, onDone: (a: AccountReply | null) => done.push(a) };
  const m = new Mini(() => ({ type: mod.FinishProfile, props }));
  holder.current = m;
  m.render();
  await settle();
  const inputs = () => nodes(m.tree).filter((x) => x.type === "input");
  const boxes = () => inputs().filter((x) => x.props.type === "checkbox");
  const type = (value: string) => (inputs().find((x) => x.props.type !== "checkbox")!.props.onChange as (e: unknown) => void)({ target: { value } });
  const tick = (i: number, checked = true) => (boxes()[i].props.onChange as (e: unknown) => void)({ target: { checked } });
  const submit = async () => {
    const form = nodes(m.tree).find((x) => x.type === "form")!;
    await (form.props.onSubmit as (e: unknown) => Promise<void>)({ preventDefault() {} });
    await settle(20);
  };
  return { m, srv, done, type, tick, boxes, submit, shown: () => text(m.tree) };
}

test("finish form: shows each document's version and sends exactly those with the ticks", async () => {
  const f = await draw();
  assert.match(f.shown(), new RegExp(`Terms of use: version ${CURRENT_VERSIONS.terms}`));
  assert.match(f.shown(), new RegExp(`Privacy notice: version ${CURRENT_VERSIONS.privacy}`));
  assert.deepEqual(f.boxes().map((b) => b.props.checked), [false, false, false], "every box starts unticked");
  f.type("Ann Lee");
  f.tick(0);
  f.tick(1);
  await f.submit();
  assert.deepEqual(f.srv.sent, [
    { displayName: "Ann Lee", consents: { terms: true, privacy: true, marketing: false }, versions: { terms: CURRENT_VERSIONS.terms, privacy: CURRENT_VERSIONS.privacy } },
  ]);
  assert.equal(f.done.length, 1);
  assert.equal(f.done[0]?.displayName, "Ann Lee");
});

test("finish form: the versions it shows and sends are the server's, not this build's", async () => {
  const f = await draw({ terms: "2027-02-01-lawyer", privacy: CURRENT_VERSIONS.privacy });
  assert.match(f.shown(), /Terms of use: version 2027-02-01-lawyer/);
  f.type("Ann");
  f.tick(0);
  f.tick(1);
  await f.submit();
  assert.equal(f.srv.sent[0].versions?.terms, "2027-02-01-lawyer");
});

test("finish form: a new version deploys while it is open: refused, nothing made, the form shows the new version unticked, the next Finish sends it", async () => {
  const f = await draw();
  f.type("Ann Lee");
  f.tick(0);
  f.tick(1);
  f.srv.current.privacy = "2027-01-05-lawyer";
  await f.submit();
  assert.equal(f.srv.made(), null, "no account with a version the person never saw");
  assert.deepEqual(f.done, [], "the form stays");
  assert.match(f.shown(), /Privacy notice: version 2027-01-05-lawyer/);
  assert.doesNotMatch(f.shown(), new RegExp(`Privacy notice: version ${CURRENT_VERSIONS.privacy}`));
  assert.match(f.shown(), /The privacy notice changed while you were reading/);
  assert.deepEqual(f.boxes().map((b) => b.props.checked), [true, false, false], "only the changed document's box is unticked");

  f.tick(1);
  await f.submit();
  assert.deepEqual(f.srv.sent.at(-1)?.versions, { terms: CURRENT_VERSIONS.terms, privacy: "2027-01-05-lawyer" });
  assert.equal(f.done.length, 1);
  assert.equal(f.srv.made()?.consents.find((c) => c.kind === "privacy")?.version, "2027-01-05-lawyer");
});

test("finish form: refused as changed but another tab finished the account meanwhile: shows that account", async () => {
  const f = await draw();
  f.type("Ann");
  f.tick(0);
  f.tick(1);
  f.srv.current.terms = "2027-01-05-lawyer";
  const other = { displayName: "Ann (other tab)" } as AccountReply;
  f.srv.finishElsewhere(other);
  await f.submit();
  assert.deepEqual(f.done, [other]);
});

test("finish form: a fast double Finish sends one sign-up", async () => {
  const f = await draw();
  f.type("Ann");
  f.tick(0);
  f.tick(1);
  const form = nodes(f.m.tree).find((x) => x.type === "form")!;
  const go = form.props.onSubmit as (e: unknown) => Promise<void>;
  await Promise.all([go({ preventDefault() {} }), go({ preventDefault() {} })]);
  await settle(20);
  assert.equal(f.srv.sent.length, 1);
});

test("useAccount: with no account yet, the finish form gets the server's versions, not this build's", async () => {
  const holder: { current: Mini | null } = { current: null };
  const g = globalThis as Record<string, unknown>;
  g.__fp_reply = { ok: true, data: { account: null, versions: { ...CURRENT_VERSIONS, terms: "2027-02-01-lawyer" } } };
  const mod = await loadModule<{ useAccount: () => { state: { kind: string; versions?: unknown } } }>("lib/use-account.ts", {
    ...reactStub(holder),
    "@runout/api/account-client": dataUrl(`export const accountClient = () => ({ get: async () => globalThis.__fp_reply });`),
    "@runout/api/account-consent": import.meta.resolve("@runout/api/account-consent"),
    "@runout/domain/accounts": import.meta.resolve("@runout/domain/accounts"),
    "./auth.ts": dataUrl(
      `export const authEnabled = true; export const authClient = () => ({ auth: { getSession: async () => ({ data: { session: { access_token: "t", user: { id: "u1", email: "ann@example.com" } } } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }), signOut: async () => ({}) } });`,
    ),
  });
  const seen: { kind: string; versions?: unknown }[] = [];
  const Probe = () => {
    seen.push(mod.useAccount().state);
    return null;
  };
  const m = new Mini(() => ({ type: Probe, props: {} }));
  holder.current = m;
  m.render();
  await settle(20);
  assert.deepEqual(seen.at(-1), {
    kind: "new",
    email: "ann@example.com",
    client: (seen.at(-1) as unknown as { client: unknown }).client,
    token: "t",
    versions: { terms: "2027-02-01-lawyer", privacy: CURRENT_VERSIONS.privacy },
    userId: "u1",
  });
});

test("finish form (D-A12): the marketing box draws the shared words, and a yes sends the version of those words", async () => {
  const f = await draw();
  assert.match(f.shown(), new RegExp(`${MARKETING_BOX.label} \\(optional\\)`));
  f.type("Ann Lee");
  f.tick(0);
  f.tick(1);
  f.tick(2);
  await f.submit();
  assert.deepEqual(f.srv.sent, [
    {
      displayName: "Ann Lee",
      consents: { terms: true, privacy: true, marketing: true },
      versions: { terms: CURRENT_VERSIONS.terms, privacy: CURRENT_VERSIONS.privacy, marketing: MARKETING_BOX.version },
    },
  ]);
  assert.equal(f.done.length, 1);
});

test("finish form (D-A12): new marketing words deployed while it was open: refused, nothing made, only the marketing box unticked, the next Finish goes", async () => {
  const f = await draw();
  f.type("Ann Lee");
  f.tick(0);
  f.tick(1);
  f.tick(2);
  f.srv.current.marketing = "2027-02-01-new-words";
  await f.submit();
  assert.equal(f.srv.made(), null, "no record of a yes to words this page didn't show");
  assert.deepEqual(f.done, []);
  assert.equal(f.srv.sent[0].versions?.marketing, MARKETING_BOX.version, "it sent the version of the words it drew");
  assert.match(f.shown(), /What marketing emails cover changed/);
  assert.deepEqual(f.boxes().map((b) => b.props.checked), [true, true, false], "only the marketing box is unticked");
  await f.submit();
  assert.deepEqual(f.srv.sent.at(-1)?.versions, { terms: CURRENT_VERSIONS.terms, privacy: CURRENT_VERSIONS.privacy }, "a no sends no marketing version");
  assert.equal(f.done.length, 1);
});
