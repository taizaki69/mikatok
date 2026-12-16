import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setup } from "./setup.mjs";
const temp = mkdtempSync(join(tmpdir(), "mikatok-"));
const src = join(temp, "clip.mp4");
const { page, browser, base } = await setup();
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
  await page.locator("#loaded").waitFor();
  await page.evaluate(() => {
    document.querySelector("#run").click();
    document.querySelector("#run").click();
  });
  assert.match(await page.innerText("#notice"), /Canceled/);
  async function check(mode, smooth, codec = "h264") {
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
    assert.equal(streams[0].codec_name, codec);
    assert.equal(streams[1].codec_name, "aac");
    execFileSync("ffmpeg", [
      "-v",
      "error",
      "-xerror",
      "-i",
      path,
      "-map",
      "0:v:0",
      "-f",
      "null",
      "-",
    ]);
    console.log(file.suggestedFilename(), "passed");
  }
  // Classic must finish without allocating an ArrayBuffer for the entire file.
  await page.evaluate(() => {
    window.originalRead = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = () => {
      throw Error("Unexpected full-file read");
    };
  });
  for (const mode of ["classic", "max"]) {
    for (const smooth of [false, true]) {
      await check(mode, smooth);
      await page.evaluate(() => {
        File.prototype.arrayBuffer = window.originalRead;
      });
    }
  }
  await page.click("#again");
  assert(await page.isVisible("#choose"));
  await page.setViewportSize({ width: 360, height: 800 });
  await page.evaluate(() => {
    Object.defineProperties(navigator, {
      canShare: { value: ({ files }) => files[0].type === "video/mp4" },
      share: {
        value: async ({ files }) => {
          window.sharedVideo = files[0];
        },
      },
    });
  });
  for (const codec of ["h264", "hevc"]) {
    const mov = join(
      temp,
      "d9240da4b3514af6a97bb30377341246-" + codec + ".mov",
    );
    execFileSync("ffmpeg", [
      "-v",
      "error",
      "-i",
      src,
      "-c:a",
      "copy",
      ...(codec === "hevc"
        ? [
            "-c:v",
            "libx265",
            "-vf",
            "transpose=1",
            "-x265-params",
            "pools=1:log-level=error",
            "-tag:v",
            "hvc1",
          ]
        : ["-c:v", "copy"]),
      mov,
    ]);
    // Normal QuickTime AAC should work even with the codec engine offline.
    if (codec === "hevc") {
      await page.route("**/ffmpeg-core.*", (route) => route.abort());
      await page.setInputFiles("#file", mov);
      await check("classic", false, codec);
      await page.click("#remove");
      await page.unroute("**/ffmpeg-core.*");
    }
    // Also exercise the remux fallback with a legal extended-size atom.
    appendFileSync(mov, Buffer.from("00000001667265650000000000000010", "hex"));
    await page.setInputFiles("#file", mov);
    assert(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <= innerWidth &&
          document.querySelector("#remove").getBoundingClientRect().right <=
            document.querySelector("#drop").getBoundingClientRect().right,
      ),
    );
    await check("classic", false, codec);
    await page.click("#share");
    assert(
      await page.evaluate(
        () =>
          window.sharedVideo.size > 0 &&
          window.sharedVideo.name === document.querySelector("#save").download,
      ),
    );
    if (codec === "hevc") {
      await check("max", false, codec);
      await check("classic", true);
    }
    await page.click("#remove");
  }
  for (const [name, args] of [
    ["screen.webm", ["-c:v", "libvpx", "-c:a", "libopus"]],
    ["recording.mkv", ["-c:v", "copy", "-c:a", "libopus"]],
    ["editor.avi", ["-c:v", "mpeg4", "-c:a", "libmp3lame"]],
    [
      "mono.m4v",
      ["-c:v", "copy", "-ar", "32000", "-ac", "1", "-c:a", "aac", "-f", "mp4"],
    ],
    ["silent.MP4", ["-c:v", "copy", "-an"]],
    ["camera.MOV", ["-c:v", "copy", "-c:a", "pcm_s16le"]],
    [
      "fragmented.mp4",
      ["-c", "copy", "-movflags", "+empty_moov+frag_keyframe"],
    ],
  ]) {
    const input = join(temp, name);
    execFileSync("ffmpeg", ["-v", "error", "-i", src, ...args, input]);
    await page.setInputFiles("#file", input);
    await check("classic", false);
    if (name === "screen.webm") await check("max", true);
    await page.click("#remove");
  }
  await page.setInputFiles("#file", {
    name: "broken.mp4",
    mimeType: "video/mp4",
    buffer: Buffer.from("broken"),
  });
  await page.click("#run");
  await page.locator("#notice.error").waitFor({ timeout: 90000 });
  assert.match(
    await page.innerText("#notice"),
    /Could not open|Could not find/,
  );
  assert(await page.isEnabled("#run"));
  assert(
    network.every(([url, method]) => method === "GET" && url.startsWith(base)),
  );
} finally {
  await browser.close();
  rmSync(temp, { recursive: true, force: true });
}
