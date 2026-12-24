// The design kit: Runout's one dark theme as plain values, read from the token file
// (packages/ui/src/theme.css), so the web apps (CSS variables) and the phone app
// (NativeWind classes, which need real values) use the same numbers. theme.css stays the
// only place a colour is written (docs/design/theme.md, .github/scripts/theme-check.mjs);
// this file only reads it. Pure: no file access, so tests and build tools can pass any text.

export const TYPE_STEPS = ["caption", "small", "body", "subhead", "title", "display"] as const;
export type TypeStep = (typeof TYPE_STEPS)[number];

/** Steps that are headings get the tight heading line height; the rest get the body one. */
const HEADING_STEPS: ReadonlySet<TypeStep> = new Set(["subhead", "title", "display"]);

export const SPACE_STEPS = [1, 2, 3, 4, 5, 6] as const;

export type Kit = {
  color: {
    ground: string;
    card: string;
    raised: string;
    /** Table felt: a surface for things that are a table (tiles, the live strip, the hall hero). */
    felt: string;
    /** Quiet divider between list rows. */
    line: string;
    /** Edge of fields and controls: 3:1 or more against every surface (D16). */
    edge: string;
    ink: string;
    muted: string;
    accent: string;
    accentInk: string;
    accentSoft: string;
    accentStrong: string;
    status: { live: string; ok: string; caution: string; danger: string };
    /** Pool ball colours 1 to 8, for lives only. */
    balls: string[];
    ballFace: string;
    ballInk: string;
    ballRing: string;
  };
  /** Font size and line height in px for each step of the type scale. */
  type: Record<TypeStep, { size: number; lineHeight: number }>;
  /** The spacing scale in px: 4, 8, 12, 16, 24, 32. */
  space: number[];
  radius: { control: number; box: number; pill: number };
};

/** The custom properties of one `selector {` block, in order. Empty when the block is not there. */
function block(css: string, selector: string): Map<string, string> {
  const out = new Map<string, string>();
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const at = text.split("\n").findIndex((line) => line.trim() === `${selector} {`);
  if (at < 0) return out;
  const body = text.split("\n").slice(at + 1).join("\n").split("}")[0];
  for (const m of body.matchAll(/--([a-z0-9-]+)\s*:\s*([^;]+);/g)) out.set(m[1], m[2].trim());
  return out;
}

/**
 * Every custom property of the dark theme: the plain `:root` block with the dark block laid
 * over it. Once dark is the only `:root` block (slice 1) the overlay is simply empty.
 * `var(--x)` values are followed to the value they name.
 */
export function darkTokens(css: string): Map<string, string> {
  const tokens = block(css, ":root");
  if (!tokens.size) throw new Error("theme.css has no :root block");
  for (const [k, v] of block(css, ':root[data-theme="dark"]')) tokens.set(k, v);
  const resolve = (value: string, seen: Set<string>): string =>
    value.replace(/var\(--([a-z0-9-]+)\)/g, (_, name: string) => {
      if (seen.has(name)) throw new Error(`theme.css: --${name} refers to itself`);
      const next = tokens.get(name);
      if (next === undefined) throw new Error(`theme.css: var(--${name}) names no token`);
      return resolve(next, new Set([...seen, name]));
    });
  for (const [k, v] of tokens) tokens.set(k, resolve(v, new Set([k])));
  return tokens;
}

/** The kit from the token file's text. Throws, naming the token, when one is missing or malformed. */
export function parseKit(css: string): Kit {
  const tokens = darkTokens(css);
  // Pool balls keep their true colours on the dark theme (Dec 16 mockups); the dark-mode
  // tints of balls 2 to 4 in the dark block go with slice 2, so read the balls from :root.
  const base = block(css, ":root");
  const colour = (name: string) => {
    const v = tokens.get(name);
    if (!v || !/^#[0-9a-fA-F]{6}$/.test(v)) throw new Error(`theme.css: --${name} must be a #rrggbb colour (found ${v ?? "nothing"})`);
    return v.toLowerCase();
  };
  const px = (name: string) => {
    const v = tokens.get(name);
    const m = v ? /^(\d+(?:\.\d+)?)px$/.exec(v) : null;
    if (!m) throw new Error(`theme.css: --${name} must be a px length (found ${v ?? "nothing"})`);
    return Number(m[1]);
  };
  const number = (name: string) => {
    const v = Number(tokens.get(name));
    if (!Number.isFinite(v) || v <= 0) throw new Error(`theme.css: --${name} must be a plain number`);
    return v;
  };
  const leading = { body: number("leading-body"), heading: number("leading-heading") };
  const type = Object.fromEntries(
    TYPE_STEPS.map((step) => {
      const size = px(`type-${step}`);
      // React Native wants line height in px, so round it here once for both apps.
      return [step, { size, lineHeight: Math.round(size * (HEADING_STEPS.has(step) ? leading.heading : leading.body)) }];
    }),
  ) as Kit["type"];
  return {
    color: {
      ground: colour("ground"),
      card: colour("card"),
      raised: colour("raised"),
      felt: colour("felt"),
      line: colour("line"),
      edge: colour("edge"),
      ink: colour("ink"),
      muted: colour("muted"),
      accent: colour("accent"),
      accentInk: colour("accent-ink"),
      accentSoft: colour("accent-soft"),
      accentStrong: colour("accent-strong"),
      status: { live: colour("status-live"), ok: colour("status-ok"), caution: colour("status-caution"), danger: colour("status-danger") },
      balls: [1, 2, 3, 4, 5, 6, 7, 8].map((n) => {
        const v = base.get(`ball-${n}`);
        if (!v || !/^#[0-9a-fA-F]{6}$/.test(v)) throw new Error(`theme.css: --ball-${n} must be a #rrggbb colour in :root`);
        return v.toLowerCase();
      }),
      ballFace: colour("ball-face"),
      ballInk: colour("ball-ink"),
      ballRing: colour("ball-ring"),
    },
    type,
    space: SPACE_STEPS.map((n) => px(`space-${n}`)),
    radius: { control: px("radius-control"), box: px("radius-box"), pill: px("radius-pill") },
  };
}

/** WCAG 2.x contrast ratio of two #rrggbb colours. */
export function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  const [x, y] = [lum(a), lum(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
