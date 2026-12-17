import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

// Server modules hold the database login and must never reach a browser or a
// phone (docs/decisions/0006-logic-in-repo.md).
const serverOnly = {
  "no-restricted-imports": [
    "error",
    {
      patterns: [
        {
          group: ["@runout/api/server", "@runout/api/server/*", "@runout/api/testing", "@runout/db/*"],
          message: "Server-only module: client code talks to the server through @runout/api/client.",
        },
      ],
    },
  ],
};

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  { files: ["app/**", "components/**", "lib/**"], ignores: ["app/api/**"], rules: serverOnly },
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
