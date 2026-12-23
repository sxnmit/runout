// A league team invite: /leagues/team/join#<code>. The join code rides in the link's fragment,
// which a browser never sends to a server and Expo Router never puts in route params, so the
// join screen reads the whole opened address and passes it here.
// PL8 (tests/pl8-contract.md, line 1). Stub: the Builder fills it in.

export const INVITE_PATH = "/leagues/team/join";

/** The join code from an invite link (https on LINK_HOST or runout://) or a pasted bare code, else null. */
export function inviteCodeFrom(input: string): string | null {
  void input;
  throw new Error("not built");
}
