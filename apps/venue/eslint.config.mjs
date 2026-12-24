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

// Architecture: screens and components reach data only through the venue server routes
// (app/api/v1), @runout/api/client and the rules in @runout/domain. A Supabase client or a
// database action in client code skips packages/api (AGENTS.md, Quality bar).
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
          message: "No Supabase client in screens or components: go through the server routes in app/api/v1.",
        },
        {
          group: ["**/packages/*/src/**", "@runout/*/src/**"],
          message: "Import a package by its exports (@runout/domain/venue), not its source files.",
        },
      ],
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
  // Errors a manager can cause are never swallowed (AGENTS.md); an empty catch must say why in a comment.
  "no-empty": ["error", { allowEmptyCatch: false }],
};

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  { files: ["app/**", "components/**", "lib/**"], ignores: ["app/api/**"], rules: clientArchitecture },
  { files: ["app/**", "components/**", "lib/**"], rules: syntaxBans },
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
