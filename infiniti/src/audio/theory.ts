// Music theory helpers: note names, chords, scales, guitar tunings and
// voicings. Pure functions, no audio. Accepts international and German
// notation (H = B natural, "Cis", "Es", "C-Dur", "a-Moll").

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const LETTER_PC: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11, h: 11 };

export const midiToFreq = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
export const freqToMidi = (f: number) => 69 + 12 * Math.log2(f / 440);
export const isBlack = (m: number) => [1, 3, 6, 8, 10].includes(((m % 12) + 12) % 12);

export function midiToName(m: number): string {
  const pc = ((m % 12) + 12) % 12;
  return NOTE_NAMES[pc] + (Math.floor(m / 12) - 1);
}

export function pcName(pc: number): string {
  return NOTE_NAMES[((pc % 12) + 12) % 12];
}

/**
 * Parse a pitch class with accidentals. German "B" (= Bb) only applies when
 * german is true; otherwise B is B natural. Returns pc and the consumed length.
 */
function parsePitchClass(s: string, german: boolean): { pc: number; len: number } | null {
  const m = /^([a-hA-H])(is|es|s|#|b)?/.exec(s);
  if (!m) return null;
  const letter = m[1].toLowerCase();
  let pc = LETTER_PC[letter];
  let acc = m[2] ?? '';
  // German "B" means B flat; "Hes" also means B flat.
  if (letter === 'b' && german && acc === '') pc = 10;
  // "Es" / "As": a single "s" after e/a is the German flat (but not "Esus4").
  if (acc === 's' && (letter !== 'e' && letter !== 'a' ? true : s[2]?.toLowerCase() === 'u')) acc = '';
  // A lone "b" after the letter is a flat, but "Bb" style only (avoid "Ab" ambiguity: it is A flat).
  if (acc === 'is' || acc === '#') pc += 1;
  else if (acc === 'es' || acc === 's' || acc === 'b') pc -= 1;
  const len = 1 + (acc ? m[2]!.length : 0);
  return { pc: (pc + 12) % 12, len };
}

/** Parse "C4", "c#3", "Fis5", "Bb2", "H3", "A" (default octave 4). Returns MIDI or null. */
export function parseNote(input: string, defaultOctave = 4): number | null {
  const s = input.trim();
  const p = parsePitchClass(s, false);
  if (!p) return null;
  const rest = s.slice(p.len).trim();
  let oct = defaultOctave;
  if (rest) {
    if (!/^-?\d$/.test(rest)) return null;
    oct = Number(rest);
  }
  const m = (oct + 1) * 12 + p.pc;
  return m >= 0 && m <= 127 ? m : null;
}

export interface Chord {
  root: number; // pitch class
  intervals: number[];
  bass?: number; // pitch class of a slash bass
  name: string;
}

const QUALITIES: [RegExp, number[], string][] = [
  [/^(maj9|j9)$/, [0, 4, 7, 11, 14], 'maj9'],
  [/^(maj7|j7|major7|M7)$/, [0, 4, 7, 11], 'maj7'],
  [/^(m7b5|ø|halbvermindert)$/, [0, 3, 6, 10], 'm7b5'],
  [/^(dim7|o7|°7)$/, [0, 3, 6, 9], 'dim7'],
  [/^(dim|o|°|vermindert)$/, [0, 3, 6], 'dim'],
  [/^(aug|\+|übermäßig)$/, [0, 4, 8], 'aug'],
  [/^(m9|min9)$/, [0, 3, 7, 10, 14], 'm9'],
  [/^(m7|min7|-7)$/, [0, 3, 7, 10], 'm7'],
  [/^(m6|min6)$/, [0, 3, 7, 9], 'm6'],
  [/^(m|min|minor)$/, [0, 3, 7], 'm'],
  [/^-?moll$/i, [0, 3, 7], 'm'],
  [/^(sus2)$/, [0, 2, 7], 'sus2'],
  [/^(sus4|sus)$/, [0, 5, 7], 'sus4'],
  [/^(add9)$/, [0, 4, 7, 14], 'add9'],
  [/^(9)$/, [0, 4, 7, 10, 14], '9'],
  [/^(7)$/, [0, 4, 7, 10], '7'],
  [/^(6)$/, [0, 4, 7, 9], '6'],
  [/^(5)$/, [0, 7], '5'],
  [/^(|maj|major)$/, [0, 4, 7], ''],
  [/^-?dur$/i, [0, 4, 7], ''],
];

/**
 * Parse a chord symbol: "C", "Am", "G7", "Cmaj7", "F#m7", "Bb", "C/G",
 * German "C-Dur", "a-Moll", "Fis-Dur", "B-Dur" (= Bb major), "H7".
 */
export function parseChord(input: string): Chord | null {
  let s = input.trim().replace(/\s+/g, ' ');
  s = s.replace(/^(akkord|chord)\s+/i, '').replace(/\s+(akkord|chord)$/i, '');
  s = s.replace(/\s*(dur|moll)$/i, (m) => '-' + m.trim());
  const german = /-(dur|moll)$/i.test(s);
  let bassPc: number | undefined;
  const slash = s.indexOf('/');
  if (slash > 0) {
    const b = parsePitchClass(s.slice(slash + 1).trim(), german);
    if (!b) return null;
    bassPc = b.pc;
    s = s.slice(0, slash).trim();
  }
  const p = parsePitchClass(s, german);
  if (!p) return null;
  const q = s.slice(p.len).trim();
  for (const [re, intervals, label] of QUALITIES) {
    if (re.test(q)) {
      const name = pcName(p.pc) + label + (bassPc !== undefined ? '/' + pcName(bassPc) : '');
      return { root: p.pc, intervals, bass: bassPc, name };
    }
  }
  return null;
}

/** MIDI notes of a chord in close position starting at the given octave. */
export function chordNotes(chord: Chord, octave = 4): number[] {
  const root = (octave + 1) * 12 + chord.root;
  const notes = chord.intervals.map((i) => root + i);
  if (chord.bass !== undefined) {
    let b = (octave + 1) * 12 + chord.bass - 12;
    while (b >= root) b -= 12;
    notes.unshift(b);
  }
  return notes;
}

export const SCALES: Record<string, { label: string; steps: number[] }> = {
  pentaMajor: { label: 'Pentatonik Dur', steps: [0, 2, 4, 7, 9] },
  pentaMinor: { label: 'Pentatonik Moll', steps: [0, 3, 5, 7, 10] },
  major: { label: 'Dur', steps: [0, 2, 4, 5, 7, 9, 11] },
  minor: { label: 'Moll', steps: [0, 2, 3, 5, 7, 8, 10] },
  blues: { label: 'Blues', steps: [0, 3, 5, 6, 7, 10] },
  chromatic: { label: 'Chromatisch', steps: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] },
};

