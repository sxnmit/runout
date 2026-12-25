// lib/copy-text.ts: the web build's clipboard, used by the share helper and the Copy link button.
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
