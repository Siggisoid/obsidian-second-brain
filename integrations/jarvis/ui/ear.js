// Author: Eugeniu Ghelbur and contributors, https://github.com/eugeniughelbur/obsidian-second-brain (MIT)
// An open microphone, cut into utterances. Sound stays in memory for as long as
// one sentence; the page sends it to the speech recognition on this computer.

const RATE = 16000, BLOCK = 800; // 50 ms
const LEAD = 8, PAUSE = 3, QUIET = 16, LONGEST = 400, SHORTEST = 4; // in blocks; QUIET: if nobody said how long
const LOUD = 0.008; // loudness no quiet room reaches
const BEHIND = 0.25, NEARER = 4; // within a sentence: this much softer than its speaker is noise behind them, this much louder is somebody closer

const TAP = `registerProcessor("tap", class extends AudioWorkletProcessor {
  block = new Float32Array(${BLOCK}); at = 0;
  process([[input]]) {
    for (const x of input || []) {
      this.block[this.at++] = x;
      if (this.at === ${BLOCK}) { this.port.postMessage(this.block); this.at = 0; }
    }
    return true;
  }
});`;

const loudness = (block) => Math.sqrt(block.reduce((sum, x) => sum + x * x, 0) / block.length);

/** Without what was to be heard before and after the speaker: a video or steps would end up as words in the sentence.
 * The speaker is whoever is loud for as long as a word, so a slamming door does not count. */
export function onlySpeaker(blocks) {
  const levels = blocks.map(loudness), least = [...levels].sort((a, b) => b - a)[Math.min(SHORTEST, levels.length) - 1] * BEHIND;
  return blocks.slice(Math.max(0, levels.findIndex((l) => l >= least) - LEAD), levels.findLastIndex((l) => l >= least) + 1 + PAUSE);
}

function wav(all) {
  const blocks = onlySpeaker(all);
  const view = new DataView(new ArrayBuffer(44 + blocks.length * BLOCK * 2));
  const bytes = view.byteLength - 44;
  const text = (at, s) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF"); view.setUint32(4, 36 + bytes, true); text(8, "WAVEfmt ");
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, RATE, true); view.setUint32(28, RATE * 2, true);
  view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  text(36, "data"); view.setUint32(40, bytes, true);
  let at = 44;
  for (const block of blocks) for (const x of block) { view.setInt16(at, Math.max(-1, Math.min(1, x)) * 32767, true); at += 2; }
  return new Blob([view], { type: "audio/wav" });
}

/** Cuts blocks of sound into utterances. push(block) reports through the callbacks.
 * onPause gets the sentence as soon as the user pauses, so that it can be understood before it is
 * certain that they are done, and a function that sets how much silence ends it. The sound that
 * onUtterance gets is the very same one, unless the user went on. onVoice and onUtterance also get how loud the speaker is.
 * Whoever talks softly in the background neither keeps a sentence open nor ends up in it. */
export function createCutter({ onLevel, onStart, onVoice, onPause, onUtterance }) {
  let floor = LOUD / 3, lead = [], said = null, loud = 0, quiet = 0, voice = 0, patience = QUIET, sound = null;
  return (block) => {
    const rms = loudness(block);
    // The background: follows down at once and up slowly, so a fan or music becomes normal.
    floor = rms < floor ? Math.max(rms, 0.0005) : Math.min(floor * 1.004, 0.05);
    const speaking = rms > Math.max(LOUD, floor * 2.5, said && loud >= SHORTEST ? voice * BEHIND : 0);
    onLevel(Math.min(1, rms * 9));
    if (!said) {
      lead.push(block);
      if (lead.length > LEAD) lead.shift();
      if (!speaking) return;
      said = lead; lead = []; loud = 1; quiet = 0; voice = rms;
      onStart();
      return;
    }
    said.push(block);
    if (speaking && rms > voice * NEARER && said.length > LEAD) { // the user begins while others talk behind them
      said = said.slice(-LEAD); loud = 0; voice = rms;
      onStart();
    }
    voice = rms > voice ? (voice + rms) / 2 : voice * 0.99; // half the way, so that one bang does not make the user look quiet
    if (speaking) { if (++loud === SHORTEST) onVoice(voice); quiet = 0; patience = QUIET; sound = null; } else quiet++;
    if (quiet === PAUSE && loud >= SHORTEST) {
      const mine = sound = wav(said);
      onPause(mine, (blocks) => { if (sound === mine) patience = blocks; });
    }
    if (quiet < patience && said.length < LONGEST) return;
    const whole = loud >= SHORTEST ? sound || wav(said) : null;
    said = sound = null; patience = QUIET;
    onUtterance(whole, voice);
  };
}

export async function openEar(callbacks) {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, voiceIsolation: true, autoGainControl: true },
  });
  const audio = new AudioContext({ sampleRate: RATE });
  try {
    await audio.audioWorklet.addModule(URL.createObjectURL(new Blob([TAP], { type: "text/javascript" })));
  } catch (err) { stream.getTracks().forEach((t) => t.stop()); audio.close(); throw err; }
  const tap = new AudioWorkletNode(audio, "tap", { numberOfOutputs: 0 });
  const push = createCutter(callbacks);
  tap.port.onmessage = ({ data }) => push(data);
  audio.createMediaStreamSource(stream).connect(tap);
  audio.resume();
  stream.getAudioTracks()[0].onended = callbacks.onLost;
  return {
    audio,
    close() { tap.port.onmessage = null; stream.getTracks().forEach((t) => t.stop()); audio.close(); },
  };
}
