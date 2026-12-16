import { defineConfig } from "@playwright/test";

// Only for e2e/makeover-shots*.ts (before and after pictures for the UI makeover). They are
// not named *.spec.ts, so the e2e, screens and qa projects never run them.
export default defineConfig({
  testDir: "e2e",
  testMatch: "**/makeover-shots*.ts",
  workers: 1,
  reporter: "list",
  use: { baseURL: "http://localhost:3212" },
  webServer: { command: "npm run start -- -p 3212", url: "http://localhost:3212", reuseExistingServer: true },
});
