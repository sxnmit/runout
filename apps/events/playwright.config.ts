import { defineConfig } from "@playwright/test";

const PORT = 3210;

// Run with `npm run test:e2e`, which builds first. Tests drive the production
// build, since the service worker only registers there.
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
    // The browser tests `npm run check` runs.
    { name: "e2e", testIgnore: ["**/screens.spec.ts", "**/qa.spec.ts"] },
    // Pictures of the main screens for pull requests (`npm run screens`, CI's screenshots job).
    // Light theme, Toronto time and English (Canada) on every run, so a picture changes only when the screen does.
    {
      name: "screens",
      testMatch: "**/screens.spec.ts",
      use: { colorScheme: "light", timezoneId: "America/Toronto", locale: "en-CA", reducedMotion: "reduce" },
    },
    // The QA walk-through of the main journeys, with pictures and an accessibility scan of each step
    // (`npm run qa`, .github/workflows/qa.yml). Each test sets its own devices' size.
    { name: "qa", testMatch: "**/qa.spec.ts", timeout: 120_000 },
  ],
  webServer: {
    command: `npm run start -- -p ${PORT}`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
  },
});
