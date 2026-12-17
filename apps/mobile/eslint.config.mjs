import { defineConfig, globalIgnores } from "eslint/config";
import nextTs from "eslint-config-next/typescript";
import reactHooks from "eslint-plugin-react-hooks";

// Checks that came from review findings and lessons live in lint config and tests, not in
// role files. docs/process/checks-from-lessons.md lists each one and the finding behind it.

// Server modules hold the database login and must never reach a browser or a
// phone (docs/decisions/0006-logic-in-repo.md). Architecture: screens reach data only
// through lib/public-event.ts and the rules in @runout/domain, never a Supabase client or
// a database action of their own (AGENTS.md, Quality bar).
const clientArchitecture = {
  "no-restricted-imports": [
    "error",
    {
      paths: [
        {
          name: "@runout/api",
          message: "Database actions: the app reads the public event through lib/public-event.ts.",
        },
      ],
      patterns: [
        {
          group: ["@runout/api/server", "@runout/api/server/*", "@runout/api/testing", "@runout/db", "@runout/db/*", "postgres", "pg"],
          message: "Server-only module: client code talks to the server through @runout/api/client.",
        },
        {
          group: ["@supabase/*"],
          message: "No Supabase client in the app: read through lib/public-event.ts and the server routes.",
        },
        {
          group: ["**/packages/*/src/**", "@runout/*/src/**"],
          message: "Import a package by its exports (@runout/domain/engine), not its source files.",
        },
      ],
    },
  ],
  // An empty catch must say why in a comment (AGENTS.md: never fail silently).
  "no-empty": ["error", { allowEmptyCatch: false }],
};

export default defineConfig([
  ...nextTs,
  reactHooks.configs.flat.recommended,
  { rules: clientArchitecture },
  globalIgnores([".expo/**", "dist/**"]),
]);
