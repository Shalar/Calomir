/**
 * Purpose: Saves screenshots of the sign-in screen in both modes to test-results/ for visual review.
 * Dependencies: @playwright/test, ./server-process
 */
import { test } from "@playwright/test";
import { ServerProcess } from "./server-process.js";

test("screenshots of the setup token screen in dark and light mode", async ({ page }) => {
  const server = await ServerProcess.start();
  try {
    await page.setViewportSize({ width: 900, height: 600 });
    await page.goto(server.baseUrl);
    await page.getByLabel("Setup token").waitFor();
    await page.screenshot({ path: "test-results/theme-dark.png" });
    await page.evaluate(() => { document.documentElement.dataset["mode"] = "light"; });
    await page.screenshot({ path: "test-results/theme-light.png" });
  } finally {
    await server.stop();
  }
});
