import { test } from "node:test";
import assert from "node:assert/strict";
import config from "../next.config.ts";

// Permissions-Policy belongs to the document the browser first loaded. An in-app
// link to /venues keeps that document, so "Use my location" works only if every
// page that can link there already allows geolocation for this site.

type Rule = { source: string; headers: { key: string; value: string }[] };

function matches(source: string, path: string): boolean {
  // Only the shapes next.config.ts uses: plain paths and "(.*)".
  assert.match(source, /^[\w/.\-]*(\(\.\*\))?$/, `unexpected header source ${source}; teach this test about it`);
  const [head, wild] = source.split("(.*)");
  const literal = head.replace(/[.]/g, "\\.");
  return new RegExp(`^${literal}${wild === undefined ? "" : ".*"}$`).test(path);
}

async function policyFor(path: string): Promise<string | undefined> {
  const rules = (await config.headers!()) as Rule[];
  let value: string | undefined;
  for (const rule of rules) {
    if (!matches(rule.source, path)) continue;
    for (const h of rule.headers) if (h.key.toLowerCase() === "permissions-policy") value = h.value;
  }
  return value;
}

const pages = ["/", "/me", "/account", "/t/e1", "/join/e1", "/events", "/venues", "/venues/v1", "/venues/manage", "/venues/manage/v1"];

test("every page allows geolocation for this site only, so Use my location works after an in-app link", async () => {
  for (const path of pages) {
    const policy = await policyFor(path);
    assert.ok(policy, `${path} has no Permissions-Policy`);
    assert.match(policy, /(^|, )geolocation=\(self\)(,|$)/, `${path}: ${policy}`);
  }
});

test("camera and microphone stay off on every page", async () => {
  for (const path of pages) {
    const policy = (await policyFor(path)) ?? "";
    assert.match(policy, /(^|, )camera=\(\)(,|$)/, `${path}: ${policy}`);
    assert.match(policy, /(^|, )microphone=\(\)(,|$)/, `${path}: ${policy}`);
  }
});

test("no page gets its own Permissions-Policy, since the first page loaded decides for the whole visit", async () => {
  const rules = (await config.headers!()) as Rule[];
  const values = rules.flatMap((r) => r.headers.filter((h) => h.key.toLowerCase() === "permissions-policy").map((h) => `${r.source} ${h.value}`));
  assert.equal(values.length, 1, values.join("\n"));
});
