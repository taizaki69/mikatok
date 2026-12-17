import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setup } from "./setup.mjs";

const dir = mkdtempSync(join(tmpdir(), "mikatok-hdr-"));
const { page, browser } = await setup();
function inspect(file) {
  const probe = (...args) =>
    JSON.parse(
      execFileSync("ffprobe", [
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-of",
        "json",
        ...args,
        file,
      ]),
    );
  const {
    pix_fmt,
    color_space,
    color_transfer,
    color_primaries,
    width,
    height,
    r_frame_rate,
  } = probe("-show_streams").streams[0];
  const packets = probe(
    "-show_packets",
    "-show_data_hash",
    "sha256",
    "-show_entries",
    "packet=data_hash",
  ).packets.map((p) => p.data_hash);
  const metadata =
    probe(
      "-show_frames",
      "-read_intervals",
      "%+#6",
    ).frames[0].side_data_list?.filter((s) =>
      /Mastering display|Content light/.test(s.side_data_type),
    ) ?? [];
  return {
    pix_fmt,
    color_space,
    color_transfer,
    color_primaries,
    width,
    height,
    r_frame_rate,
    packets,
    metadata,
  };
}
try {
  for (const [name, transfer] of [
    ["hdr10.mp4", "smpte2084"],
    ["hlg.mov", "arib-std-b67"],
  ]) {
    const input = join(dir, name);
    const hdr10 = transfer === "smpte2084";
    execFileSync("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=s=180x320:r=30",
      "-f",
      "lavfi",
      "-i",
      "sine=sample_rate=48000",
      "-t",
      "1.2",
      "-c:v",
      "libx265",
      "-tag:v",
      "hvc1",
      "-pix_fmt",
      "yuv420p10le",
      "-color_primaries",
      "bt2020",
      "-color_trc",
      transfer,
      "-colorspace",
      "bt2020nc",
      "-x265-params",
      "log-level=error:pools=1:colorprim=9:colormatrix=9:transfer=" +
        (hdr10 ? 16 : 18) +
        (hdr10
          ? ":master-display=G(13250,34500)B(7500,3000)R(34000,16000)WP(15635,16450)L(10000000,1):max-cll=1000,400"
          : ""),
      "-c:a",
      "aac",
      "-ac",
      "2",
      input,
    ]);
    const expected = inspect(input);
    assert.equal(expected.pix_fmt, "yuv420p10le");
    assert.equal(expected.color_space, "bt2020nc");
    assert.equal(expected.color_primaries, "bt2020");
    assert.equal(expected.color_transfer, transfer);
    assert.equal(expected.packets.length, 36);
    assert(expected.packets.every((h) => h?.startsWith("SHA256:")));
    if (hdr10) assert.equal(expected.metadata.length, 2);
    await page.setInputFiles("#file", input);
    for (const mode of ["classic", "max"]) {
      await page.check('[value="' + mode + '"]');
      await page.click("#run");
      await page
        .locator("#save:visible, #notice.error:visible")
        .first()
        .waitFor({ timeout: 90000 });
      assert(await page.isVisible("#save"), await page.innerText("#notice"));
      const download = page.waitForEvent("download");
      await page.click("#save");
      const output = join(dir, mode + ".mp4");
      await (await download).saveAs(output);
      assert.deepEqual(inspect(output), expected);
      console.log(name, mode, "preserved HDR metadata and all video packets");
    }
    await page.check("#smooth");
    await page.click("#run");
    await page
      .locator("#save:visible, #notice.error:visible")
      .first()
      .waitFor({ timeout: 90000 });
    assert.match(await page.innerText("#notice"), /HDR/);
    console.log(name, "Smooth blocked");
    await page.uncheck("#smooth");
    await page.click("#remove");
  }
} finally {
  await browser.close();
  rmSync(dir, { recursive: true, force: true });
}
