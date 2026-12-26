// Sharing a team's join link, the same way on every screen that shows one (the captain's Join
// link card and the "team is in" screen after registering). Share opens the share sheet; on the
// web build with no share sheet it copies the link instead. A person who closes the share sheet
// chose not to share, so nothing is copied and nothing is said (as the director's share helper,
// components/director/export/share-sheet.ts, treats AbortError). Copy link (web build only)
// copies through lib/copy-text.ts. Pure: the share call and the clipboard are passed in.

/** What the screen says after the link was copied. */
export const JOIN_LINK_COPIED = "Link copied. Paste it to your team.";
/** What it says when the browser wouldn't copy it. */
export const JOIN_LINK_COPY_BY_HAND = "Couldn't copy it here. Select the link above and copy it.";

/** lib/copy-text.ts's copyText, or a stand-in. */
export type Copier = (text: string) => Promise<"copied" | "failed">;

/** The share sheet's message for a team's join link. */
export function joinLinkMessage(teamName: string, link: string) {
  return { message: `Join ${teamName} on Runout: ${link}`, url: link, title: `Join ${teamName}` };
}

/** True for the browser's "the person closed the share sheet" refusal. */
export function isDismissed(e: unknown): boolean {
  return typeof e === "object" && e !== null && (e as { name?: unknown }).name === "AbortError";
}

/** Copies the link and answers what to say. */
export async function copyJoinLink(link: string, copy: Copier): Promise<string> {
  return (await copy(link)) === "copied" ? JOIN_LINK_COPIED : JOIN_LINK_COPY_BY_HAND;
}

/**
 * Opens the share sheet. Answers null when it opened or the person closed it (nothing to say,
 * nothing copied), else copies the link (a browser with no share sheet) and answers what to say.
 */
export async function shareJoinLink(share: () => Promise<unknown>, link: string, copy: Copier): Promise<string | null> {
  try {
    await share();
    return null;
  } catch (e) {
    if (isDismissed(e)) return null;
    return copyJoinLink(link, copy);
  }
}
