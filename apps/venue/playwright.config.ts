import { defineConfig } from "@playwright/test";

// Not the events app's port, so both apps' tests can run at once.
const PORT = 3220;

// Run with `npm run test:e2e`, which builds first.
export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL: `http://localhost:${PORT}`,
    viewport: { width: 390, height: 844 },
    // Locally, use the Chrome already installed. CI installs Playwright's Chromium.
    channel: process.env.CI ? undefined : "chrome",
    launchOptions: { args: process.env.PW_CHROME_ARGS?.split(" ") ?? [] },
    trace: "retain-on-failure",
  },
  projects: [
    { name: "e2e", testIgnore: "**/screens.spec.ts" },
    // Pictures for pull requests (`npm run screens`, CI's screenshots job), on the same settings as apps/events.
    {
      name: "screens",
      testMatch: "**/screens.spec.ts",
      use: { colorScheme: "light", timezoneId: "America/Toronto", locale: "en-CA", reducedMotion: "reduce" },
    },
  ],
  webServer: {
    command: `npm run start -- -p ${PORT}`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
  },
});
