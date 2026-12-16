import { setup } from "./setup.mjs";
let { page, browser } = await setup();
for (let [width, height] of [
  [1440, 900],
  [390, 844],
]) {
  await page.setViewportSize({ width, height });
  await page.waitForTimeout(400);
  await page.screenshot({ path: "/tmp/view" + width + ".png", fullPage: true });
}
await browser.close();
