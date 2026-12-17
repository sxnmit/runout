import { defineConfig } from "eslint/config";
import nextTs from "eslint-config-next/typescript";

// Checks that came from review findings and lessons live in lint config and tests, not in
// role files. docs/process/checks-from-lessons.md lists each one and the finding behind it.

// Rules are pure functions: no UI, storage or network (AGENTS.md, Quality bar). Reviews kept
// asking for fixes to sit in a React-free module with plain inputs (#267, #270, #276).
const pure = {
  "no-restricted-imports": [
    "error",
    {
      patterns: [
        {
          group: ["react", "react-*", "react/*", "next", "next/*", "expo", "expo-*", "@runout/*", "@supabase/*", "postgres", "pg", "node:*"],
          message: "packages/domain holds pure rules: no UI, storage, network or other Runout packages.",
        },
      ],
    },
  ],
  "no-restricted-globals": [
    "error",
    ...["fetch", "localStorage", "sessionStorage", "window", "document", "navigator", "XMLHttpRequest", "WebSocket", "setTimeout", "setInterval"].map(
      (name) => ({ name, message: "packages/domain holds pure rules: pass what the rule needs in as an argument." }),
    ),
  ],
  // The time and the dice come in as arguments with a default, like `rng: Rng = Math.random`,
  // so tests and callers can fix them. Reading the clock inside a rule made tests flaky
  // (the '0199' search in signup.test.ts hit updatedAt) and hid stale-copy bugs (#276).
  "no-restricted-syntax": [
    "error",
    {
      selector: "CallExpression[callee.object.name='Date'][callee.property.name='now']:not(AssignmentPattern > CallExpression)",
      message: "Take the time as a parameter with a default (now = Date.now()) instead of reading the clock inside a rule.",
    },
    {
      selector: "NewExpression[callee.name='Date'][arguments.length=0]:not(AssignmentPattern > NewExpression)",
      message: "Take the time as a parameter with a default (now = new Date()) instead of reading the clock inside a rule.",
    },
    {
      selector: "CallExpression[callee.object.name='Math'][callee.property.name='random']",
      message: "Take an rng parameter (rng: Rng = Math.random) instead of calling Math.random inside a rule.",
    },
  ],
};

// ALLOWLIST, to be emptied by issue #287: engine.ts and teams.ts still read
// Date.now() inside createTournament, touch, the draw record, createTeamEvent and addTeam.
// Their other checks stay on.
const clockAllowlist = ["src/engine.ts", "src/teams.ts"];

// A catch-all default (or a final "return offline") hid new outcome kinds that another
// pull request added (Reviewer, #270 and #131/#250). Every switch over a union names each
// case, even when it has a default; the type checker supplies the union.
const exhaustive = {
  languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
  rules: {
    "@typescript-eslint/switch-exhaustiveness-check": ["error", { considerDefaultExhaustiveForUnions: false, requireDefaultForNonUnion: false }],
  },
};

export default defineConfig([
  ...nextTs,
  { files: ["src/**"], rules: pure },
  { files: ["src/**/*.ts"], ...exhaustive },
  { files: clockAllowlist, rules: { "no-restricted-syntax": ["error", pure["no-restricted-syntax"][3]] } },
]);
