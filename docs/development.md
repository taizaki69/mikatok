# Building and testing Mikatok

[Back to Mikatok](../README.md)

## Publish to GitHub Pages

1. Extract the source archive and push the contents, including `.github/workflows/pages.yml`, to the root of a GitHub repository on `main`.
2. In the repository's **Settings → Pages**, select **GitHub Actions** as the source.
3. Run **Actions → Publish Mikatok → Run workflow**. Later pushes to main rebuild the site. The deployment job provides the site URL.

The workflow only publishes `dist/`. It sets the GitHub link from the repository name. Static assets use relative URLs so a project subdirectory works. For other static hosts serve the contents of the built site archive over HTTPS, with .wasm served as application/wasm. Opening index.html directly from a file manager will not work.

## Develop

Use Node.js 22, npm and Python 3.11+. No Python or Node installation is needed by visitors.

```sh
npm ci --ignore-scripts
npm start
```

Open http://127.0.0.1:8080. Use `npm run build` to generate static files. The unhosted build links to a downloadable copy of its source.

## Processing and limitations

- Classic uses Pyodide to rewrite MP4 boxes, move the index to the front, strip encoder metadata and replace the final four AAC packets. Some players or editors can mute the end or reject the channel change.
- Max stream-copies H.264 or HEVC using FFmpeg.wasm, re-encodes AAC and constructs three audio tracks. Two share media data. A silent tail can increase the reported duration. Both modes preserve the compatibility encoder tag from the reference format. This tag is not proof of origin.
- Smooth runs two-pass software encoding first. The browser version uses a single-threaded WebAssembly encoder. Expect different output bytes from desktop Smooth, slower processing and possible detail loss. It limits the short edge to 1080, the long edge to 1920 and the rate to 60 fps. Avoid HDR.
- Start with a short unfragmented H.264 MP4 containing mono or stereo AAC at 44.1 or 48 kHz. HEVC, MOV and PCM camera audio are also supported. When the direct path fails, FFprobe inspects the tracks locally. FFmpeg selects the first video excluding cover art, copies H.264 or HEVC when possible, converts other supported SDR video to H.264 and supplies a silent AAC track if audio is missing. The original remains untouched. An unplayable browser preview does not necessarily prevent processing.
- The browser downloads local runtime assets on demand (about 14 MiB for Classic and another 31 MiB for Max, camera remuxing, PCM or Smooth before HTTP compression). For a flat MP4 or MOV with one media box, Classic can build the download from original file slices, new headers and replacement audio packets. The app reads the index (up to 8 MiB), box headers and up to 64 KiB of media. Unsupported layouts, including AVC clips whose first frame starts beyond this prefix, fall back to full-file processing. Max, Smooth and full-file processing can still use several times the file size in memory. Large files can exhaust memory, especially on phones. Cancel terminates the worker. The host sees normal asset requests. Media bytes and filenames are never sent.
- No promise of playback quality or platform behavior. Mikatok is independent of TikTok and Haze.

## Test

With native ffmpeg and ffprobe on PATH, install Chromium using `npx playwright install chromium` and run `npm test`. The suite generates a short test clip in a temporary directory. It checks the file picker, cancellation, all four downloads, frame and track counts, mobile width and network requests. It also checks decoded video, long filenames, extended-size QuickTime atoms, fragmented MP4, PCM, silent clips, M4V, MKV, AVI, WebM and corrupt input. The browser compatibility workflow repeats these checks on main and pull requests. A temporary loopback server serves the local build. Install the corresponding Playwright browsers to run `BROWSER=firefox npm test` or `MOBILE=1 BROWSER=webkit npm test`. Mobile tests emulate viewport and touch input. They do not replicate phone memory limits.

After building, `node tests/probe.mjs path/to/clip.mp4` prints output hashes. Set `MODES=classic,max` to skip Smooth. In local Chromium checks, plain Classic and Max matched reference files for a 1440p120 gaming edit, a Sanyo MP4, a mono clip and a Canon MOV. These results are specific to the tested files. No sample media is distributed.

### HDR tests

Run `node tests/hdr.mjs` after building. The test generates 10-bit HEVC clips with HDR10 (PQ) in MP4 and HLG in MOV. It downloads Classic and Max exports and compares every encoded video packet by SHA-256, along with pixel format, dimensions, frame rate, color primaries, transfer function, matrix and HDR10 mastering and light-level metadata. It also checks that Smooth stops for both inputs.

[Haze recommends Max for HDR](https://tikhaze.com/guides/what-is-haze-method). These tests check Mikatok’s local exports. Both modes preserved the tested HDR signals. They do not establish an advantage for Max, parity with Haze on HDR files, Dolby Vision support or how TikTok will display an upload.

## License

Mikatok source is GPL-3.0-or-later. See [LICENSE](../LICENSE) and [THIRD_PARTY.md](../THIRD_PARTY.md) for runtime and asset licenses.
