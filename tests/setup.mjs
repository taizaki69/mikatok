import { chromium } from "playwright";
import path from "node:path";
export async function setup() {
  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    acceptDownloads: true,
  });
  page.on("pageerror", console.error);
  page.on("console", (m) => {
    if (m.type() === "error") console.error(m.text().slice(-600));
  });
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (
      url.origin !== "https://test.invalid" ||
      !url.pathname.startsWith("/mikatok/")
    )
      return route.abort();
    return route.fulfill({
      path: path.resolve("dist", url.pathname.slice(9) || "index.html"),
    });
  });
  await page.goto("https://test.invalid/mikatok/");
  return { browser, page };
}
