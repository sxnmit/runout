import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// #271: on the draw's cards, a name too long for its card was cut off at both ends, so a
// player couldn't check their own name. The name now sits in its own box that wraps to two
// lines and, only past that, ends in an ellipsis at the end. These read the stylesheet and
// the card's markup, since there is no browser in the unit tests; e2e/lives.spec.ts checks
// the same in a browser at 500 px and on a laptop.

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const uncomment = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");
const globals = uncomment(read("../app/globals.css"));
// The shared theme, for the page and card padding around the deck.
const theme = uncomment(read("../../../packages/ui/src/theme.css"));
const draw = read("../components/draw.tsx");

/** The bodies of every rule whose selector is exactly this one. */
function rules(selector: string, sheet = globals): string[] {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return [...sheet.matchAll(new RegExp(`(?:^|[}{])\\s*${escaped}\\s*\\{([^}]*)\\}`, "g"))].map((m) => m[1]);
}

/** A property's value in the rules with exactly this selector, the last one winning, or null. */
function prop(selector: string, name: string, sheet = globals): string | null {
  let value: string | null = null;
  for (const body of rules(selector, sheet)) {
    const decl = new RegExp(`(?:^|;)\\s*${name.replace(/[-]/g, "\\-")}\\s*:\\s*([^;]+);`).exec(body);
    if (decl) value = decl[1].trim();
  }
  return value;
}

function px(value: string | null): number {
  const m = /^([\d.]+)px$/.exec(value ?? "");
  assert.ok(m, `not a px length: ${value}`);
  return Number(m[1]);
}

test("the card's name has its own box inside the face", () => {
  assert.match(draw, /<span className="pcard-face">\s*<span className="pcard-name">\{name\}<\/span>\s*<\/span>/);
});

test("the face itself doesn't try to cut the name: a centred flex line spills out at both ends", () => {
  assert.equal(prop(".pcard-face", "display"), "flex");
  assert.equal(prop(".pcard-face", "white-space"), null);
  assert.equal(prop(".pcard-face", "text-overflow"), null);
  assert.equal(prop(".pcard-face", "overflow"), null);
});

test("a long name wraps to two lines and only then ends in an ellipsis, with its start showing", () => {
  assert.equal(prop(".pcard-name", "display"), "-webkit-box");
  assert.equal(prop(".pcard-name", "-webkit-box-orient"), "vertical");
  assert.equal(prop(".pcard-name", "-webkit-line-clamp"), "2");
  assert.equal(prop(".pcard-name", "line-clamp"), "2");
  assert.equal(prop(".pcard-name", "overflow"), "hidden");
  assert.equal(prop(".pcard-name", "min-width"), "0");
  assert.equal(prop(".pcard-name", "max-width"), "100%");
  assert.equal(prop(".pcard-name", "text-align"), "center");
  // A name with no spaces breaks inside the word rather than running off the card.
  assert.equal(prop(".pcard-name", "overflow-wrap"), "anywhere");
  // Not nowrap: that would keep it on one line.
  assert.equal(prop(".pcard-name", "white-space"), null);
});

test("two lines fit in every card with room above and below, so cards keep one height", () => {
  const card = px(prop(".pcard", "height"));
  const font = px(prop(".pcard-face", "font-size"));
  const lineHeight = Number(prop(".pcard-name", "line-height"));
  // The design checklist: line spacing of at least 1.4, and two-line text not touching its box.
  assert.ok(lineHeight >= 1.4, `line height ${lineHeight}`);
  const border = 1;
  const room = (card - 2 * border - 2 * font * lineHeight) / 2;
  assert.ok(room >= 4, `only ${room.toFixed(1)}px above and below two lines`);
  // The fixed height is what keeps the layout steady: a long name grows nothing.
  assert.equal(prop(".pcard", "min-height"), null);
  // The deck's card backs are the same cards.
  assert.equal(px(prop(".deck .pcard-back", "height")), card);
  assert.ok(px(prop(".slot-row", "min-height")) >= card);
});

