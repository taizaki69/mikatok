<h1 align="center"><img src="public/logo.svg" width="38" alt=""> Mikatok</h1>

<p align="center"><strong>Keep your TikTok uploads sharp and smooth.</strong><br>
Mikatok is a free, open-source TikTok video optimizer for mobile and desktop. It helps preserve resolution and frame rate after compression.<br>
Your clips stay on your device. No account or tracking.</p>

<p align="center">
  <a href="https://taizaki69.github.io/mikatok/"><strong>Launch Mikatok ↗</strong></a> ·
  <a href="#choose-a-mode">Compare modes</a> ·
  <a href="docs/mobile.png">Mobile preview</a> ·
  <a href="#run-locally">Run locally</a>
</p>

![Mikatok editor with a video drop zone, Classic and Max modes, and the optional Smooth switch](docs/desktop.png)

## Choose a mode

**Start with Classic and leave Smooth off** for most clips. Try Max if the audio ending sounds clipped. Both modes copy compatible H.264 or HEVC video with Smooth off, so choosing Max alone won’t make the picture sharper.

| Setting | When to use it | What to check |
| --- | --- | --- |
| **Classic** | You want a fast export, especially on a slower phone. | Classic replaces the last four AAC packets. Listen for a missing final word or beat. |
| **Max** | The ending sounds wrong after a Classic export. | Max rebuilds the audio into three AAC tracks. Check the selected track and listen for extra silence. |
| **Smooth** | Turn it on with either mode for wider playback support or to convert SDR video to H.264. | It takes longer and caps output at 1080p and 60 fps. Leave it off for HDR, 4K or 120 fps if you want to preserve those features. |

**Keep your original and check the exported audio before posting.** TikTok decides which quality viewers receive.

## How does Mikatok compare with Haze?

Mikatok is an independent alternative to Haze that runs entirely in your browser. Classic and Max produced byte-identical MP4s to the Haze reference exports for several [tested clips](docs/development.md#test). Other files can differ. Smooth uses a browser encoder and can produce different results.

## Supported files

Mikatok accepts **MP4, MOV, M4V, WebM, MKV and AVI**. For the fastest export, choose a short H.264 or HEVC clip with mono or stereo AAC audio at 44.1 or 48 kHz.

Classic and Max copy compatible H.264 and HEVC video. Other supported SDR video codecs are converted to H.264, which takes longer and can reduce detail. Mikatok converts incompatible audio to AAC and adds a silent track to clips without audio. Support depends on the codecs inside the file.

**On slower devices**, choose Classic with Smooth off. For compatible MP4 and MOV files, Mikatok reuses the video directly from your file and only reads a small portion into the processing engine. Keep the tab open until processing finishes. Tap **Download MP4** or **Share or save video** if your browser offers it. HEVC playback depends on your device. If the preview is unavailable, you can still optimize. For wider playback support, use Smooth on SDR clips to export H.264.

Processing runs in a browser worker using Pyodide and FFmpeg.wasm. The first conversion downloads the tools. Video data and filenames stay local. Large clips can exceed available memory, especially on phones.

## Run locally

Developers need Node.js 22 and Python 3.11 or newer. Visitors only need a browser.

```sh
npm ci --ignore-scripts
npm start
```

Open [localhost on port 8080](http://127.0.0.1:8080). See the [developer guide](docs/development.md) for deployment, browser tests, and reference comparisons.

---

Independent of TikTok and Haze. Released under [GPL-3.0-or-later](LICENSE) · [Third-party licenses](THIRD_PARTY.md)
