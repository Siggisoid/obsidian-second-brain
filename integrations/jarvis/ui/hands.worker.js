// Watches the camera for a hand and moves the computer's mouse with it. It runs in
// a worker because browsers stop a page that is covered by another window, and
// that is just when the hand steers that other window.
import { HandLandmarker } from "/hands/vision_bundle.mjs";
import { GestureEngine } from "./gestures.js";

const SCROLL_SPEED = 3; // wheel units per pixel the fist moves
const engine = new GestureEngine();
let queue = [], sending = false, scrolled = 0;

function send(...event) {
  if (event[0] === "move" && queue.at(-1)?.[0] === "move") queue.pop(); // only the newest place counts
  queue.push(event);
  flush();
}
async function flush() {
  if (sending || !queue.length) return;
  sending = true;
  const events = queue;
  queue = [];
  try {
    const res = await fetch("/hand", { method: "POST", body: JSON.stringify(events) });
    if (!res.ok) postMessage({ error: "Jarvis konnte die Maus nicht bewegen." });
  } catch { postMessage({ error: "Jarvis ist nicht erreichbar." }); }
  sending = false;
  flush();
}
const at = ({ x, y }) => ["move", x / engine.view.sw, y / engine.view.sh];

engine.on("frame", ({ primary }) => {
  // A resting open hand leaves the mouse alone, so typing and the real mouse still work.
  if (primary?.pose === "point" || primary?.pose === "pinch") send(...at(primary.cursor));
});
engine.on("press", (hand, place) => { send(...at(place)); send("down"); });
engine.on("release", () => send("up"));
engine.on("mdown", (hand, place) => { send(...at(place)); send("right"); });
engine.on("fistStart", () => { scrolled = 0; });
engine.on("fistMove", (hand, { dy }) => {
  const units = Math.round((dy - scrolled) * SCROLL_SPEED);
  if (!units) return;
  scrolled = dy;
  send("scroll", units);
});
engine.on("holdDone", (hand, pose) => { if (pose === "thumbsUp") postMessage({ talk: true }); });

onmessage = async ({ data: { frames, screen } }) => {
  let landmarker;
  try {
    // The loader is a classic script, which a module worker cannot import. Run in
    // the global scope it leaves the factory that an empty wasmLoaderPath makes
    // MediaPipe use.
    const loader = await fetch("/hands/vision_wasm_internal.js");
    if (!loader.ok) throw new Error(`HTTP ${loader.status}`);
    const loaderText = await loader.text();
    const create = (delegate) => {
      (0, eval)(loaderText);
      return HandLandmarker.createFromOptions(
        { wasmLoaderPath: "", wasmBinaryPath: "/hands/vision_wasm_internal.wasm" },
        { runningMode: "VIDEO", numHands: 1, baseOptions: { modelAssetPath: "/hands/hand_landmarker.task", delegate } },
      );
    };
    landmarker = await create("GPU").catch(() => create("CPU"));
  } catch (err) {
    return postMessage({ error: `Die Handerkennung lässt sich nicht laden (${err.message}). Führe setup_jarvis.py noch einmal aus.` });
  }
  postMessage({ ready: true });
  const reader = frames.getReader();
  for (;;) {
    const { done, value: frame } = await reader.read();
    if (done) break;
    const now = performance.now();
    engine.setView({ vw: frame.displayWidth, vh: frame.displayHeight, sw: screen.width, sh: screen.height });
    try { engine.process(landmarker.detectForVideo(frame, now), now); }
    catch (err) { postMessage({ error: `Die Handerkennung ist ausgefallen: ${err.message}` }); break; }
    finally { frame.close(); }
  }
  engine.clear(); // lets go of a held mouse button
};
