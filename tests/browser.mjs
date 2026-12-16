import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setup } from "./setup.mjs";
const temp = mkdtempSync(join(tmpdir(), "mikatok-"));
const src = join(temp, "clip.mp4");
const { page, browser } = await setup();
try {
  const network = [];
  page.on("request", (r) => {
    if (!r.url().startsWith("blob:")) network.push([r.url(), r.method()]);
  });
  execFileSync("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=s=320x180:r=30",
    "-f",
    "lavfi",
    "-i",
    "sine=sample_rate=44100",
    "-t",
    "1.2",
    "-c:v",
    "libx264",
    "-c:a",
    "aac",
    "-ac",
    "2",
    "-movflags",
    "+faststart",
    src,
  ]);
  await page.click("#help");
  await page.click("#close");
  await page.setInputFiles("#file", {
    name: "fake.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("wrong"),
  });
  assert.match(await page.innerText("#notice"), /MP4/);
  const picker = page.waitForEvent("filechooser");
  await page.click("#choose");
  await (await picker).setFiles(src);
  await page.click("#run");
  await page.click("#run");
  assert.match(await page.innerText("#notice"), /Canceled/);
  for (const mode of ["classic", "max"]) {
    for (const smooth of [false, true]) {
      await page.check('input[value="' + mode + '"]');
      await page.locator("#smooth").setChecked(smooth);
      await page.click("#run");
      await page
        .locator("#save:visible, #notice.error:visible")
        .first()
        .waitFor({ timeout: 90000 });
      assert(await page.isVisible("#save"), await page.innerText("#notice"));
      const dl = page.waitForEvent("download");
      await page.click("#save");
      const file = await dl;
      const path = join(temp, file.suggestedFilename());
      await file.saveAs(path);
      const streams = JSON.parse(
        execFileSync("ffprobe", [
          "-v",
          "error",
          "-of",
          "json",
          "-show_streams",
          path,
        ]),
      ).streams;
      assert.equal(streams[0].nb_frames, "36");
      assert.equal(streams.length, mode === "classic" ? 2 : 4);
      console.log(file.suggestedFilename(), "passed");
    }
  }
  await page.click("#again");
  assert(await page.isVisible("#choose"));
  await page.setViewportSize({ width: 360, height: 800 });
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  assert(
    network.every(
      ([url, method]) =>
        method === "GET" && url.startsWith("https://test.invalid/mikatok/"),
    ),
  );
} finally {
  await browser.close();
  rmSync(temp, { recursive: true, force: true });
}
