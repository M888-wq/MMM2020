import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  timeout: 90_000,
  workers: 1,
  reporter: [["list"]],
  use: {
    // SSTOS_DESKTOP=1 runs the same tests on a laptop sized window (design review screenshots).
    ...(process.env.SSTOS_DESKTOP ? { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } : devices["Pixel 7"]),
    launchOptions: process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {},
    trace: "off",
    // Every action and navigation reports its own failure instead of a silent test timeout.
    actionTimeout: 15_000,
    navigationTimeout: 20_000,
  },
});
