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
async function processFile({ buffer, file, layout, mode, smooth }) {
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
  py.runPython(
    "from process import inspect_video, package_parts, plan_classic",
  );
  stage("Reading media tracks…");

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
  // Transfer generated chunks separately, avoiding a second full output in Wasm.
  function sendParts(result) {
    try {
      const parts = result.toJs();
      const buffers = parts
        .filter(ArrayBuffer.isView)
        .map((part) => part.buffer);
      postMessage({ parts }, [...new Set(buffers)]);
    } finally {
      result.destroy();
    }
  }
  function finish(quiet) {
    stage("Writing MP4…");
    py.globals.set("silence", quiet);
    const result = py.runPython(
      "package_parts(raw,bytes(silence.to_py()) if silence else None)",
    );
    sendParts(result);
  }
  let info,
    normalize = false;
  if (layout) {
    try {
      info = read(new Uint8Array(layout.index));
      if (mode === "classic" && !smooth && !info[0]) {
        stage("Writing MP4…");
        py.globals.set("prefix", new Uint8Array(layout.prefix));
        py.globals.set("media_start", layout.start);
        py.globals.set("media_size", layout.length);
        sendParts(
          py.runPython(
            "plan_classic(raw,prefix.to_py(),media_start,media_size)",
          ),
        );
        return;
      }
    } catch {
      info = null;
    }
    // File reads stay on the page for WebKit. Reuse the loaded worker on fallback.
    buffer = await new Promise((resolve) => {
      self.onmessage = ({ data }) => resolve(data.buffer);
      postMessage({ needFile: true });
    });
  }
  let input = new Uint8Array(buffer ?? (await file.arrayBuffer()));
  buffer = null;
  if (!info) {
    try {
      info = read(input);
      if (mode === "classic" && !smooth && !info[0]) return finish(null);
    } catch {
      normalize = true;
    }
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
    ff.FS.writeFile("input.mp4", input, { canOwn: true });
    input = null;
    let src = "input.mp4";
    const maps = ["-map", "0:v:0", "-map", "0:a:0"];
    // HDR can be signaled inside the video stream without a container colr box.
    let video, audio, copy;
    if (normalize || smooth) {
      stage("Checking video format…");
      ff.ffprobe(
        "-v",
        "error",
        "-show_streams",
        "-of",
        "json",
        "-o",
        "tracks.json",
        src,
      );
      // The Wasm build can return -1 on success. Validate its JSON instead.
      let streams;
      try {
        streams = JSON.parse(
          ff.FS.readFile("tracks.json", { encoding: "utf8" }),
        ).streams;
      } catch {
        streams = null;
      }
      if (!streams?.length)
        throw Error(
          "Could not open this video. Check that the file is complete and plays on your device.",
        );
      video = streams.find(
        (s) => s.codec_type === "video" && !s.disposition?.attached_pic,
      );
      audio = streams.find((s) => s.codec_type === "audio");
      if (!video) throw Error("Could not find a video track in this file.");
      copy = ["h264", "hevc"].includes(video.codec_name);
      if (
        (!copy || smooth) &&
        (["smpte2084", "arib-std-b67"].includes(video.color_transfer) ||
          video.side_data_list?.some((s) => s.side_data_type?.includes("DOVI")))
      )
        throw Error(
          smooth
            ? "Turn off Smooth to keep your HDR colors."
            : "The codec requires an SDR export for this HDR clip.",
        );
    }
    if (normalize) {
      const copyAudio =
        audio?.codec_name === "aac" &&
        audio.profile === "LC" &&
        audio.channels <= 2 &&
        ["44100", "48000"].includes(audio.sample_rate);
      stage(copy ? "Preparing video tracks…" : "Converting video to H.264…");
      run([
        "-i",
        src,
        ...(!audio ? ["-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo"] : []),
        "-map",
        "0:" + video.index,
        "-map",
        audio ? "0:" + audio.index : "1:a:0",
        "-map_metadata",
        "-1",
        "-map_chapters",
        "-1",
        ...(copy
          ? ["-c:v", "copy"]
          : [
              "-vf",
              "pad=ceil(iw/2)*2:ceil(ih/2)*2",
              "-vsync",
              "0",
              "-c:v",
              "libx264",
              "-pix_fmt",
              "yuv420p",
              "-preset",
              "veryfast",
              "-threads",
              "1",
              "-crf",
              "17",
            ]),
        ...(copyAudio
          ? ["-c:a", "copy"]
          : ["-c:a", "aac", "-ac", "2", "-ar", "48000", "-b:a", "192k"]),
        ...(!audio ? ["-shortest"] : []),
        "flat.mp4",
      ]);
      ff.FS.unlink(src);
      src = "flat.mp4";
      info = read(ff.FS.readFile(src));
      if (mode === "classic" && !smooth) return finish(null);
      py.runPython("del raw");
    }
    const [pcm, w, h, seconds, fps, hdr, standardAudio] = info;
    const audioOptions = standardAudio ? [] : ["-ar", "48000", "-ac", "2"];
    if (smooth && hdr) throw Error("Turn off Smooth to keep your HDR colors.");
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
        ...audioOptions,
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
        ...audioOptions,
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
      retryable:
        step === "Loading local engine" ||
        err instanceof WebAssembly.RuntimeError,
      error: /^(ValueError: |Turn off|The codec|Could not)/.test(msg)
        ? msg.replace("ValueError: ", "")
        : `${step} failed (${err?.name || "engine error"}). Reload the page and retry in Safari or Chrome.`,
    });
  });
