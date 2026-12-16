import { setup } from "./setup.mjs";
const { browser, page } = await setup();
await page.evaluate(() => {
  let i = document.createElement("input");
  i.type = "file";
  i.id = "test";
  document.body.append(i);
});
for (const file of process.argv.slice(2)) {
  await page.setInputFiles("#test", file);
  for (const mode of (process.env.MODES || "classic,max,smooth").split(",")) {
    const result = await page.evaluate(
      (mode) =>
        new Promise((resolve) => {
          let worker = new Worker("worker.js");
          worker.onerror = (e) => resolve(e.message);
          worker.onmessage = async ({ data }) => {
            if (data.message) return;
            worker.terminate();
            if (data.error) return resolve(data.error);
            const output = new Blob(data.parts);
            let hash = await crypto.subtle.digest(
              "SHA-256",
              await output.arrayBuffer(),
            );
            resolve([
              output.size,
              Array.from(new Uint8Array(hash), (n) =>
                n.toString(16).padStart(2, "0"),
              ).join(""),
            ]);
          };
          worker.postMessage({
            file: document.querySelector("#test").files[0],
            mode: mode === "smooth" ? "classic" : mode,
            smooth: mode === "smooth",
          });
        }),
      mode,
    );
    console.log(file, mode, result);
  }
}
await browser.close();
