import { LIVE_MUSIC_STAGE, type LiveStageRadioState } from '@aitown/shared';
import { getLiveMusicStreamUrl } from '../api';

export interface ListenerPose {
  x: number;
  y: number;
  z: number;
  fwdX: number;
  fwdZ: number;
  firstPerson: boolean;
  camAlt: number;
}

const { soundOrigin, audioFullDistM, audioFarDistM, audioFloorGain } = LIVE_MUSIC_STAGE;

/**
 * 全服驻唱电台空间声场播放器（Web Audio API）
 * - 基于玩家/相机距拾光音乐小院的距离平滑衰减音量与高频空气感（全城保留 10% 远景氛围）
 * - 第一人称支持左右立体声方位定位；实时输出音频能量驱动 VRM 歌手口型与音箱脉冲
 * - 支持独立歌声开关、TopBar 音量联动、进街机/影院自动静音与浏览器手势自动解锁
 */
export class LiveStageAudioEngine {
  private audio: HTMLAudioElement | null = null;
  private ctx: AudioContext | null = null;
  private gainNode: GainNode | null = null;
  private filterNode: BiquadFilterNode | null = null;
  private pannerNode: StereoPannerNode | null = null;
  private analyser: AnalyserNode | null = null;
  private freqBins: Uint8Array<ArrayBuffer> | null = null;

  private token = '';
  private state: LiveStageRadioState | null = null;
  private clockOffsetMs = 0; // localNow - serverNow
  private loadedTrackId = '';
  private compatRetriedTrackId = '';

  private enabled = true;
  private suppressed = false; // muted or inside an arcade venue
  private userVolume = 0.25; // TopBar slider 0.05..0.6
  private spatialGain = 0.25;
  private targetLowpassHz = 6000;
  private targetPan = 0;

  private pendingSeekSec: number | null = null;
  private gestureBound = false;
  private disposed = false;

  private readonly onGesture = () => {
    this.unbindGesture();
    void this.ensurePlaying();
  };

  setAuthToken(token: string): void {
    if (this.token === token) return;
    this.token = token;
    if (this.state?.currentTrack && this.shouldPlay()) {
      this.loadTrack(this.state.currentTrack.id, false);
    }
  }

  setState(next: LiveStageRadioState | null): void {
    this.state = next;
    if (!next) {
      this.pauseElement();
      return;
    }
    this.clockOffsetMs = Date.now() - next.serverNowMs;
    if (!next.currentTrack) {
      this.loadedTrackId = '';
      this.pauseElement();
      return;
    }
    if (!this.shouldPlay()) return;

    if (this.loadedTrackId !== next.currentTrack.id) {
      this.compatRetriedTrackId = '';
      this.loadTrack(next.currentTrack.id, false);
    } else {
      this.syncPlaybackTime(false);
      void this.ensurePlaying();
    }
  }

  setEnabled(enabled: boolean): void {
    if (this.enabled === enabled) return;
    this.enabled = enabled;
    this.applyPlaybackState();
  }

  setSuppressed(suppressed: boolean): void {
    if (this.suppressed === suppressed) return;
    this.suppressed = suppressed;
    this.applyPlaybackState();
  }

  setUserVolume(sliderVolume: number): void {
    this.userVolume = Math.max(0.05, Math.min(1, sliderVolume));
    this.applyAudioParams();
  }

