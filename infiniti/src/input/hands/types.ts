// Public types of the hand input system. Apps import only from here and from
// ./service (subscribeHands, useHandFrame, handStatus).

export interface Landmark {
  /** Normalized 0..1, already mirrored when the camera is mirrored. */
  x: number;
  y: number;
  /** Relative depth (MediaPipe): smaller is closer to the camera. */
  z: number;
}

export type GestureName = 'none' | 'open' | 'fist' | 'point' | 'pinch' | 'victory' | 'thumbsUp';

export interface FingerState {
  thumb: boolean;
  index: boolean;
  middle: boolean;
  ring: boolean;
  pinky: boolean;
}

export interface HandState {
  /** Stable per handedness while the hand stays visible. */
  id: 'L' | 'R';
  handedness: 'Left' | 'Right';
  /** 21 MediaPipe landmarks (0 wrist, 4 thumb tip, 8 index tip, 12 middle tip, 16 ring tip, 20 pinky tip). */
  landmarks: Landmark[];
  /** Smoothed pointer in viewport pixels after calibration (index tip blended to pinch point). */
  screen: { x: number; y: number };
  /** Same point, normalized 0..1 across the calibrated area. */
  norm: { x: number; y: number };
  /** Pinch between thumb and index: strength 0..1, active with hysteresis, point in px. */
  pinch: { active: boolean; strength: number; x: number; y: number; startedAt: number };
  /** Thumb touching the middle finger (index stays free): the secondary click. */
  pinch2: boolean;
  gesture: GestureName;
  fingers: FingerState;
  /** Pointer velocity in px/s. */
  velocity: { x: number; y: number };
  /** Palm centre in viewport px. */
  palm: { x: number; y: number };
  /** Apparent hand size (wrist to middle knuckle, normalized). Larger means closer. */
  size: number;
  /** Fingertip positions in viewport px, thumb..pinky. */
  tips: { x: number; y: number }[];
  /** Roll angle of the hand in radians (wrist to middle knuckle). */
  angle: number;
}

export interface TwoHandState {
  distance: number;
  angle: number;
  center: { x: number; y: number };
  bothPinch: boolean;
}

export interface HandFrame {
  t: number;
  hands: HandState[];
  two: TwoHandState | null;
}

export type HandStatusState = 'off' | 'loading' | 'running' | 'error' | 'unavailable';

export interface HandStatus {
  state: HandStatusState;
  fps: number;
  error?: string;
  source: 'camera' | 'video' | null;
  handsVisible: number;
  /** Pointer emulation paused by the two-open-palms gesture or the user. */
  controlPaused: boolean;
  /** An app asked to hide the global hand cursor (it draws its own). */
  cursorHidden: boolean;
}
