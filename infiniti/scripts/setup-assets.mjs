// Copies the MediaPipe WASM runtime from node_modules and downloads the hand
// landmarker model once, so hand tracking runs fully local and offline.
import { copyFileSync, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const wasmSrc = join(root, 'node_modules/@mediapipe/tasks-vision/wasm');
const wasmDst = join(root, 'public/mediapipe');
const modelDst = join(root, 'public/models/hand_landmarker.task');
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

mkdirSync(wasmDst, { recursive: true });
for (const f of ['vision_wasm_internal.js', 'vision_wasm_internal.wasm']) {
  copyFileSync(join(wasmSrc, f), join(wasmDst, f));
}
console.log('[assets] MediaPipe WASM kopiert');

if (existsSync(modelDst) && statSync(modelDst).size > 1_000_000) {
  console.log('[assets] Handmodell vorhanden');
} else {
  mkdirSync(dirname(modelDst), { recursive: true });
  try {
    const res = await fetch(MODEL_URL);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    writeFileSync(modelDst, Buffer.from(await res.arrayBuffer()));
    console.log('[assets] Handmodell geladen');
  } catch (err) {
    console.warn('[assets] Handmodell konnte nicht geladen werden:', err.message);
    console.warn('[assets] Handtracking bleibt deaktiviert, bis public/models/hand_landmarker.task existiert.');
  }
}
