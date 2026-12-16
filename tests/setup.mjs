import { chromium, firefox, webkit } from "playwright";
import { createServer } from "node:http";
import { createReadStream } from "node:fs";
import path from "node:path";
export async function setup() {
  const engine = { chromium, firefox, webkit }[
    process.env.BROWSER || "chromium"
  ];
  const browser = await engine.launch();
  const page = await browser.newPage({
    ...(process.env.MOBILE
      ? {
          viewport: { width: 390, height: 844 },
          hasTouch: true,
          isMobile: engine !== firefox,
        }
      : { viewport: { width: 1440, height: 900 } }),
    acceptDownloads: true,
  });
  page.on("pageerror", console.error);
  page.on("console", (m) => {
    if (m.type() === "error") console.error(m.text().slice(-600));
  });
  // Firefox worker importScripts can bypass Playwright's intercepted routes.
  const root = path.resolve("dist");
  const types = {
    ".html": "text/html",
    ".js": "text/javascript",
    ".css": "text/css",
    ".wasm": "application/wasm",
    ".svg": "image/svg+xml",
    ".woff2": "font/woff2",
  };
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://localhost");
    const file = path.resolve(root, url.pathname.slice(9) || "index.html");
    if (
      req.method !== "GET" ||
      !url.pathname.startsWith("/mikatok/") ||
      !file.startsWith(root + path.sep)
    ) {
      res.writeHead(403).end();
      return;
    }
    res.setHeader(
      "Content-Type",
      types[path.extname(file)] || "application/octet-stream",
    );
    createReadStream(file)
      .on("error", () => res.writeHead(404).end())
      .pipe(res);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  browser.on("disconnected", () => server.close());
  const base = "http://127.0.0.1:" + server.address().port + "/mikatok/";
  await page.goto(base);
  return { browser, page, base };
}