test("on the big screen a name stays on one line and ends in an ellipsis, never cut at both ends", () => {
  assert.equal(prop(".board-draw .pcard-face", "display"), "block");
  assert.equal(prop(".board-draw .pcard-name", "display"), "block");
  assert.equal(prop(".board-draw .pcard-name", "white-space"), "nowrap");
  assert.equal(prop(".board-draw .pcard-name", "text-overflow"), "ellipsis");
  assert.equal(prop(".board-draw .pcard-name", "-webkit-line-clamp"), "none");
  // overflow: hidden comes from the base .pcard-name rule.
  assert.equal(prop(".pcard-name", "overflow"), "hidden");
});

// UI QA on #273: in the live view at 1440 px the deck's columns stayed about 104 px wide, so
// "Bartholomew" broke inside the word ("Bartholome / w"). The same happened on a 390 px phone.
// A first name should only break inside the word when it is longer than the card.

/** The first and second numbers of a padding shorthand: top and left/right. */
function inline(padding: string | null): number {
  const parts = (padding ?? "").split(/\s+/);
  return px(parts[1] ?? parts[0]);
}

/** The deck's columns in a viewport this wide, worked out the way auto-fill does it. */
function deckColumns(viewport: number, app: string) {
  const appWidth = Math.min(viewport, px(prop(app, "max-width", app === ".app" ? theme : globals)));
  const page = inline(prop(".content", "padding"));
  const card = inline(prop(".card", "padding", theme)) + px(prop(".card", "border", theme)?.split(" ")[0] ?? null);
  const width = appWidth - 2 * page - 2 * card;
  const gap = px(prop(".cards-grid", "gap"));
  const tracks = /^repeat\(auto-fill, minmax\((.+), 1fr\)\)$/.exec(prop(".cards-grid", "grid-template-columns") ?? "");
  assert.ok(tracks, `not an auto-fill grid: ${prop(".cards-grid", "grid-template-columns")}`);
  // Either "128px" or "min(128px, 50% - 4px)".
  const least = /^(?:([\d.]+)px|min\(([\d.]+)px, ([\d.]+)% - ([\d.]+)px\))$/.exec(tracks[1]);
  assert.ok(least, `unexpected column minimum: ${tracks[1]}`);
  const min = least[1] ? Number(least[1]) : Math.min(Number(least[2]), (width * Number(least[3])) / 100 - Number(least[4]));
  const count = Math.max(1, Math.floor((width + gap) / (min + gap)));
  return { count, column: (width - (count - 1) * gap) / count };
}

const screens = [
  { name: "small phone (320)", viewport: 320, app: ".app" },
  { name: "phone (390)", viewport: 390, app: ".app" },
  { name: "remote browser (500)", viewport: 500, app: ".app" },
  { name: "director at 1440", viewport: 1440, app: ".app" },
  { name: "live view at 1280", viewport: 1280, app: ".app.wide" },
  { name: "live view at 1440", viewport: 1440, app: ".app.wide" },
];

test("a long first name fits on one line in the deck at every width", () => {
  const font = px(prop(".pcard-face", "font-size"));
  // Inter SemiBold sets Bartholomew at about 6.4em and Krishnamurthy at about 7.2em.
  const needed = 7.2 * font;
  const faceSides = 2 * inline(prop(".pcard-face", "padding")) + 2 * px(prop(".pcard-face", "border")?.split(" ")[0] ?? null);
  for (const s of screens) {
    const { column } = deckColumns(s.viewport, s.app);
    const room = column - faceSides;
    assert.ok(room >= needed, `${s.name}: ${room.toFixed(1)}px for the name, a 13-letter name needs ${needed.toFixed(1)}px`);
  }
});

test("the deck keeps 3 columns in the 480 px app and at least 2 on any phone", () => {
  assert.equal(deckColumns(500, ".app").count, 3);
  for (const viewport of [320, 360, 390]) assert.ok(deckColumns(viewport, ".app").count >= 2, `${viewport} px`);
});
