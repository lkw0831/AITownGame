export type LiveVocalRole = 'male' | 'female' | 'duet';

export interface LiveMusicTrack {
  id: string;
  title: string;
  artist: string;
  vocal: LiveVocalRole;
  durationSec: number;
  openlistPath: string;
  sizeBytes: number;
}

export interface LiveStageRadioState {
  configured: boolean;
  trackCount: number;
  currentTrack: LiveMusicTrack | null;
  /** Server epoch ms when `currentTrack` began playing. */
  startedAtMs: number;
  /** Server epoch ms when this snapshot was emitted (for client clock-offset sync). */
  serverNowMs: number;
  /** Monotonic sequence incremented on every track change. */
  trackSeq: number;
  lastSyncAt: number;
  lastSyncError: string;
}

/** Single source of truth for B7 SW 拾光音乐小院 stage & spatial audio coordinates. */
export const LIVE_MUSIC_STAGE = {
  courtyardBounds: { minX: -140.5, maxX: -111.5, minZ: 106.5, maxZ: 140.5 },
  stageCenter: { x: -134.5, y: 0.85, z: 123.5 },
  soundOrigin: { x: -134.2, y: 2.3, z: 123.5 },
  maleSinger: { x: -134.2, y: 0.85, z: 121.7, yaw: Math.PI / 2 },
  femaleSinger: { x: -134.2, y: 0.85, z: 125.3, yaw: Math.PI / 2 },
  /** Distance (m) within which singing plays at full local clarity. */
  audioFullDistM: 22,
  /** Distance (m) at which attenuation reaches its city-wide ambient floor. */
  audioFarDistM: 245,
  /** Minimum ambient floor gain so the whole community can faintly hear the stage. */
  audioFloorGain: 0.1,
} as const;

/** Front-of-stage standing spots for dynamically rotating Live Audience (围观听众). */
export const LIVE_AUDIENCE_SPOTS: ReadonlyArray<readonly [number, number]> = [
  [-128.4, 120.2],
  [-127.6, 122.4],
  [-127.4, 124.8],
  [-128.2, 127.0],
  [-125.6, 121.0],
  [-125.2, 123.8],
  [-125.8, 126.4],
];

/** Entry/exit portals for Live Audience walking naturally in and out of the courtyard. */
export const LIVE_AUDIENCE_ENTRY_PATHS: ReadonlyArray<ReadonlyArray<readonly [number, number]>> = [
  // From B7 east festoon alley (north end) through east main gate
  [[-105, 92], [-105, 118], [-109, 123.5], [-115, 123.5]],
  // From B7 east festoon alley (south end) through east main gate
  [[-105, 134], [-108.5, 125.5], [-115, 123.5]],
  // From B7 south outer sidewalk through south side gate
  [[-128, 144.5], [-121, 144.5], [-121, 137.5], [-123.5, 131]],
];
