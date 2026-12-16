// The links a director sends out, built in one place so the Share buttons and
// the QR code always point at the same pages.

/** The links a director can send out. "register" is for players signing up. */
export type ShareLink = "public" | "board" | "register" | "director";

/**
 * The public page where players sign up. Only `signupLink` makes one, so the
 * type alone keeps a director link (which carries the key) out of a QR code.
 */
export type SignupLink = string & { readonly __signupLink: true };

/**
 * The sign-up page anyone may open: the register page for a lives tournament,
 * the public sign-up board for a team event. It takes no key on purpose.
 */
export function signupLink(origin: string, kind: "lives" | "team", id: string): SignupLink {
  return `${origin}/${kind === "team" ? "live" : "join"}/${id}` as SignupLink;
}

/** Every link the Share buttons hand out. Only "director" carries the key. */
export function shareLink(which: ShareLink, at: { origin: string; route: string; id: string; key: string }): string {
  const live = `${at.origin}/live/${at.id}`;
  switch (which) {
    case "public":
      return live;
    case "board":
      return `${live}/board`;
    case "register":
      return signupLink(at.origin, "lives", at.id);
    case "director":
      return `${at.origin}/${at.route}/${at.id}#k=${at.key}`;
  }
}

/** A link as people read it out: no https:// in front. */
export const shortLink = (link: string) => link.replace(/^https?:\/\//, "");
