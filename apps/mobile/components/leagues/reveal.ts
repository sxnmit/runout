// Brings a step that just opened (a confirm with its buttons) into view, so a press near the
// bottom of a long page never leaves the next button below the fold. On the web build a View's
// ref is the page element, which scrolls itself; on a phone the screen scrolls as before.

type Scrollable = { scrollIntoView?: (options?: { block?: "nearest" | "start" | "center" | "end"; behavior?: "auto" | "smooth" }) => void };

/** Scrolls the page the least it can so the whole node shows. Does nothing for a node that can't. */
export function reveal(node: unknown): void {
  const el = node as Scrollable | null;
  if (el && typeof el.scrollIntoView === "function") el.scrollIntoView({ block: "nearest", behavior: "smooth" });
}