  updateListener(pose: ListenerPose): void {
    const dx = soundOrigin.x - pose.x;
    const dz = soundOrigin.z - pose.z;
    const dist = Math.hypot(dx, dz);

    // Distance attenuation: full clarity <= 22m, smooth curve down to 10% city-wide floor
    let gain: number;
    let lowpassHz: number;
    if (dist <= audioFullDistM) {
      gain = 1;
      lowpassHz = 20000;
    } else if (dist >= audioFarDistM) {
      gain = audioFloorGain;
      lowpassHz = 1650;
    } else {
      const u = (dist - audioFullDistM) / (audioFarDistM - audioFullDistM);
      const curve = Math.pow(1 - u, 1.65);
      gain = audioFloorGain + (1 - audioFloorGain) * curve;
      lowpassHz = 1650 + (20000 - 1650) * Math.pow(1 - u, 2.2);
    }

    // Slight altitude softening when third-person camera zooms high above town
    if (!pose.firstPerson && pose.camAlt > 28) {
      const altFactor = Math.max(0.45, 1 - (pose.camAlt - 28) / 160);
      gain = Math.max(audioFloorGain, gain * altFactor);
    }

    // Stereo pan relative to listener right vector (right = (-fwdZ, fwdX))
    let pan = 0;
    if (dist > 1.5) {
      const dirX = dx / dist;
      const dirZ = dz / dist;
      const rightX = -pose.fwdZ;
      const rightZ = pose.fwdX;
      const rawPan = Math.max(-1, Math.min(1, dirX * rightX + dirZ * rightZ));
      const panWeight = pose.firstPerson ? 0.82 : 0.28;
      pan = rawPan * panWeight * Math.min(1, dist / 10);
    }

    this.spatialGain = gain;
    this.targetLowpassHz = lowpassHz;
    this.targetPan = pan;
    this.applyAudioParams();
  }

  /** Normalized [0..1] real-time audio energy for VRM lip-sync & speaker woofer pulse */
  getAudioEnergy(): number {
    if (!this.shouldPlay() || !this.analyser || !this.freqBins || !this.audio || this.audio.paused) {
      return 0;
    }
    this.analyser.getByteFrequencyData(this.freqBins);
    // Mid-vocal band bins (~200Hz - 3000Hz)
    let sum = 0;
    const start = 2;
    const end = Math.min(this.freqBins.length, 28);
    for (let i = start; i < end; i++) sum += this.freqBins[i];
    return Math.min(1, sum / ((end - start) * 185));
  }

  dispose(): void {
    this.disposed = true;
    this.unbindGesture();
    if (this.audio) {
      this.audio.pause();
      this.audio.removeAttribute('src');
      this.audio.load();
      this.audio = null;
    }
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.gainNode = null;
    this.filterNode = null;
    this.pannerNode = null;
    this.analyser = null;
    this.freqBins = null;
  }

  private shouldPlay(): boolean {
    return !this.disposed && this.enabled && !this.suppressed && Boolean(this.token && this.state?.currentTrack);
  }

  private applyPlaybackState(): void {
    if (!this.shouldPlay()) {
      this.pauseElement();
      this.applyAudioParams();
      return;
    }
    const track = this.state?.currentTrack;
    if (!track) return;
    if (this.loadedTrackId !== track.id) {
      this.compatRetriedTrackId = '';
      this.loadTrack(track.id, false);
    } else {
      this.syncPlaybackTime(true);
      void this.ensurePlaying();
    }
    this.applyAudioParams();
  }

  private ensureGraph(): HTMLAudioElement {
    if (!this.audio) {
      const el = document.createElement('audio');
      el.crossOrigin = 'anonymous';
      el.preload = 'auto';
      el.addEventListener('loadedmetadata', () => {
        if (this.pendingSeekSec !== null && Number.isFinite(el.duration) && el.duration > 1) {
          const target = Math.max(0, Math.min(el.duration - 0.5, this.pendingSeekSec));
          try {
            el.currentTime = target;
          } catch {
            // ignore unseekable stream
          }
          this.pendingSeekSec = null;
        }
      });
      el.addEventListener('error', () => {
        const track = this.state?.currentTrack;
        if (!track || !this.shouldPlay()) return;
        // Fallback once to server-side ffmpeg MP3 transcode for incompatible codecs
        if (this.compatRetriedTrackId !== track.id) {
          this.compatRetriedTrackId = track.id;
          this.loadTrack(track.id, true);
        }
      });
      this.audio = el;
    }

    if (!this.ctx && typeof AudioContext !== 'undefined') {
      try {
        const ctx = new AudioContext();
        const src = ctx.createMediaElementSource(this.audio);
        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = 18000;
        filter.Q.value = 0.7;

        const panner = ctx.createStereoPanner();
        panner.pan.value = 0;

        const gain = ctx.createGain();
        gain.gain.value = 0;

        const analyser = ctx.createAnalyser();
        analyser.fftSize = 128;
        analyser.smoothingTimeConstant = 0.72;

        src.connect(analyser);
        analyser.connect(filter);
        filter.connect(panner);
        panner.connect(gain);
        gain.connect(ctx.destination);

        this.ctx = ctx;
        this.filterNode = filter;
        this.pannerNode = panner;
        this.gainNode = gain;
        this.analyser = analyser;
        this.freqBins = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
      } catch {
        // Fallback to direct HTMLAudio volume if Web Audio fails
        this.ctx = null;
      }
    }
    return this.audio;
  }

