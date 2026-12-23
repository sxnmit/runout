// Taking PR 355 (DMS6): its share sheet can answer "copied" when a browser has no share sheet.
// A team sign-up or director link shared there must say so, not end with nothing on screen.
import test from "node:test";
import assert from "node:assert/strict";
import { SHARE_FAILED, type FileSharer, type ShareAnswer } from "../components/director/export/export-view.ts";
import { LINK_COPIED, shareTeamLink } from "../components/director/team/team-view.ts";

// dms6-fixtures' fakeSharer answers only shared/dismissed/failed, so this one takes any answer.
function sharerAnswering(answer: ShareAnswer) {
  const texts: string[] = [];
  const sharer: Pick<FileSharer, "shareText"> = {
    async shareText(text) {
      texts.push(text);
      return answer;
    },
  };
  return { sharer, texts };
}

test("a team link that went to the clipboard says 'Link copied.'", async () => {
  const copied = sharerAnswering("copied");
  assert.equal(await shareTeamLink(copied.sharer, "https://example.test/live/abc12345"), LINK_COPIED);
  assert.deepEqual(copied.texts, ["https://example.test/live/abc12345"]);
  assert.equal(LINK_COPIED, "Link copied.");
  // The other answers are as before.
  assert.equal(await shareTeamLink(sharerAnswering("shared").sharer, "x"), null);
  assert.equal(await shareTeamLink(sharerAnswering("dismissed").sharer, "x"), null);
  assert.equal(await shareTeamLink(sharerAnswering("failed").sharer, "x"), SHARE_FAILED);
});
