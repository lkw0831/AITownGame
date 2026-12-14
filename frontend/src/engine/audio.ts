/**
 * Minimal, restrained ambient sound controller (宜少不宜多):
 * - Only 2 gentle zones: 老王茶馆 (soft distant clinks) & 口袋公园广场 (soft evening rhythm at night only)
 * - Simple linear distance volume scaling + 0.22x cross-floor attenuation
 * - Automatically uses real `/assets/audio/{teahouse,plaza_night}.mp3` if placed on disk (zero 404s)
 */
interface AmbientZone {
  id: 'teahouse' | 'plaza_night';
  u: number;
  w: number;
  floor: number;
  radiusM: number;
  nightOnly: boolean;
  audioEl: HTMLAudioElement | null;
  gain: number;
}

export class AmbientAudio {
  private ctx: AudioContext | null = null;
  private unlocked = false;
  private muted = false;
  private volume = 0.25;
  private nextClinkAt = 0;
  private nextBeatAt = 0;
  private beatStep = 0;

  private zones: AmbientZone[] = [
    { id: 'teahouse', u: 191.0, w: 212.0, floor: 1, radiusM: 22, nightOnly: false, audioEl: null, gain: 0 },
    { id: 'plaza_night', u: 153.0, w: 198.0, floor: 1, radiusM: 24, nightOnly: true, audioEl: null, gain: 0 },
  ];

  constructor() {
    void this.discoverAudioFiles();
  }

  private async discoverAudioFiles(): Promise<void> {
    try {
      const res = await fetch('/api/audio');
      if (!res.ok) return;
      const data = (await res.json()) as { audio?: string[] };
      if (!data.audio) return;
      for (const z of this.zones) {
        const match = data.audio.find((url) => url.includes(`/${z.id}.`));
        if (!match) continue;
        const el = new Audio(match);
        el.loop = true;
        el.volume = 0;
        z.audioEl = el;
      }
    } catch {
      // Procedural gentle fallback remains active
    }
  }

  unlock(): void {
    if (this.unlocked) return;
    this.unlocked = true;
    try {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (Ctx) {
        this.ctx = new Ctx();
        if (this.ctx.state === 'suspended') void this.ctx.resume();
      }
      for (const z of this.zones) {
        if (z.audioEl) void z.audioEl.play().catch(() => {});
      }
    } catch {
      // Ignore autoplay blocks
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (muted) {
      for (const z of this.zones) {
        if (z.audioEl) z.audioEl.volume = 0;
      }
    }
  }

  setVolume(vol: number): void {
    this.volume = Math.max(0, Math.min(1, vol));
  }

  update(u: number, w: number, floor: number, isNight: boolean, nowMs: number): void {
    if (!this.unlocked || this.muted || this.volume <= 0.01) {
      for (const z of this.zones) {
        z.gain = 0;
        if (z.audioEl) z.audioEl.volume = 0;
      }
      return;
    }

    for (const z of this.zones) {
      if (z.nightOnly && !isNight) {
        z.gain = 0;
      } else {
        const dist = Math.hypot(u - z.u, w - z.w);
        const linear = Math.max(0, 1 - dist / z.radiusM);
        const floorFactor = floor === z.floor ? 1 : 0.22;
        z.gain = linear * linear * floorFactor * this.volume;
      }

      if (z.audioEl) {
        z.audioEl.volume = Math.min(1, z.gain);
      }
    }

    // Whisper-gentle procedural fallback ONLY for zones without custom MP3
    if (!this.ctx || this.ctx.state !== 'running') return;

    const tea = this.zones[0];
    if (!tea.audioEl && tea.gain > 0.015 && nowMs >= this.nextClinkAt) {
      this.nextClinkAt = nowMs + 1400 + Math.random() * 2200;
      this.playSoftTone(1150 + Math.random() * 450, 0.045, tea.gain * 0.14, 'triangle');
    }

    const plaza = this.zones[1];
    if (!plaza.audioEl && plaza.gain > 0.015 && nowMs >= this.nextBeatAt) {
      this.nextBeatAt = nowMs + 520;
      const notes = [196, 220, 261.6, 293.7];
      const freq = notes[this.beatStep++ % notes.length];
      this.playSoftTone(freq, 0.16, plaza.gain * 0.12, 'sine');
    }
  }

  private playSoftTone(freq: number, durSec: number, gainPeak: number, type: OscillatorType): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(Math.min(0.25, gainPeak), now + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, now + durSec);
    osc.connect(g);
    g.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + durSec + 0.02);
  }

  dispose(): void {
    for (const z of this.zones) {
      z.audioEl?.pause();
    }
    void this.ctx?.close();
  }
}
