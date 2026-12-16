export type RhythmTheme = 'plaza' | 'concert';
export type RhythmDifficulty = 'easy' | 'normal' | 'hard';

export interface RhythmTrackSpec {
  id: string;
  theme: RhythmTheme;
  title: string;
  subtitle: string;
  bpm: number;
  bars: number; // 4 beats per bar -> total song length
  leadVoice: 'synth' | 'brass' | 'suona' | 'guitar' | 'piano' | 'folk_rock';
  accentColor: string;
  /** 16-step (4-bar in quarter/eighth feel) repeating melodic motifs (MIDI pitch, 0 = rest). */
  melodyA: number[];
  melodyB: number[];
  /** 4-bar chord root bass MIDI pitches (1 per bar). */
  bassProgression: number[];
  /** Chord intervals above bass root for warm background pads. */
  chordIntervals: number[][];
}

export interface ChartNote {
  id: number;
  lane: 0 | 1 | 2 | 3;
  timeSec: number;
  endTimeSec: number; // equal to timeSec for tap notes; > timeSec for hold notes
  kind: 'tap' | 'hold';
  judged: boolean;
  holding: boolean;
  holdCompleted: boolean;
}

export const RHYTHM_TRACKS: readonly RhythmTrackSpec[] = [
  // === B5 口袋公园 · 夜市坝坝舞 ===
  {
    id: 'plaza_disco',
    theme: 'plaza',
    title: '银杏夜市迪斯科',
    subtitle: '暖金灯笼 · 复古贝斯广场律动',
    bpm: 112,
    bars: 20,
    leadVoice: 'synth',
    accentColor: '#f43f5e',
    // F major pentatonic groovy hook (F4=65, G4=67, A4=69, C5=72, D5=74, F5=77)
    melodyA: [69, 0, 72, 74, 72, 0, 69, 67, 65, 0, 67, 69, 72, 0, 69, 0],
    melodyB: [74, 74, 77, 74, 72, 0, 69, 72, 74, 0, 72, 69, 67, 69, 65, 0],
    bassProgression: [41, 45, 46, 48], // F2, A2, Bb2, C3
    chordIntervals: [
      [12, 16, 19],
      [12, 15, 19],
      [12, 16, 19],
      [12, 16, 19],
    ],
  },
  {
    id: 'plaza_swing',
    theme: 'plaza',
    title: '蓉城夜宵摇摆',
    subtitle: '烧烤冰粉 · 欢快铜管电子节拍',
    bpm: 124,
    bars: 22,
    leadVoice: 'brass',
    accentColor: '#f97316',
    // G major upbeat (G4=67, A4=69, B4=71, D5=74, E5=76, G5=79)
    melodyA: [67, 71, 74, 0, 76, 74, 71, 0, 69, 71, 74, 76, 74, 0, 71, 0],
    melodyB: [79, 0, 76, 74, 76, 79, 74, 0, 71, 74, 76, 74, 71, 69, 67, 0],
    bassProgression: [43, 47, 48, 50], // G2, B2, C3, D3
    chordIntervals: [
      [12, 16, 19],
      [12, 15, 19],
      [12, 16, 19],
      [12, 16, 19],
    ],
  },
  {
    id: 'plaza_suona',
    theme: 'plaza',
    title: '川味电音狂想',
    subtitle: '全场沸腾 · 国潮高能燃曲',
    bpm: 136,
    bars: 24,
    leadVoice: 'suona',
    accentColor: '#ec4899',
    // A minor pentatonic festive burner (A4=69, C5=72, D5=74, E5=76, G5=79, A5=81)
    melodyA: [69, 72, 74, 76, 79, 0, 76, 74, 72, 74, 76, 74, 72, 0, 69, 0],
    melodyB: [81, 79, 76, 79, 81, 0, 76, 74, 76, 79, 76, 74, 72, 74, 69, 0],
    bassProgression: [45, 43, 41, 40], // A2, G2, F2, E2
    chordIntervals: [
      [12, 15, 19],
      [12, 16, 19],
      [12, 16, 19],
      [12, 16, 19],
    ],
  },

  // === B3 音乐厅广场 · 蓉城民谣夜 ===
  {
    id: 'concert_breeze',
    theme: 'concert',
    title: '锦江晚风',
    subtitle: '星空微风 · 温暖木吉他指弹',
    bpm: 94,
    bars: 18,
    leadVoice: 'guitar',
    accentColor: '#38bdf8',
    // C major warm folk (C4=60, D4=62, E4=64, G4=67, A4=69, C5=72)
    melodyA: [64, 0, 67, 0, 69, 67, 64, 0, 62, 0, 64, 67, 64, 0, 60, 0],
    melodyB: [72, 0, 69, 67, 69, 0, 67, 64, 67, 0, 64, 62, 60, 0, 64, 0],
    bassProgression: [36, 45, 41, 43], // C2, A2, F2, G2
    chordIntervals: [
      [12, 16, 19],
      [12, 15, 19],
      [12, 16, 19],
      [12, 16, 19],
    ],
  },
  {
    id: 'concert_rain_piano',
    theme: 'concert',
    title: '梧桐雨夜钢琴',
    subtitle: '落叶灯影 · 抒情钢琴与弦乐',
    bpm: 108,
    bars: 20,
    leadVoice: 'piano',
    accentColor: '#a855f7',
    // D minor lyrical (D4=62, F4=65, G4=67, A4=69, Bb4=70, C5=72, D5=74)
    melodyA: [69, 0, 70, 69, 67, 0, 65, 67, 69, 0, 65, 0, 62, 65, 67, 0],
    melodyB: [74, 0, 72, 70, 69, 70, 69, 67, 65, 67, 69, 67, 65, 64, 62, 0],
    bassProgression: [38, 46, 48, 45], // D2, Bb2, C3, A2
    chordIntervals: [
      [12, 15, 19],
      [12, 16, 19],
      [12, 16, 19],
      [12, 16, 19],
    ],
  },
  {
    id: 'concert_starlight',
    theme: 'concert',
    title: '星空下的小酒馆',
    subtitle: '荧光成海 · 轻快民谣摇滚',
    bpm: 128,
    bars: 22,
    leadVoice: 'folk_rock',
    accentColor: '#818cf8',
    // E major bright folk rock (E4=64, F#4=66, G#4=68, B4=71, C#5=73, E5=76)
    melodyA: [68, 71, 73, 0, 71, 68, 66, 0, 64, 68, 71, 68, 66, 0, 64, 0],
    melodyB: [76, 0, 73, 71, 73, 76, 71, 0, 68, 71, 73, 71, 68, 66, 64, 0],
    bassProgression: [40, 47, 49, 45], // E2, B2, C#3, A2
    chordIntervals: [
      [12, 16, 19],
      [12, 16, 19],
      [12, 15, 19],
      [12, 16, 19],
    ],
  },
];

