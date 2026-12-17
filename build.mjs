import { execFileSync } from "node:child_process";
import { cpSync, readFileSync, writeFileSync, rmSync } from "node:fs";
rmSync("dist", { recursive: true, force: true });
cpSync("public", "dist", { recursive: true });
for (const script of ["haze.py", "haze_max.py", "process.py"])
  cpSync("engine/" + script, "dist/engine/" + script);
const copy = (src, dst) => cpSync("node_modules/" + src, "dist/" + dst);
for (const file of [
  "pyodide.js",
  "pyodide.asm.js",
  "pyodide.asm.wasm",
  "pyodide-lock.json",
  "python_stdlib.zip",
])
  copy("pyodide/" + file, "runtime/" + file);
for (const ext of ["js", "wasm"])
  copy(
    "@ffmpeg/core/dist/umd/ffmpeg-core." + ext,
    "runtime/ffmpeg-core." + ext,
  );
for (const font of ["manrope", "space-grotesk"]) {
  copy(
    "@fontsource-variable/" +
      font +
      "/files/" +
      font +
      "-latin-wght-normal.woff2",
    font + ".woff2",
  );
  copy("@fontsource-variable/" + font + "/LICENSE", font + "-license.txt");
}
copy("lucide-static/LICENSE", "icons-license.txt");
const repo = process.env.GITHUB_REPOSITORY;
// Keep the production Search Console tag out of forks and self-hosted builds.
const verification =
  repo === "taizaki69/mikatok"
    ? '<meta name="google-site-verification" content="NuCAyM2YoSGKn97rs1_mam90UUIWd7G2Zs5SFzSzuek" />\n'
    : "";
const version = process.env.GITHUB_SHA || Date.now().toString();
const html = readFileSync("public/index.html", "utf8").replace(
  /<i data-icon="([\w-]+)"><\/i>/g,
  (_, name) =>
    readFileSync(
      "node_modules/lucide-static/icons/" + name + ".svg",
      "utf8",
    ).replace("<svg", '<svg aria-hidden="true"'),
);
writeFileSync(
  "dist/index.html",
  html
    .replace("</head>", verification + "</head>")
    .replace('src="app.js"', `src="app.js?v=${version}"`)
    .replace('data-repo=""', 'data-repo="' + (repo || "") + '"'),
);
for (const name of ["LICENSE", "THIRD_PARTY.md", "licenses"])
  cpSync(name, "dist/" + name, { recursive: true });
execFileSync("python3", ["archive.py"]);
