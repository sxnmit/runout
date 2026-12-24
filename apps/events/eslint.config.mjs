import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

// Checks that came from review findings and lessons live in lint config and tests, not in
// role files. docs/process/checks-from-lessons.md lists each one and the finding behind it.

// Server modules hold the database login and must never reach a browser or a
// phone (docs/decisions/0006-logic-in-repo.md).
const serverOnly = [
  {
    group: ["@runout/api/server", "@runout/api/server/*", "@runout/api/testing", "@runout/db", "@runout/db/*", "postgres", "pg"],
    message: "Server-only module: client code talks to the server through @runout/api/client.",
  },
];

// Architecture: screens, components and hooks reach data only through the app's data layer
// (lib/store.ts, lib/signup-api.ts), @runout/api/client and the rules in @runout/domain.
// A new Supabase client or database action in client code skips packages/api
// (AGENTS.md, "New database actions go through packages/api").
const clientArchitecture = {
  "no-restricted-imports": [
    "error",
    {
      paths: [
        {
          name: "@runout/api",
          message: "Database actions: client code calls the server through @runout/api/client (types: @runout/api/contract).",
        },
      ],
      patterns: [
        ...serverOnly,
        {
          group: ["@supabase/*"],
          message: "No Supabase client in screens, components or hooks: go through @runout/api/client and the server routes.",
        },
        {
          group: ["**/packages/*/src/**", "@runout/*/src/**"],
          message: "Import a package by its exports (@runout/domain/engine), not its source files.",
        },
      ],
    },
  ],
};

// ALLOWLIST, to be emptied by issue #286: the old direct Supabase calls behind the
// director's save and load and the public sign-up page, kept as a fallback until each logic
// migration slice's close-out (AGENTS.md, Quality bar). Only these two files may import
// @supabase/supabase-js or @runout/api; server-only modules stay banned here too.
const legacyDataLayer = ["lib/store.ts", "lib/signup-api.ts"];

// PERMANENT, not part of #286's list: the sign-in client. Signing up, in and out, password
// reset and the emailed links talk to Supabase Auth from the browser (decision D-A, Accounts
// area). This file may import @supabase/supabase-js for auth only, never to read or write a
// table; @runout/api, server-only modules and package source files stay banned here.
const authClient = ["lib/auth.ts"];
const authClientImports = {
  "no-restricted-imports": [
    "error",
    {
      paths: clientArchitecture["no-restricted-imports"][1].paths,
      patterns: clientArchitecture["no-restricted-imports"][1].patterns.filter((p) => !p.group.includes("@supabase/*")),
    },
  ],
};

// Sign-in session only (drills, issue #293): lib/practice-auth.ts may import supabase-js to
// read the player's stored sign-in and hand its access token to @runout/api/client. No data
// access here; it goes once the Accounts area ships a sign-in client (ASSUMED, medium).
const sessionReader = ["lib/practice-auth.ts"];
const sessionReaderImports = {
  "no-restricted-imports": [
    "error",
    {
      paths: clientArchitecture["no-restricted-imports"][1].paths,
      patterns: clientArchitecture["no-restricted-imports"][1].patterns.filter((p) => !p.group.includes("@supabase/*")),
    },
  ],
};

const syntaxBans = {
  "no-restricted-syntax": [
    "error",
    {
      // A live region mounted together with its text is usually not read out (Engineer and
      // UI QA lessons, #166 and #278). Keep the region mounted and change what is inside it.
      selector:
        ":matches(LogicalExpression, ConditionalExpression) > JSXElement > JSXOpeningElement > JSXAttribute[name.name='aria-live']",
      message: "Keep an aria-live region mounted (empty when there is nothing to say) and fill it; one rendered with its text is not announced.",
    },
  ],
  // Errors a director can cause are never swallowed (AGENTS.md); an empty catch must say why in a comment.
  "no-empty": ["error", { allowEmptyCatch: false }],
};

// A catch-all default (or a final "return offline") hid new save outcomes that another
// pull request added (Reviewer, #270 and #131/#250). Every switch over a union in the data
// layer names each case, even when it has a default; the type checker supplies the union.
// Typed lint runs on lib/ only, to keep lint's memory low on the shared gate machine.
const exhaustive = {
  languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
  rules: {
    "@typescript-eslint/switch-exhaustiveness-check": ["error", { considerDefaultExhaustiveForUnions: false, requireDefaultForNonUnion: false }],
  },
};

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  { files: ["app/**", "components/**", "lib/**"], ignores: ["app/api/**"], rules: clientArchitecture },
  { files: legacyDataLayer, rules: { "no-restricted-imports": ["error", { patterns: serverOnly }] } },
  { files: authClient, rules: authClientImports },
  { files: sessionReader, rules: sessionReaderImports },
  { files: ["app/**", "components/**", "lib/**"], rules: syntaxBans },
  { files: ["lib/**/*.ts"], ...exhaustive },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
