import { defineConfig, globalIgnores } from "eslint/config";
import nextTs from "eslint-config-next/typescript";
import reactHooks from "eslint-plugin-react-hooks";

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

export default defineConfig([...nextTs, reactHooks.configs.flat.recommended, { rules: serverOnly }, globalIgnores([".expo/**", "dist/**"])]);