export function getTracksByTheme(theme: RhythmTheme): RhythmTrackSpec[] {
  return RHYTHM_TRACKS.filter((t) => t.theme === theme);
}

/** Deterministic musical chart generator tightly synced to the track's real melody & phrase structure. */
export function buildChart(track: RhythmTrackSpec, difficulty: RhythmDifficulty): ChartNote[] {
  const notes: ChartNote[] = [];
  const beatSec = 60 / track.bpm;
  const stepSec = beatSec / 2; // eighth-note grid (8 steps per 4/4 bar)
  const leadInSec = beatSec * 4; // 1 bar countdown before first note
  let id = 1;

  // Map MIDI pitch smoothly to 4 lanes so rising melody flows left -> right!
  const allPitches = [...track.melodyA, ...track.melodyB].filter((p) => p > 0);
  const minP = Math.min(...allPitches);
  const maxP = Math.max(...allPitches);
  const pitchToLane = (midi: number): 0 | 1 | 2 | 3 => {
    const norm = maxP === minP ? 0.5 : (midi - minP) / (maxP - minP);
    return Math.max(0, Math.min(3, Math.floor(norm * 3.99))) as 0 | 1 | 2 | 3;
  };

  const totalSteps = track.bars * 8;
  let lastLane = -1;

  for (let step = 0; step < totalSteps; step++) {
    const bar = Math.floor(step / 8);
    // Keep last bar clean as an outro
    if (bar >= track.bars - 1) break;

    const sectionB = Math.floor(bar / 4) % 2 === 1;
    const motif = sectionB ? track.melodyB : track.melodyA;
    const pitch = motif[step % motif.length];
    if (pitch <= 0) continue;

    // Difficulty density filter
    const isOnBeat = step % 2 === 0;
    if (difficulty === 'easy' && !isOnBeat) continue;
    if (difficulty === 'normal' && !isOnBeat && step % 4 === 3 && bar % 2 === 0) continue;

    const timeSec = leadInSec + step * stepSec;
    let lane = pitchToLane(pitch);
    // Avoid awkward rapid same-lane jackhammers on easy/normal
    if (lane === lastLane && difficulty !== 'hard') {
      lane = ((lane + 1) % 4) as 0 | 1 | 2 | 3;
    }
    lastLane = lane;

    // Look ahead: if next 2 steps are rest, turn this into a satisfying Hold note on normal/hard!
    const next1 = motif[(step + 1) % motif.length];
    const next2 = motif[(step + 2) % motif.length];
    const canHold = difficulty !== 'easy' && next1 === 0 && (next2 === 0 || step % 8 === 6);
    const holdDur = canHold ? stepSec * 1.75 : 0;

    notes.push({
      id: id++,
      lane,
      timeSec,
      endTimeSec: timeSec + holdDur,
      kind: canHold ? 'hold' : 'tap',
      judged: false,
      holding: false,
      holdCompleted: false,
    });

    // Rhythmic double-chord bursts on chorus downbeats (normal & hard)
    const isChordAccent =
      (difficulty === 'hard' && step % 8 === 0 && bar >= 2) ||
      (difficulty === 'hard' && sectionB && step % 8 === 4) ||
      (difficulty === 'normal' && sectionB && step % 16 === 0);
    if (isChordAccent && !canHold) {
      const twinLane = ((lane + 2) % 4) as 0 | 1 | 2 | 3;
      notes.push({
        id: id++,
        lane: twinLane,
        timeSec,
        endTimeSec: timeSec,
        kind: 'tap',
        judged: false,
        holding: false,
        holdCompleted: false,
      });
    }
  }

  return notes;
}

export function getTrackDurationSec(track: RhythmTrackSpec): number {
  const beatSec = 60 / track.bpm;
  return beatSec * 4 + track.bars * beatSec * 4;
}
