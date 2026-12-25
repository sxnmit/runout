// lib/copy-text.ts: the web build's clipboard, used by the team tools' Copy link button.
import assert from "node:assert/strict";
import test from "node:test";
import { copyText } from "../lib/copy-text.ts";

test("copyText hands the text to the clipboard once and answers copied", async () => {
  const got: string[] = [];
  assert.equal(await copyText("https://x.test/a", { clipboard: { writeText: async (t) => void got.push(t) } }), "copied");
  assert.deepEqual(got, ["https://x.test/a"]);
});

test("copyText answers failed with no clipboard, or when the browser refuses", async () => {
  assert.equal(await copyText("x", {}), "failed");
  assert.equal(await copyText("x", undefined), "failed");
  assert.equal(
    await copyText("x", {
      clipboard: {
        writeText: async () => {
          throw new Error("NotAllowedError");
        },
      },
    }),
    "failed",
  );
});

test("copyText with no navigator passed uses the browser's own (globalThis.navigator), the path the screens take", async (t) => {
  const was = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  t.after(() => {
    if (was) Object.defineProperty(globalThis, "navigator", was);
    else delete (globalThis as { navigator?: unknown }).navigator;
  });
  const got: string[] = [];
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { clipboard: { writeText: async (s: string) => void got.push(s) } } });
  assert.equal(await copyText("https://x.test/join#Abc_def-1234"), "copied");
  assert.deepEqual(got, ["https://x.test/join#Abc_def-1234"]);
  // The phone (no clipboard on its navigator) answers failed, and so does a page with no navigator.
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: {} });
  assert.equal(await copyText("x"), "failed");
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: undefined });
  assert.equal(await copyText("x"), "failed");
});
