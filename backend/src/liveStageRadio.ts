import type { LiveMusicTrack, LiveStageRadioState } from '@aitown/shared';
import type { OpenListCinemaService } from './openlistCinema.js';

const AUTO_RESYNC_INTERVAL_MS = 15 * 60 * 1000;
const TRACK_GAP_MS = 1500;

function shuffleAvoidingFirst<T extends { id: string }>(items: readonly T[], avoidFirstId?: string): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  if (avoidFirstId && arr.length > 1 && arr[0].id === avoidFirstId) {
    const swapIdx = 1 + Math.floor(Math.random() * (arr.length - 1));
    const tmp = arr[0];
    arr[0] = arr[swapIdx];
    arr[swapIdx] = tmp;
  }
  return arr;
}

/**
 * Server-authoritative radio scheduler for 拾光音乐小院 (Starlight Music Courtyard).
 * Keeps every online player synced to the same shuffled OpenList track & playback timestamp.
 */
export class LiveStageRadio {
  private readonly openlist: OpenListCinemaService;
  private readonly onStateChanged?: (state: LiveStageRadioState) => void;
  private tracks: LiveMusicTrack[] = [];
  private queue: LiveMusicTrack[] = [];
  private currentTrack: LiveMusicTrack | null = null;
  private startedAtMs = 0;
  private trackSeq = 0;
  private resyncTimer: NodeJS.Timeout | null = null;

  constructor(options: {
    openlist: OpenListCinemaService;
    onStateChanged?: (state: LiveStageRadioState) => void;
    disableTimers?: boolean;
  }) {
    this.openlist = options.openlist;
    this.onStateChanged = options.onStateChanged;
    this.reloadPlaylist(Date.now(), false);

    if (!options.disableTimers) {
      // Auto-sync once shortly after boot if OpenList is already configured, then periodically every 15m
      if (this.openlist.isConfigured()) {
        void this.openlist.syncMusicPlaylist().catch(() => {});
      }
      this.resyncTimer = setInterval(() => {
        if (!this.openlist.isConfigured()) return;
        void this.openlist.syncMusicPlaylist().catch(() => {});
      }, AUTO_RESYNC_INTERVAL_MS);
    }
  }

  reloadPlaylist(nowMs = Date.now(), emit = true): void {
    const nextTracks = this.openlist.getMusicTracks();
    this.tracks = nextTracks;

    if (nextTracks.length === 0) {
      const hadTrack = this.currentTrack !== null;
      this.queue = [];
      this.currentTrack = null;
      this.startedAtMs = 0;
      if (hadTrack) this.trackSeq++;
      if (emit) this.onStateChanged?.(this.getState(nowMs));
      return;
    }

    // Keep current track seamless if it still exists in the refreshed playlist
    if (this.currentTrack) {
      const stillPresent = nextTracks.find((t) => t.id === this.currentTrack!.id);
      if (stillPresent) {
        this.currentTrack = stillPresent;
        this.queue = shuffleAvoidingFirst(
          nextTracks.filter((t) => t.id !== stillPresent.id),
          stillPresent.id,
        );
        if (emit) this.onStateChanged?.(this.getState(nowMs));
        return;
      }
    }

    this.queue = shuffleAvoidingFirst(nextTracks);
    this.advanceTrack(nowMs, emit);
  }

  /** Called from realtime 20Hz loop when players are online (or lazily on state read). */
  step(nowMs = Date.now()): void {
    if (this.tracks.length === 0) return;
    if (!this.currentTrack) {
      this.advanceTrack(nowMs, true);
      return;
    }
    const trackDurMs = Math.max(15_000, Math.round(this.currentTrack.durationSec * 1000)) + TRACK_GAP_MS;
    if (nowMs >= this.startedAtMs + trackDurMs) {
      // Fast-forward cleanly if server was idle for multiple tracks
      this.advanceTrack(nowMs, true);
    }
  }

  getState(nowMs = Date.now()): LiveStageRadioState {
    if (this.currentTrack) {
      const trackDurMs = Math.max(15_000, Math.round(this.currentTrack.durationSec * 1000)) + TRACK_GAP_MS;
      if (nowMs >= this.startedAtMs + trackDurMs) {
        this.advanceTrack(nowMs, false);
      }
    } else if (this.tracks.length > 0) {
      this.advanceTrack(nowMs, false);
    }
    const syncMeta = this.openlist.getMusicSyncMeta();
    return {
      configured: this.openlist.isConfigured(),
      trackCount: this.tracks.length,
      currentTrack: this.currentTrack,
      startedAtMs: this.startedAtMs,
      serverNowMs: nowMs,
      trackSeq: this.trackSeq,
      lastSyncAt: syncMeta.lastSyncAt,
      lastSyncError: syncMeta.lastSyncError,
    };
  }

  stop(): void {
    if (this.resyncTimer) {
      clearInterval(this.resyncTimer);
      this.resyncTimer = null;
    }
  }

  private advanceTrack(nowMs: number, emit: boolean): void {
    if (this.tracks.length === 0) {
      this.currentTrack = null;
      this.startedAtMs = 0;
      return;
    }
    if (this.queue.length === 0) {
      this.queue = shuffleAvoidingFirst(this.tracks, this.currentTrack?.id);
    }
    this.currentTrack = this.queue.shift() ?? this.tracks[0];
    this.startedAtMs = nowMs;
    this.trackSeq++;
    if (emit) {
      this.onStateChanged?.(this.getState(nowMs));
    }
  }
}
