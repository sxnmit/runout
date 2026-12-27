// The account page's marketing box on the web (decision 0033 D-A12): a yes sends the version of the
// words the box shows, through the shared account client; a no sends none.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { accountClient } from "@runout/api/account-client";
import { ConsentBody } from "@runout/api/account-contract";
import { MARKETING_BOX } from "@runout/domain/accounts";
import { sendMarketing } from "../lib/marketing.ts";

function recorder() {
  const seen: { method: string; path: string; body: unknown }[] = [];
  const fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    seen.push({ method: init?.method ?? "GET", path: new URL(String(url), "http://localhost").pathname, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return new Response(JSON.stringify({ data: { account: null, versions: {} } }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof globalThis.fetch;
  return { seen, client: accountClient("token", { fetch }) };
}

test("marketing box: a yes sends { granted: true, version } with the version of the words shown; a no sends { granted: false }", async () => {
  const r = recorder();
  await sendMarketing(r.client, true);
  await sendMarketing(r.client, false);
  assert.deepEqual(r.seen, [
    { method: "PUT", path: "/api/v1/account/consents/marketing", body: { granted: true, version: MARKETING_BOX.version } },
    { method: "PUT", path: "/api/v1/account/consents/marketing", body: { granted: false } },
  ]);
  for (const s of r.seen) assert.ok(ConsentBody.safeParse(s.body).success);
});

test("marketing box: the account page's box goes through sendMarketing and draws the shared words; no web form types its own", () => {
  const account = readFileSync(new URL("../components/account.tsx", import.meta.url), "utf8");
  assert.match(account, /onChange=\{\(e\) => act\(\(\) => sendMarketing\(client, e\.target\.checked\), \(d\) => onChange\(d\.account\)\)\} \/> \{marketingLabel\(\)\}/);
  assert.doesNotMatch(account, /setConsent\("marketing"/, "nothing else sends a marketing change");
  for (const file of ["../components/account.tsx", "../components/finish-profile.tsx"]) {
    assert.doesNotMatch(readFileSync(new URL(file, import.meta.url), "utf8"), /Email me about new events/, `${file} types the marketing words itself`);
  }
});
