// A fresh worker owns each job. Termination releases both Wasm heaps.
let step = "Starting";
function stage(message) {
  step = message.replace(/…$/, "");
  postMessage({ message });
}
async function bytes(path) {
  const response = await fetch(path);
  if (!response.ok)
    throw Error(
      "Could not load the local engine. Reload the page and try again.",
    );
  return new Uint8Array(await response.arrayBuffer());
}
async function processFile({ buffer, file, mode, smooth }) {
  stage("Loading local engine…");
  importScripts("runtime/pyodide.js");
  const py = await loadPyodide({
    indexURL: new URL("runtime/", location.href).href,
  });
  for (const name of ["haze", "haze_max", "process"]) {
    py.FS.writeFile(
      name + ".py",
      await bytes("engine/" + name + ".py" + location.search),
    );
  }
  py.runPython("from process import inspect_video, package");
  stage("Reading media tracks…");
  let input = new Uint8Array(buffer ?? (await file.arrayBuffer()));
  function read(data) {
    py.globals.set("source", data);
    py.runPython("raw=source.to_py()\ndel source");
    const info = py.runPython("inspect_video(raw)");
    try {
      return info.toJs();
    } finally {
      info.destroy();
    }
  }
  function finish(quiet) {
    stage("Writing MP4…");
    py.globals.set("silence", quiet);
    const result = py.runPython(
      "package(raw,bytes(silence.to_py()) if silence else None)",
    );
    const data = result.toJs();
    postMessage({ data }, [data.buffer]);
  }
  let info,
    normalize = false;
  try {
    info = read(input);
    if (mode === "classic" && !smooth && !info[0]) return finish(null);
  } catch (err) {
    // QuickTime, extended-size atoms and fragmented MP4 need a flat MP4 first.
    if (/Choose a video encoded|needs an AAC/.test(err.message)) throw err;
    normalize = true;
  }
  py.runPython("globals().pop('raw', None); None");
  let quiet = null;
  {
    stage("Loading video codecs…");
    importScripts("runtime/ffmpeg-core.js");
    const ff = await createFFmpegCore({
      wasmBinary: await bytes("runtime/ffmpeg-core.wasm"),
    });
    function run(args) {
      ff.reset();
      if (ff.exec("-v", "error", ...args) !== 0)
        throw Error(
          "The codec could not process this clip. Try a shorter H.264 MP4 with AAC audio.",
        );
    }
    ff.FS.writeFile("input.mp4", input);
    input = null;
    let src = "input.mp4";
    const maps = ["-map", "0:v:0", "-map", "0:a:0"];
    if (normalize) {
      stage("Preparing camera video…");
      const base = [
        "-i",
        src,
        ...maps,
        "-map_metadata",
        "-1",
        "-map_chapters",
        "-1",
        "-c:v",
        "copy",
      ];
      // Preserve AAC when possible. QuickTime PCM cannot be copied into MP4.
      ff.reset();
      if (ff.exec("-v", "error", ...base, "-c:a", "copy", "flat.mp4") !== 0)
        run([...base, "-c:a", "aac", "-b:a", "256k", "flat.mp4"]);
      ff.FS.unlink(src);
      src = "flat.mp4";
      info = read(ff.FS.readFile(src));
      if (mode === "classic" && !smooth) return finish(null);
      py.runPython("del raw");
    }
    const [pcm, w, h, seconds, fps, hdr] = info;
    if (smooth && hdr) throw Error("Turn off Smooth for HDR footage.");
    if (smooth) {
      const scale = Math.min(1, 1080 / Math.min(w, h), 1920 / Math.max(w, h));
      const filters = [];
      if (fps > 60.01) filters.push("fps=60");
      if (scale < 1)
        filters.push(
          "scale=" +
            2 * Math.round((w * scale) / 2) +
            ":" +
            2 * Math.round((h * scale) / 2),
        );
      const rate = Math.min(
        50000,
        Math.floor((30 * 2 ** 20 * 8) / 1000 / seconds) - 160,
      );
      const opts = [
        "-i",
        src,
        "-map",
        "0:v:0",
        ...(filters.length ? ["-vf", filters.join(",")] : []),
        "-c:v",
        "libx264",
        "-preset",
        "faster",
        "-threads",
        "1",
        "-pix_fmt",
        "yuv420p",
        "-b:v",
        rate + "k",
      ];
      stage("Analyzing motion · pass 1 of 2");
      run([...opts, "-pass", "1", "-an", "-f", "null", "-"]);
      stage("Encoding video · pass 2 of 2");
      run([
        ...opts,
        "-pass",
        "2",
        "-map",
        "0:a:0",
        "-c:a",
        "aac",
        "-b:a",
        "160k",
        "-map_metadata",
        "-1",
        "-map_chapters",
        "-1",
        "-movflags",
        "+faststart",
        "smooth.mp4",
      ]);
      ff.FS.unlink(src);
      src = "smooth.mp4";
    } else if (pcm) {
      stage("Converting PCM audio…");
      run([
        "-i",
        src,
        ...maps,
        "-c:v",
        "copy",
        "-c:a",
        "aac",
        "-b:a",
        "256k",
        "fixed.mp4",
      ]);
      ff.FS.unlink(src);
      src = "fixed.mp4";
    }
    if (mode === "max") {
      stage("Building Max audio tracks…");
      run([
        "-i",
        src,
        ...maps,
        "-map",
        "0:a:0",
        "-map_metadata",
        "-1",
        "-map_chapters",
        "-1",
        "-c:v",
        "copy",
        "-c:a",
        "aac",
        "-flags:a",
        "+bitexact",
        "-ac",
        "2",
        "-ar:a:0",
        "44100",
        "-b:a:0",
        "128k",
        "-ar:a:1",
        "48000",
        "-b:a:1",
        "239k",
        "-avoid_negative_ts",
        "make_zero",
        "-movflags",
        "+faststart",
        "mux.mp4",
      ]);
      ff.FS.unlink(src);
      src = "mux.mp4";
      run([
        "-f",
        "lavfi",
        "-i",
        "anullsrc=r=48000:cl=stereo",
        "-t",
        "0.1",
        "-flags:a",
        "+bitexact",
        "-c:a",
        "aac",
        "-b:a",
        "239k",
        "quiet.mp4",
      ]);
      quiet = ff.FS.readFile("quiet.mp4");
    }
    py.globals.set("source", ff.FS.readFile(src));
    ff.FS.unlink(src);
    py.runPython("raw=source.to_py()\ndel source");
  }
  finish(quiet);
}
onmessage = ({ data }) =>
  processFile(data).catch((err) => {
    const msg = String(err?.message || err)
      .trim()
      .split("\n")
      .pop();
    console.error(err);
    postMessage({
      error: /^(ValueError: |Turn off|The codec|Could not)/.test(msg)
        ? msg.replace("ValueError: ", "")
        : `${step} failed (${err?.name || "engine error"}). Reload the page and retry in Safari or Chrome.`,
    });
  });
