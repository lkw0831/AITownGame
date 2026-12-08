import type { CinemaMarqueeState, NowShowingMovie } from '@aitown/shared';
import { searchWebLive, type WebSearchFn } from './webSearch.js';

interface MaoyanMovieItem {
  id?: number | string;
  nm?: string;
  sc?: number;
  star?: string;
  showInfo?: string;
  img?: string;
  globalReleased?: boolean;
}

interface PosterCacheEntry {
  buf: Buffer;
  contentType: string;
}

export interface CinemaBoardOptions {
  /** Max movies shown on the entrance marquee carousel (default 3). */
  limit?: number;
  /** Refresh interval in ms (default 30 min). */
  refreshIntervalMs?: number;
  disableTimers?: boolean;
  fetchFn?: typeof fetch;
  webSearch?: WebSearchFn;
  onUpdate?: (state: CinemaMarqueeState) => void;
}

const MAOYAN_CHENGDU_URL = 'https://m.maoyan.com/ajax/movieOnInfoList?ci=59';
const MOBILE_HEADERS = {
  'user-agent':
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
  'accept-language': 'zh-CN,zh;q=0.9',
};

export function normalizeMaoyanPosterUrl(rawImg: string | undefined): string {
  if (!rawImg || typeof rawImg !== 'string') return '';
  const trimmed = rawImg.trim().replace(/^http:\/\//i, 'https://');
  if (!/^https:\/\//i.test(trimmed)) return '';
  return trimmed.replace('/w.h/', '/320.450/');
}

export function parseMaoyanNowShowing(
  payload: unknown,
  limit = 3,
): Array<{ movie: NowShowingMovie; sourcePosterUrl: string }> {
  const list = Array.isArray((payload as { movieList?: unknown })?.movieList)
    ? ((payload as { movieList: MaoyanMovieItem[] }).movieList)
    : [];
  const valid = list.filter((m) => typeof m?.nm === 'string' && m.nm.trim().length > 0);
  // Prefer movies actively showing today over future pre-sale titles
  const showingToday = valid.filter(
    (m) => m.globalReleased === true || /今天|正在热映|放映/.test(String(m.showInfo ?? '')),
  );
  const picked = (showingToday.length >= Math.min(2, limit) ? showingToday : valid).slice(0, limit);

  return picked.map((m, idx) => {
    const id = String(m.id ?? `m_${idx + 1}`).replace(/[^a-zA-Z0-9_-]/g, '');
    const sourcePosterUrl = normalizeMaoyanPosterUrl(m.img);
    const rawScore = Number(m.sc);
    return {
      movie: {
        id: id || `m_${idx + 1}`,
        title: String(m.nm).trim().slice(0, 32),
        score: Number.isFinite(rawScore) && rawScore > 0 ? Math.round(rawScore * 10) / 10 : null,
        cast: typeof m.star === 'string' ? m.star.trim().slice(0, 48) : '',
        showInfo: typeof m.showInfo === 'string' ? m.showInfo.trim().slice(0, 40) : '正在热映',
        posterPath: sourcePosterUrl ? `/api/cinema/poster/${id || `m_${idx + 1}`}` : '',
      },
      sourcePosterUrl,
    };
  });
}

function extractTitlesFromWebResults(
  results: Array<{ title: string; snippet: string }>,
  limit: number,
): NowShowingMovie[] {
  const titles: string[] = [];
  const seen = new Set<string>();
  const quoteRe = /《([^《》]{2,18})》/g;
  for (const r of results) {
    for (const match of `${r.title} ${r.snippet}`.matchAll(quoteRe)) {
      const name = match[1].trim();
      if (!name || seen.has(name)) continue;
      seen.add(name);
      titles.push(name);
      if (titles.length >= limit) break;
    }
    if (titles.length >= limit) break;
  }
  return titles.map((title, idx) => ({
    id: `web_${idx + 1}`,
    title,
    score: null,
    cast: '',
    showInfo: '正在热映',
    posterPath: '',
  }));
}

/**
 * Fetches 2-3 live Chengdu now-showing movies (Maoyan primary + Bing/DDG fallback)
 * and serves SSRF-safe proxied posters strictly for the fetched movie IDs.
 */
export class CinemaNowShowingService {
  private limit: number;
  private refreshIntervalMs: number;
  private fetchFn: typeof fetch;
  private webSearch: WebSearchFn;
  private onUpdate?: (state: CinemaMarqueeState) => void;

  private state: CinemaMarqueeState = { movies: [], updatedAt: 0 };
  private sourcePosterUrls = new Map<string, string>();
  private posterCache = new Map<string, PosterCacheEntry>();
  private inflight: Promise<CinemaMarqueeState> | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(options: CinemaBoardOptions = {}) {
    this.limit = Math.max(1, Math.min(5, options.limit ?? 3));
    this.refreshIntervalMs = options.refreshIntervalMs ?? 30 * 60 * 1000;
    this.fetchFn = options.fetchFn ?? globalThis.fetch;
    this.webSearch = options.webSearch ?? searchWebLive;
    this.onUpdate = options.onUpdate;

    if (!options.disableTimers) {
      void this.refresh();
      this.timer = setInterval(() => {
        void this.refresh();
      }, this.refreshIntervalMs);
    }
  }

  getState(): CinemaMarqueeState {
    return {
      movies: this.state.movies.map((m) => ({ ...m })),
      updatedAt: this.state.updatedAt,
    };
  }

  async ensureFresh(): Promise<CinemaMarqueeState> {
    if (
      this.state.movies.length > 0 &&
      Date.now() - this.state.updatedAt < this.refreshIntervalMs
    ) {
      return this.getState();
    }
    return this.refresh();
  }

  async refresh(): Promise<CinemaMarqueeState> {
    if (this.inflight) return this.inflight;
    this.inflight = this.doRefresh().finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  private async doRefresh(): Promise<CinemaMarqueeState> {
    // 1. Primary: Maoyan Chengdu real-time now-showing list (includes poster URLs + scores)
    try {
      const res = await this.fetchFn(MAOYAN_CHENGDU_URL, {
        headers: MOBILE_HEADERS,
        signal: AbortSignal.timeout(7000),
      });
      if (res.ok) {
        const json = await res.json();
        const parsed = parseMaoyanNowShowing(json, this.limit);
        if (parsed.length > 0) {
          this.applyMovies(parsed);
          return this.getState();
        }
      }
    } catch {
      // Fall through to live web search
    }

    // 2. Fallback: live Chinese web search for current Chengdu cinema titles
    try {
      const results = await this.webSearch('成都 正在热映 电影', 5);
      const movies = extractTitlesFromWebResults(results, this.limit);
      if (movies.length > 0) {
        this.applyMovies(movies.map((movie) => ({ movie, sourcePosterUrl: '' })));
      }
    } catch {
      // Keep last known movies if offline
    }
    return this.getState();
  }

  private applyMovies(items: Array<{ movie: NowShowingMovie; sourcePosterUrl: string }>): void {
    const nextUrls = new Map<string, string>();
    for (const item of items) {
      if (item.sourcePosterUrl) {
        nextUrls.set(item.movie.id, item.sourcePosterUrl);
      }
    }
    this.sourcePosterUrls = nextUrls;
    // Evict cached posters no longer on the marquee
    for (const key of this.posterCache.keys()) {
      if (!nextUrls.has(key)) this.posterCache.delete(key);
    }
    this.state = {
      movies: items.map((i) => i.movie),
      updatedAt: Date.now(),
    };
    this.onUpdate?.(this.getState());
  }

  /** SSRF-safe proxy: only fetches poster URLs registered in the current marquee state. */
  async getPosterImage(movieId: string): Promise<PosterCacheEntry | null> {
    const url = this.sourcePosterUrls.get(movieId);
    if (!url) return null;
    const cached = this.posterCache.get(movieId);
    if (cached) return cached;

    try {
      const res = await this.fetchFn(url, {
        headers: MOBILE_HEADERS,
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) return null;
      const contentType = res.headers.get('content-type') || 'image/jpeg';
      if (!contentType.startsWith('image/')) return null;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 128 || buf.length > 5 * 1024 * 1024) return null;
      const entry = { buf, contentType };
      this.posterCache.set(movieId, entry);
      return entry;
    } catch {
      return null;
    }
  }

  close(): void {
    if (this.timer) clearInterval(this.timer);
  }
}
