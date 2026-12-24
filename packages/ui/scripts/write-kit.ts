// Writes src/kit.json: the kit read from theme.css as plain values, for code that can't read CSS
// variables (the web apps' browser-bar and manifest colours, the phone app's SVG wordmark).
// theme.css stays the only place a value is written; tests/kit.test.ts fails when kit.json is stale.
// Run: npm run kit (in packages/ui) after changing theme.css.
import { writeFileSync } from "node:fs";
import { readKit } from "../src/tailwind.ts";

const KIT_JSON = new URL("../src/kit.json", import.meta.url);

writeFileSync(KIT_JSON, `${JSON.stringify(readKit(), null, 2)}\n`);
console.log("wrote packages/ui/src/kit.json");
