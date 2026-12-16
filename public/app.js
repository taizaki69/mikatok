const $ = (id) => document.getElementById(id);
const drop = $("drop"),
  picker = $("file"),
  preview = $("preview"),
  run = $("run");
const workerURL = "worker.js" + new URL(document.currentScript.src).search;
const repo = document.documentElement.dataset.repo;
if (repo) {
  $("source").href = "https://github.com/" + repo;
  $("source").querySelector("span").textContent = "GitHub";
  $("source").setAttribute("aria-label", "View GitHub repository");
}
for (const id of ["formats", "help"])
  $(id).onclick = () => {
    $("guide").showModal();
    $("guide").scrollTop = id === "formats" ? $("guide").scrollHeight : 0;
  };
$("close").onclick = () => $("guide").close();

// A folded field of fine dotted lines, redrawn only when the input area changes size.
function drawWave() {
  if (!$("empty").offsetWidth) return;
  const canvas = $("wave"),
    ctx = canvas.getContext("2d");
  const w = canvas.clientWidth,
    h = canvas.clientHeight,
    d = Math.min(devicePixelRatio * 1.5, 2);
  canvas.width = w * d;
  canvas.height = h * d;
  ctx.scale(d, d);
  for (let j = 0; j < 80; j++) {
    const t = j / 79;
    for (let x = 0; x < w + 3; x += 3.6) {
      const u = x / w;
      const shape =
        0.84 +
        0.127 * Math.sin(u * 6.8 - 1.7 + t * 1.5) +
        0.053 * Math.cos(u * 11 + t * 4.3) -
        0.095 * Math.cos(u * 5.3 - 1.4 - t * 2.3) +
        0.24 * t -
        0.1;
      const y = h * shape;
      const light =
        (0.22 + 0.78 * Math.pow(1 - t, 1.2)) *
        (0.65 + 0.35 * Math.cos(u * 11 - 1 + t * 4));
      ctx.fillStyle = "rgba(181,255,62," + light + ")";
      ctx.beginPath();
      ctx.arc(x, y, 0.85 - 0.33 * t, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}
if (window.ResizeObserver) new ResizeObserver(drawWave).observe(drop);
else drawWave();

let clip, worker, previewURL, outputURL, shareFile;
$("share").onclick = async () => {
  try {
    await navigator.share({ files: [shareFile] });
  } catch (err) {
    if (err.name !== "AbortError")
      notice("Sharing failed. Use Download MP4 instead.", true);
  }
};
const size = (bytes) => (bytes / 1048576).toFixed(1) + " MB";
function notice(msg = "", error = false) {
  $("notice").hidden = !msg;
  $("notice").className = error ? "error" : "";
  $("notice").textContent = msg;
}
function stop() {
  worker?.terminate();
  worker = null;
  $("settings").disabled = $("remove").disabled = false;
  $("settings").classList.remove("busy");
  run.firstChild.nodeValue = "Optimize video ";
}
function invalidate() {
  if (outputURL) URL.revokeObjectURL(outputURL);
  outputURL = shareFile = null;
  $("share").hidden = true;
  $("save").hidden = $("again").hidden = true;
  run.hidden = false;
  notice();
}
function reset() {
  stop();
  invalidate();
  clip = null;
  preview.removeAttribute("src");
  preview.load();
  if (previewURL) URL.revokeObjectURL(previewURL);
  previewURL = null;
  picker.value = "";
  $("loaded").hidden = true;
  $("empty").hidden = false;
}
function load(file) {
  if (!file || worker) return;
  if (
    !file.size ||
    (!/\.(mp4|mov|m4v|webm|mkv|avi)$/i.test(file.name) &&
      !/^video\/(mp4|quicktime|x-m4v|webm|x-matroska|x-msvideo)$/i.test(
        file.type,
      ))
  ) {
    notice("Choose a non-empty MP4, MOV, M4V, WebM, MKV or AVI video.", true);
    picker.value = "";
    return;
  }
  reset();
  clip = file;
  $("loaded").hidden = false;
  $("empty").hidden = true;
  $("name").textContent = file.name;
  $("info").textContent = size(file.size);
  preview.onloadedmetadata = () => {
    if (clip === file)
      $("info").textContent = [
        size(file.size),
        preview.videoWidth + " × " + preview.videoHeight,
        preview.duration.toFixed(1) + " s",
      ].join(" · ");
  };
  preview.onerror = () => {
    if (clip === file && preview.getAttribute("src"))
      $("info").textContent =
        size(file.size) + " · Preview unavailable. You can still optimize.";
  };
  preview.src = previewURL = URL.createObjectURL(file);
}
drop.onclick = (e) => {
  if (!clip && e.target !== picker) picker.click();
};
picker.onchange = () => load(picker.files[0]);
for (const type of ["dragover", "drop"])
  window.addEventListener(type, (e) => e.preventDefault());
drop.ondragover = () => {
  if (!worker) drop.classList.add("drag");
};
drop.ondragleave = () => drop.classList.remove("drag");
drop.ondrop = (e) => {
  drop.classList.remove("drag");
  load(e.dataTransfer.files[0]);
};
$("remove").onclick = (e) => {
  e.stopPropagation();
  reset();
  $("choose").focus();
};
$("again").onclick = () => {
  reset();
  $("choose").focus();
};
$("settings").onchange = invalidate;
// Keep the media payload file-backed for ordinary MP4 and QuickTime clips.
// Unusual layouts take the existing full-file compatibility path.
async function readIndex(file, classic) {
  const boxes = [];
  let media,
    offset = 0,
    count = 0,
    total = 0;
  while (offset < file.size) {
    if (++count > 64 || file.size - offset < 8) return;
    const header = await file.slice(offset, offset + 8).arrayBuffer();
    const size = new DataView(header).getUint32(0);
    const name = String.fromCharCode(...new Uint8Array(header, 4));
    if (size < 8 || offset + size > file.size) return;
    if (name === "mdat" && !media) {
      media = { start: offset, length: size - 8 };
    } else if (name === "moov" || name === "ftyp") {
      total += size;
      if (total > 8 * 1024 * 1024) return;
      boxes.push(file.slice(offset, offset + size));
    } else if (name !== "free" && name !== "wide") return;
    offset += size;
  }
  if (!media || boxes.length !== 2) return;
  const pos = media.start + 8;
  const index = await new Blob(boxes).arrayBuffer();
  const prefix = await file
    .slice(pos, pos + (classic ? Math.min(media.length, 65536) : 0))
    .arrayBuffer();
  return { ...media, index, prefix };
}

run.onclick = async () => {
  if (worker) {
    stop();
    notice("Canceled. Your original is unchanged.");
    return;
  }
  if (!clip) {
    picker.click();
    return;
  }
  const mode = document.querySelector("[name=mode]:checked").value,
    smooth = $("smooth").checked;
  if (!window.WebAssembly || !window.Worker || !clip.arrayBuffer) {
    notice(
      "This browser cannot run the video engine. Open the page in an updated standalone browser.",
      true,
    );
    return;
  }
  preview.pause();
  notice("Starting…");
  $("settings").disabled = $("remove").disabled = true;
  $("settings").classList.add("busy");
  run.firstChild.nodeValue = "Cancel ";
  return startJob(false);
  async function startJob(retried) {
    try {
      const job = (worker = new Worker(workerURL));
      job.onerror = () => {
        if (job === worker) {
          stop();
          notice(
            "Processing stopped. Try a shorter clip or reload to restore the engine.",
            true,
          );
        }
      };
      async function sendFile() {
        try {
          const buffer = await clip.arrayBuffer();
          if (worker === job)
            job.postMessage({ buffer, mode, smooth }, [buffer]);
        } catch {
          if (worker !== job) return;
          stop();
          notice(
            "Could not read the video. Save it to your device and choose it again.",
            true,
          );
        }
      }
      job.onmessage = ({ data }) => {
        if (worker !== job) return;
        if (data.needFile) return sendFile();
        if (data.message) {
          notice(data.message);
          return;
        }
        if (data.retryable && !retried) {
          job.terminate();
          return startJob(true);
        }
        stop();
        if (data.error) {
          notice(data.error, true);
          return;
        }
        const pieces = data.parts
          ? data.parts.map((part) =>
              Array.isArray(part) ? clip.slice(...part) : part,
            )
          : [data.data];
        const out = new Blob(pieces, { type: "video/mp4" });
        $("save").href = outputURL = URL.createObjectURL(out);
        $("save").download =
          clip.name.replace(/\.[^.]+$/, "") +
          "-mikatok-" +
          mode +
          (smooth ? "-smooth" : "") +
          ".mp4";
        if (navigator.share && navigator.canShare) {
          try {
            shareFile = new File([out], $("save").download, { type: out.type });
            $("share").hidden = !navigator.canShare({ files: [shareFile] });
          } catch {
            $("share").hidden = true;
          }
        }
        $("save").hidden = $("again").hidden = false;
        run.hidden = true;
        notice(
          "Ready to download · " +
            size(out.size) +
            (mode === "classic"
              ? " · Preview the audio ending before posting."
              : ""),
        );
        $("save").focus();
      };
      notice(retried ? "Restarting the video engine…" : "Reading video…");
      const layout = await readIndex(clip, mode === "classic" && !smooth).catch(
        () => null,
      );
      if (worker !== job) return;
      if (layout)
        job.postMessage({ layout, mode, smooth }, [
          layout.index,
          layout.prefix,
        ]);
      else await sendFile();
    } catch {
      stop();
      notice("This browser could not start a worker.", true);
    }
  }
};