  private getExpectedPosSec(): number {
    if (!this.state?.currentTrack) return 0;
    const serverNow = Date.now() - this.clockOffsetMs;
    const raw = Math.max(0, (serverNow - this.state.startedAtMs) / 1000);
    return Math.min(Math.max(0, this.state.currentTrack.durationSec - 1), raw);
  }

  private loadTrack(trackId: string, compat: boolean): void {
    if (!this.token) return;
    const el = this.ensureGraph();
    this.loadedTrackId = trackId;
    const startSec = this.getExpectedPosSec();
    this.pendingSeekSec = compat ? null : startSec;
    el.src = getLiveMusicStreamUrl(trackId, this.token, compat, compat ? startSec : 0);
    el.load();
    void this.ensurePlaying();
  }

  private syncPlaybackTime(force: boolean): void {
    const el = this.audio;
    if (!el || !this.state?.currentTrack) return;
    if (!Number.isFinite(el.duration) || el.duration <= 1) return;
    const expected = this.getExpectedPosSec();
    const drift = Math.abs(el.currentTime - expected);
    if (force ? drift > 1.2 : drift > 3.2) {
      try {
        el.currentTime = Math.max(0, Math.min(el.duration - 0.5, expected));
      } catch {
        // stream not seekable yet
      }
    }
  }

  private async ensurePlaying(): Promise<void> {
    if (!this.shouldPlay()) return;
    const el = this.ensureGraph();
    if (this.ctx && this.ctx.state === 'suspended') {
      try {
        await this.ctx.resume();
      } catch {
        this.bindGesture();
        return;
      }
    }
    this.applyAudioParams();
    if (!el.paused) return;
    try {
      await el.play();
      this.unbindGesture();
    } catch {
      this.bindGesture();
    }
  }

  private pauseElement(): void {
    if (this.audio && !this.audio.paused) {
      this.audio.pause();
    }
  }

  private applyAudioParams(): void {
    // Map TopBar slider [0.05..0.6] smoothly to comfortable live-music headroom [0.12..0.95]
    const masterScale = Math.min(1, 0.1 + (this.userVolume / 0.6) * 0.85);
    const targetGain = this.shouldPlay() ? masterScale * this.spatialGain : 0;

    if (this.ctx && this.gainNode && this.filterNode && this.pannerNode) {
      const now = this.ctx.currentTime;
      this.gainNode.gain.setTargetAtTime(targetGain, now, 0.08);
      this.filterNode.frequency.setTargetAtTime(this.targetLowpassHz, now, 0.1);
      this.pannerNode.pan.setTargetAtTime(this.targetPan, now, 0.08);
      if (this.audio) this.audio.volume = 1;
    } else if (this.audio) {
      this.audio.volume = Math.max(0, Math.min(1, targetGain));
    }
  }

  private bindGesture(): void {
    if (this.gestureBound || typeof window === 'undefined') return;
    this.gestureBound = true;
    window.addEventListener('pointerdown', this.onGesture, { passive: true });
    window.addEventListener('keydown', this.onGesture, { passive: true });
  }

  private unbindGesture(): void {
    if (!this.gestureBound || typeof window === 'undefined') return;
    this.gestureBound = false;
    window.removeEventListener('pointerdown', this.onGesture);
    window.removeEventListener('keydown', this.onGesture);
  }
}