/** n-th degree of a scale from a root MIDI note (n may exceed one octave). */
export function scaleNote(rootMidi: number, scale: string, degree: number): number {
  const steps = (SCALES[scale] ?? SCALES.major).steps;
  const oct = Math.floor(degree / steps.length);
  const i = ((degree % steps.length) + steps.length) % steps.length;
  return rootMidi + oct * 12 + steps[i];
}

// ---------------------------------------------------------------- guitar

export const TUNINGS: Record<string, { label: string; notes: number[] }> = {
  standard: { label: 'Standard (E A D G H E)', notes: [40, 45, 50, 55, 59, 64] },
  dropD: { label: 'Drop D (D A D G H E)', notes: [38, 45, 50, 55, 59, 64] },
  openG: { label: 'Open G (D G D G H D)', notes: [38, 43, 50, 55, 59, 62] },
  dadgad: { label: 'DADGAD', notes: [38, 45, 50, 55, 57, 62] },
  halfDown: { label: 'Halbton tiefer', notes: [39, 44, 49, 54, 58, 63] },
  bass: { label: 'Bass (E A D G)', notes: [28, 33, 38, 43] },
  bass5: { label: 'Bass 5-saitig (H E A D G)', notes: [23, 28, 33, 38, 43] },
};

/**
 * Choose a fret per string (lowest to highest string) for a chord, within
 * `span` frets above the capo. Strings below the first playable root are
 * muted (null), which yields the familiar open voicings (C = x32010).
 */
export function guitarVoicing(chord: Chord, tuning: number[], capo = 0, span = 4): (number | null)[] {
  const pcs = new Set(chord.intervals.map((i) => (chord.root + i) % 12));
  const bassPc = chord.bass ?? chord.root;
  const frets: (number | null)[] = [];
  let rootFound = false;
  for (const open of tuning) {
    let choice: number | null = null;
    for (let f = 0; f <= span; f++) {
      const pc = (open + capo + f) % 12;
      if (!rootFound) {
        if (pc === bassPc) {
          choice = f;
          break;
        }
        continue;
      }
      if (pcs.has(pc)) {
        choice = f;
        break;
      }
    }
    if (choice !== null) rootFound = true;
    frets.push(choice);
  }
  // If no root was reachable, fall back to any chord tone per string.
  if (!rootFound) {
    return tuning.map((open) => {
      for (let f = 0; f <= span; f++) if (pcs.has((open + capo + f) % 12)) return f;
      return null;
    });
  }
  return frets;
}

/** Sounding MIDI notes per string for a voicing (null = muted). */
export function voicingNotes(frets: (number | null)[], tuning: number[], capo = 0): (number | null)[] {
  return frets.map((f, i) => (f === null ? null : tuning[i] + capo + f));
}

/** Snap a beat position to a grid (in beats). */
export function quantize(beat: number, grid: number): number {
  return Math.round(beat / grid) * grid;
}
