import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type {
  CinemaBrowseEntry,
  CinemaCatalogResponse,
  CinemaEpisodeItem,
  CinemaMediaItem,
  CinemaMediaKind,
  CinemaPublicConfig,
  NowShowingMovie,
} from '@aitown/shared';
import type { StoredCinemaConfig, TownDatabase } from './db.js';

const VIDEO_EXTS = new Set(['.mp4', '.mkv', '.webm', '.mov', '.m4v', '.avi', '.ts', '.flv']);
const SUB_EXTS = new Set(['.srt', '.vtt']);

interface OpenListFsEntry {
  name: string;
  size: number;
  is_dir: boolean;
  modified?: string;
}

interface ScrapedMeta {
  title: string;
  year: string;
  score: number | null;
  genres: string;
  overview: string;
  posterUrl: string;
}

interface RawFileRecord {
  name: string;
  fullPath: string;
  folderPath: string;
  folderName: string;
  sizeBytes: number;
}

function stableId(prefix: string, input: string): string {
  return `${prefix}_${crypto.createHash('sha1').update(input).digest('hex').slice(0, 12)}`;
}

function normalizePathList(raw: string): string[] {
  return raw
    .split(/[\n,;]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((p) => (p.startsWith('/') ? p : `/${p}`).replace(/\/+$/, '') || '/');
}

function detectFfmpegBinary(): boolean {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore', timeout: 2500 });
    return true;
  } catch {
    return false;
  }
}

/** Clean noisy netdisk filename/folder into a crisp searchable Chinese/English title + year. */
export function parseTitleAndYear(rawName: string): { title: string; year: string } {
  const noExt = rawName.replace(/\.[a-zA-Z0-9]{2,4}$/, '');
  const yearMatch = noExt.match(/(?:^|[\s._([（-])((?:19|20)\d{2})(?:$|[\s._)\]）-])/);
  const year = yearMatch ? yearMatch[1] : '';

  let s = noExt
    .replace(/【[^】]*】/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\((?:19|20)\d{2}\)/g, ' ')
    .replace(/（(?:19|20)\d{2}）/g, ' ');

  // Cut everything starting from common release/resolution/season markers
  const cutRe =
    /(?:^|[\s._-])(?:S\d{1,2}E\d{1,3}|S\d{1,2}|EP?\d{1,3}|第\s*\d+\s*[集话期季]|2160p|4K|1080p|720p|480p|BluRay|BDRip|WEB-DL|WEBRip|HDTV|REMUX|HEVC|H\.?265|x265|H\.?264|x264|HDR|DV|AAC|DDP\d|DTS|TrueHD|国粤双语|国语|粤语|中英双字|中文字幕|双语字幕|高码|无删减|完整版|全\d+集)/i;
  const cutIdx = s.search(cutRe);
  if (cutIdx > 1) s = s.slice(0, cutIdx);
  if (year) {
    const yIdx = s.indexOf(year);
    if (yIdx > 1) s = s.slice(0, yIdx);
  }
  s = s.replace(/[._]+/g, ' ').replace(/[-–—]+$/, '').replace(/\s+/g, ' ').trim();
  return { title: s || noExt.trim(), year };
}

/** Extract season & episode numbers from a video filename. */
export function parseEpisodeNumbers(fileName: string): { season: number; episode: number; matched: boolean } {
  const stem = fileName.replace(/\.[a-zA-Z0-9]{2,4}$/, '');
  const se = stem.match(/S(\d{1,2})[\s._-]*E(\d{1,3})/i);
  if (se) return { season: Number(se[1]), episode: Number(se[2]), matched: true };
  const zh = stem.match(/第\s*(\d{1,3})\s*[集话期]/);
  if (zh) return { season: 1, episode: Number(zh[1]), matched: true };
  const ep = stem.match(/(?:^|[\s._-])EP?(\d{1,3})(?:$|[\s._-])/i);
  if (ep) return { season: 1, episode: Number(ep[1]), matched: true };
  const tail = stem.match(/(?:^|[\s._-])(\d{1,3})$/);
  if (tail && Number(tail[1]) < 400 && !(Number(tail[1]) >= 1900 && Number(tail[1]) <= 2099)) {
    return { season: 1, episode: Number(tail[1]), matched: true };
  }
  return { season: 1, episode: 1, matched: false };
}

/** Convert standard .srt subtitle text to browser-native WebVTT. */
export function srtToWebVtt(raw: string): string {
  const cleaned = raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (/^WEBVTT/i.test(cleaned.trimStart())) return cleaned;
  const converted = cleaned.replace(
    /(\d{2}:\d{2}:\d{2}),(\d{3})\s*-->\s*(\d{2}:\d{2}:\d{2}),(\d{3})/g,
    '$1.$2 --> $3.$4',
  );
  return `WEBVTT\n\n${converted}`;
}

export class OpenListCinemaService {
  private db: TownDatabase;
  private posterDir: string;
  private ffmpegAvailable: boolean;
  private cachedJwt = '';
  private cachedJwtKey = '';
  private syncing = false;
  private lastSyncAt = 0;
  private lastSyncError = '';
  private onCatalogUpdated?: () => void;

  constructor(options: { db: TownDatabase; dataDir: string; onCatalogUpdated?: () => void }) {
    this.db = options.db;
    this.posterDir = path.join(options.dataDir, 'cinema-posters');
    fs.mkdirSync(this.posterDir, { recursive: true });
    this.ffmpegAvailable = detectFfmpegBinary();
    this.onCatalogUpdated = options.onCatalogUpdated;
  }

  isFfmpegAvailable(): boolean {
    return this.ffmpegAvailable;
  }

  getConfig(): StoredCinemaConfig {
    const saved = this.db.loadCinemaConfig();
    return {
      baseUrl: (saved?.baseUrl || process.env.OPENLIST_BASE_URL || 'http://127.0.0.1:5244').trim().replace(/\/+$/, ''),
      username: (saved?.username || process.env.OPENLIST_USERNAME || '').trim(),
      password: saved?.password || process.env.OPENLIST_PASSWORD || '',
      token: (saved?.token || process.env.OPENLIST_TOKEN || '').trim(),
      moviePaths: saved?.moviePaths ?? process.env.OPENLIST_MOVIE_PATHS ?? '',
      tvPaths: saved?.tvPaths ?? process.env.OPENLIST_TV_PATHS ?? '',
    };
  }

  isConfigured(cfg = this.getConfig()): boolean {
    return Boolean(cfg.baseUrl && (cfg.token || (cfg.username && cfg.password)));
  }

  getPublicConfig(): CinemaPublicConfig {
    const cfg = this.getConfig();
    const items = this.db.listCinemaCatalog();
    return {
      enabled: this.isConfigured(cfg),
      baseUrl: cfg.baseUrl,
      username: cfg.username,
      hasPassword: Boolean(cfg.password),
      hasToken: Boolean(cfg.token),
      moviePaths: cfg.moviePaths,
      tvPaths: cfg.tvPaths,
      ffmpegAvailable: this.ffmpegAvailable,
      syncing: this.syncing,
      lastSyncAt: this.lastSyncAt,
      lastSyncError: this.lastSyncError,
      itemCount: items.length,
    };
  }

  updateConfig(input: Partial<StoredCinemaConfig> & { clearToken?: boolean; clearPassword?: boolean }): CinemaPublicConfig {
    const cur = this.getConfig();
    const next: StoredCinemaConfig = {
      baseUrl: (typeof input.baseUrl === 'string' ? input.baseUrl : cur.baseUrl).trim().replace(/\/+$/, ''),
      username: (typeof input.username === 'string' ? input.username : cur.username).trim(),
      password: input.clearPassword
        ? ''
        : typeof input.password === 'string' && input.password.length > 0
          ? input.password
          : cur.password,
      token: input.clearToken
        ? ''
        : typeof input.token === 'string' && input.token.trim().length > 0
          ? input.token.trim()
          : cur.token,
      moviePaths: typeof input.moviePaths === 'string' ? input.moviePaths.trim() : cur.moviePaths,
      tvPaths: typeof input.tvPaths === 'string' ? input.tvPaths.trim() : cur.tvPaths,
    };
    this.db.saveCinemaConfig(next);
    this.cachedJwt = '';
    this.cachedJwtKey = '';
    return this.getPublicConfig();
  }

  getCatalog(): CinemaCatalogResponse {
    const cfg = this.getConfig();
    const items: CinemaMediaItem[] = this.db.listCinemaCatalog().map(({ posterFile: _pf, ...rest }) => rest);
    return {
      configured: this.isConfigured(cfg),
      ffmpegAvailable: this.ffmpegAvailable,
      syncing: this.syncing,
      lastSyncAt: this.lastSyncAt,
      lastSyncError: this.lastSyncError,
      items,
    };
  }

  getMarqueeMovies(limit = 3): NowShowingMovie[] {
    const items = this.db.listCinemaCatalog();
    if (items.length === 0) return [];
    const preferred = items.filter((i) => i.posterFile);
    const pool = (preferred.length >= 2 ? preferred : items).slice(0, limit);
    return pool.map((m) => ({
      id: m.id,
      title: m.title.slice(0, 32),
      score: m.score,
      cast: m.genres.slice(0, 48),
      showInfo: m.kind === 'series' ? `共 ${m.episodes.length} 集 · 免费观影` : `${m.year || 'IMAX'} · 免费观影`,
      posterPath: m.posterPath,
    }));
  }

  getLocalPosterBuffer(mediaId: string): { buf: Buffer; contentType: string } | null {
    const file = this.db.getCinemaPosterFile(mediaId);
    if (!file) return null;
    const safeName = path.basename(file);
    const full = path.join(this.posterDir, safeName);
    if (!fs.existsSync(full)) return null;
    try {
      const buf = fs.readFileSync(full);
      const ext = path.extname(safeName).toLowerCase();
      const contentType = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
      return { buf, contentType };
    } catch {
      return null;
    }
  }

  private async getAuthHeader(cfg = this.getConfig(), forceRefresh = false): Promise<string> {
    if (cfg.token) return cfg.token;
    if (!cfg.username || !cfg.password) {
      throw new Error('请先在影城片库设置中填写 OpenList 账号密码或 API Token');
    }
    const key = `${cfg.baseUrl}|${cfg.username}|${cfg.password}`;
    if (!forceRefresh && this.cachedJwt && this.cachedJwtKey === key) {
      return this.cachedJwt;
    }
    const res = await fetch(`${cfg.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: cfg.username, password: cfg.password }),
      signal: AbortSignal.timeout(10_000),
    });
    const json = (await res.json()) as { code?: number; message?: string; data?: { token?: string } };
    if (json.code !== 200 || !json.data?.token) {
      throw new Error(`OpenList 登录失败：${json.message || `HTTP ${res.status}`}`);
    }
    this.cachedJwt = json.data.token;
    this.cachedJwtKey = key;
    return this.cachedJwt;
  }

  private async openlistPost<T>(endpoint: string, body: Record<string, unknown>, cfg = this.getConfig()): Promise<T> {
    const call = async (forceRefresh: boolean) => {
      const auth = await this.getAuthHeader(cfg, forceRefresh);
      const res = await fetch(`${cfg.baseUrl}${endpoint}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: auth,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
      return (await res.json()) as { code?: number; message?: string; data?: T };
    };
    let json = await call(false);
    if (json.code === 401 && !cfg.token) {
      json = await call(true);
    }
    if (json.code !== 200 || !json.data) {
      throw new Error(json.message || `OpenList 请求失败 (${json.code ?? 'unknown'})`);
    }
    return json.data;
  }

  async browseDirectory(dirPath = '/', overrideCfg?: Partial<StoredCinemaConfig>): Promise<CinemaBrowseEntry[]> {
    const cur = this.getConfig();
    const cfg: StoredCinemaConfig = {
      baseUrl: (overrideCfg?.baseUrl || cur.baseUrl).trim().replace(/\/+$/, ''),
      username: (overrideCfg?.username ?? cur.username).trim(),
      password: overrideCfg?.password || cur.password,
      token: (overrideCfg?.token || cur.token).trim(),
      moviePaths: cur.moviePaths,
      tvPaths: cur.tvPaths,
    };
    const cleanPath = (dirPath || '/').startsWith('/') ? dirPath || '/' : `/${dirPath}`;
    const data = await this.openlistPost<{ content?: OpenListFsEntry[] | null }>(
      '/api/fs/list',
      { path: cleanPath, page: 1, per_page: 100, refresh: false },
      cfg,
    );
    const list = Array.isArray(data.content) ? data.content : [];
    const base = cleanPath === '/' ? '' : cleanPath.replace(/\/+$/, '');
    return list
      .filter((e) => !e.name.startsWith('.'))
      .sort((a, b) => Number(b.is_dir) - Number(a.is_dir) || a.name.localeCompare(b.name, 'zh-CN'))
      .map((e) => ({
        name: e.name,
        path: `${base}/${e.name}`,
        isDir: Boolean(e.is_dir),
        size: Number(e.size) || 0,
      }));
  }

  private async walkFolder(
    rootPath: string,
    maxDepth: number,
    outVideos: RawFileRecord[],
    outSubs: Map<string, RawFileRecord[]>,
    depth = 0,
  ): Promise<void> {
    if (depth > maxDepth) return;
    let data: { content?: OpenListFsEntry[] | null };
    try {
      data = await this.openlistPost<{ content?: OpenListFsEntry[] | null }>('/api/fs/list', {
        path: rootPath,
        page: 1,
        per_page: 200,
        refresh: false,
      });
    } catch {
      return;
    }
    const entries = Array.isArray(data.content) ? data.content : [];
    const base = rootPath === '/' ? '' : rootPath.replace(/\/+$/, '');
    const folderName = path.posix.basename(rootPath) || '';

    for (const entry of entries) {
      if (!entry.name || entry.name.startsWith('.') || entry.name.startsWith('@')) continue;
      const fullPath = `${base}/${entry.name}`;
      if (entry.is_dir) {
        await this.walkFolder(fullPath, maxDepth, outVideos, outSubs, depth + 1);
      } else {
        const ext = path.posix.extname(entry.name).toLowerCase();
        const rec: RawFileRecord = {
          name: entry.name,
          fullPath,
          folderPath: rootPath,
          folderName,
          sizeBytes: Number(entry.size) || 0,
        };
        if (VIDEO_EXTS.has(ext)) {
          outVideos.push(rec);
        } else if (SUB_EXTS.has(ext)) {
          const list = outSubs.get(rootPath) ?? [];
          list.push(rec);
          outSubs.set(rootPath, list);
        }
      }
    }
  }

  private matchSubtitle(video: RawFileRecord, subsByFolder: Map<string, RawFileRecord[]>): string {
    const subs = subsByFolder.get(video.folderPath);
    if (!subs || subs.length === 0) return '';
    const stem = video.name.replace(/\.[a-zA-Z0-9]{2,4}$/, '').toLowerCase();
    const exact = subs.find((s) => s.name.toLowerCase().startsWith(stem));
    if (exact) return exact.fullPath;
    if (subs.length === 1) return subs[0].fullPath;
    return '';
  }

  private async scrapeMetadataKeyless(rawTitle: string, yearHint: string, kind: CinemaMediaKind): Promise<ScrapedMeta> {
    const query = rawTitle.trim();
    const result: ScrapedMeta = {
      title: query,
      year: yearHint,
      score: null,
      genres: '',
      overview: '',
      posterUrl: '',
    };

    // 1. Primary keyless source: Douban Suggest (fast, covers both Chinese & global Movies + TV series!)
    try {
      const url = `https://movie.douban.com/j/subject_suggest?q=${encodeURIComponent(query)}`;
      const res = await fetch(url, {
        headers: {
          'user-agent':
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          referer: 'https://movie.douban.com/',
        },
        signal: AbortSignal.timeout(7000),
      });
      if (res.ok) {
        const list = (await res.json()) as Array<{
          title?: string;
          img?: string;
          year?: string;
          type?: string;
          episode?: string;
        }>;
        if (Array.isArray(list) && list.length > 0) {
          const preferred =
            list.find(
              (item) =>
                (yearHint ? item.year === yearHint : true) &&
                (kind === 'series' ? Boolean(item.episode) || item.type === 'tv' : item.type === 'movie'),
            ) ??
            list.find((item) => (yearHint ? item.year === yearHint : true)) ??
            list[0];
          if (preferred?.title) result.title = preferred.title.trim();
          if (preferred?.year) result.year = preferred.year.trim();
          if (preferred?.img && /^https?:\/\//i.test(preferred.img)) {
            result.posterUrl = preferred.img
              .replace(/^http:\/\//i, 'https://')
              .replace('/s_ratio_poster/', '/m_ratio_poster/');
          }
        }
      }
    } catch {
      // Fall through to Maoyan
    }

    // 2. Enrichment & fallback: Maoyan Search (score, genres, cast/director, poster fallback)
    try {
      const url = `https://m.maoyan.com/apollo/ajax/search?kw=${encodeURIComponent(result.title)}&cityId=59&stype=-1`;
      const res = await fetch(url, {
        headers: {
          'user-agent':
            'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
        },
        signal: AbortSignal.timeout(6000),
      });
      if (res.ok) {
        const json = (await res.json()) as {
          movies?: {
            list?: Array<{
              nm?: string;
              sc?: number;
              cat?: string;
              act?: string;
              dir?: string;
              img?: string;
              rt?: string;
            }>;
          };
        };
        const hit = json.movies?.list?.[0];
        if (hit) {
          if (typeof hit.sc === 'number' && hit.sc > 0) result.score = Math.round(hit.sc * 10) / 10;
          if (typeof hit.cat === 'string' && hit.cat) result.genres = hit.cat.trim().slice(0, 40);
          const parts = [hit.dir ? `导演：${hit.dir}` : '', hit.act ? `主演：${hit.act}` : ''].filter(Boolean);
          if (parts.length > 0) result.overview = parts.join(' · ').slice(0, 120);
          if (!result.year && typeof hit.rt === 'string') {
            const ym = hit.rt.match(/(19|20)\d{2}/);
            if (ym) result.year = ym[0];
          }
          if (!result.posterUrl && typeof hit.img === 'string' && hit.img) {
            result.posterUrl = hit.img.replace(/^http:\/\//i, 'https://').replace('/w.h/', '/320.450/');
          }
        }
      }
    } catch {
      // Non-fatal
    }

    return result;
  }

  private async downloadPosterToDisk(mediaId: string, posterUrl: string): Promise<string> {
    if (!posterUrl || !/^https:\/\//i.test(posterUrl)) return '';
    try {
      const headers: Record<string, string> = {
        'user-agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      };
      if (posterUrl.includes('doubanio.com')) {
        headers.referer = 'https://movie.douban.com/';
      }
      const res = await fetch(posterUrl, { headers, signal: AbortSignal.timeout(9000) });
      if (!res.ok) return '';
      const ct = (res.headers.get('content-type') ?? '').toLowerCase();
      if (!ct.startsWith('image/')) return '';
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 1024 || buf.length > 4 * 1024 * 1024) return '';
      const ext = ct.includes('png') ? '.png' : ct.includes('webp') ? '.webp' : '.jpg';
      const fileName = `${mediaId}${ext}`;
      fs.writeFileSync(path.join(this.posterDir, fileName), buf);
      return fileName;
    } catch {
      return '';
    }
  }

  async syncCatalog(): Promise<CinemaCatalogResponse> {
    if (this.syncing) return this.getCatalog();
    const cfg = this.getConfig();
    if (!this.isConfigured(cfg)) {
      throw new Error('请先配置 OpenList 地址和账号密码 / API Token');
    }

    this.syncing = true;
    this.lastSyncError = '';
    try {
      const movieRoots = normalizePathList(cfg.moviePaths);
      const tvRoots = normalizePathList(cfg.tvPaths);
      if (movieRoots.length === 0 && tvRoots.length === 0) {
        throw new Error('请至少填写一个电影目录或连续剧目录（如 /夸克网盘/电影）');
      }

      // Preserve existing scraped metadata & local poster files across incremental syncs
      const existingById = new Map(this.db.listCinemaCatalog().map((m) => [m.id, m]));
      const groups = new Map<
        string,
        {
          id: string;
          kind: CinemaMediaKind;
          rawName: string;
          folderPath: string;
          files: Array<{ file: RawFileRecord; subtitlePath: string }>;
        }
      >();

      // Scan Movie Roots
      for (const root of movieRoots) {
        const videos: RawFileRecord[] = [];
        const subs = new Map<string, RawFileRecord[]>();
        await this.walkFolder(root, 3, videos, subs);

        // Group by immediate folder; if a folder has >=2 episode-numbered videos treat as series
        const byFolder = new Map<string, RawFileRecord[]>();
        for (const v of videos) {
          const list = byFolder.get(v.folderPath) ?? [];
          list.push(v);
          byFolder.set(v.folderPath, list);
        }
        for (const [folderPath, files] of byFolder) {
          const isSubfolderSeries =
            folderPath !== root &&
            files.length >= 2 &&
            files.filter((f) => parseEpisodeNumbers(f.name).matched).length >= 2;
          if (isSubfolderSeries) {
            const id = stableId('ser', folderPath);
            groups.set(id, {
              id,
              kind: 'series',
              rawName: path.posix.basename(folderPath),
              folderPath,
              files: files.map((file) => ({ file, subtitlePath: this.matchSubtitle(file, subs) })),
            });
          } else {
            for (const file of files) {
              const id = stableId('mov', file.fullPath);
              const useFolder =
                folderPath !== root &&
                files.length === 1 &&
                parseTitleAndYear(file.name).title.length < 2;
              groups.set(id, {
                id,
                kind: 'movie',
                rawName: useFolder ? path.posix.basename(folderPath) : file.name,
                folderPath: file.folderPath,
                files: [{ file, subtitlePath: this.matchSubtitle(file, subs) }],
              });
            }
          }
        }
      }

      // Scan TV Series Roots
      for (const root of tvRoots) {
        const videos: RawFileRecord[] = [];
        const subs = new Map<string, RawFileRecord[]>();
        await this.walkFolder(root, 4, videos, subs);

        for (const file of videos) {
          // Group under the first folder below tvRoot (e.g. /夸克网盘/连续剧/漫长的季节/S01/E01.mp4 -> /夸克网盘/连续剧/漫长的季节)
          const rel = file.fullPath.slice(root === '/' ? 1 : root.length + 1);
          const firstSeg = rel.split('/')[0] || file.name;
          const isDirectFile = !rel.includes('/');
          const showFolder = isDirectFile ? file.fullPath : `${root === '/' ? '' : root}/${firstSeg}`;
          const id = stableId('ser', showFolder);
          const g = groups.get(id) ?? {
            id,
            kind: 'series' as const,
            rawName: firstSeg,
            folderPath: showFolder,
            files: [],
          };
          g.files.push({ file, subtitlePath: this.matchSubtitle(file, subs) });
          groups.set(id, g);
        }
      }

      const now = Date.now();
      const catalog: Array<Omit<CinemaMediaItem, 'posterPath'> & { posterFile: string }> = [];

      for (const g of groups.values()) {
        const { title: cleanTitle, year: cleanYear } = parseTitleAndYear(g.rawName);
        const prev = existingById.get(g.id);
        const hasCachedPoster = Boolean(prev?.posterFile && fs.existsSync(path.join(this.posterDir, prev.posterFile)));

        let title = prev?.title || cleanTitle;
        let year = prev?.year || cleanYear;
        let score = prev?.score ?? null;
        let genres = prev?.genres || '';
        let overview = prev?.overview || '';
        let posterFile = hasCachedPoster && prev ? prev.posterFile : '';

        if (!hasCachedPoster) {
          const scraped = await this.scrapeMetadataKeyless(cleanTitle, cleanYear, g.kind);
          title = scraped.title || cleanTitle;
          year = scraped.year || cleanYear;
          score = scraped.score;
          genres = scraped.genres;
          overview = scraped.overview;
          if (scraped.posterUrl) {
            posterFile = await this.downloadPosterToDisk(g.id, scraped.posterUrl);
          }
          // Polite delay between scrape requests to avoid rate-limiting
          await new Promise((r) => setTimeout(r, 180));
        }

        const episodes: CinemaEpisodeItem[] = g.files
          .map(({ file, subtitlePath }) => {
            const { season, episode } = parseEpisodeNumbers(file.name);
            return {
              id: stableId('ep', file.fullPath),
              mediaId: g.id,
              season,
              episode,
              title:
                g.kind === 'series'
                  ? season > 1
                    ? `S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}`
                    : `第 ${episode} 集`
                  : title,
              fileName: file.name,
              openlistPath: file.fullPath,
              subtitlePath,
              sizeBytes: file.sizeBytes,
            };
          })
          .sort((a, b) => a.season - b.season || a.episode - b.episode || a.fileName.localeCompare(b.fileName, 'zh-CN'));

        // Re-number series episodes cleanly if filenames had no numbers
        if (g.kind === 'series' && episodes.length > 1 && episodes.every((e) => e.episode === 1)) {
          episodes.forEach((e, idx) => {
            e.episode = idx + 1;
            e.title = `第 ${idx + 1} 集`;
          });
        }

        catalog.push({
          id: g.id,
          kind: g.kind,
          title,
          year,
          score,
          genres,
          overview,
          posterFile,
          folderPath: g.folderPath,
          episodes,
          updatedAt: now,
        });
      }

      this.db.replaceCinemaCatalog(catalog);
      this.lastSyncAt = now;
      this.onCatalogUpdated?.();
      return this.getCatalog();
    } catch (err) {
      this.lastSyncError = err instanceof Error ? err.message : String(err);
      throw err;
    } finally {
      this.syncing = false;
    }
  }

  async resolvePlayableFile(openlistPath: string): Promise<{
    rawUrl: string;
    headers: Record<string, string>;
    size: number;
    name: string;
  }> {
    const data = await this.openlistPost<{
      raw_url?: string;
      header?: string | Record<string, string>;
      size?: number;
      name?: string;
    }>('/api/fs/get', { path: openlistPath });

    if (!data.raw_url) {
      throw new Error('OpenList 未返回可播放直链，请检查网盘挂载状态');
    }
    const headers: Record<string, string> = {};
    if (typeof data.header === 'string' && data.header.trim()) {
      try {
        const parsed = JSON.parse(data.header) as Record<string, unknown>;
        for (const [k, v] of Object.entries(parsed)) {
          if (typeof v === 'string') headers[k] = v;
          else if (Array.isArray(v) && typeof v[0] === 'string') headers[k] = v[0];
        }
      } catch {
        // ignore malformed header JSON
      }
    } else if (data.header && typeof data.header === 'object') {
      for (const [k, v] of Object.entries(data.header)) {
        if (typeof v === 'string') headers[k] = v;
        else if (Array.isArray(v) && typeof v[0] === 'string') headers[k] = v[0];
      }
    }
    // Quark netdisk CDN safety default if OpenList omitted headers
    if (data.raw_url.includes('quark.cn') && !headers.Referer && !headers.referer) {
      headers.Referer = 'https://pan.quark.cn/';
    }
    if (!headers['User-Agent'] && !headers['user-agent']) {
      headers['User-Agent'] =
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
    }
    return {
      rawUrl: data.raw_url,
      headers,
      size: Number(data.size) || 0,
      name: data.name || path.posix.basename(openlistPath),
    };
  }

  async fetchSubtitleVtt(subtitlePath: string): Promise<string | null> {
    if (!subtitlePath) return null;
    try {
      const { rawUrl, headers } = await this.resolvePlayableFile(subtitlePath);
      const res = await fetch(rawUrl, { headers, signal: AbortSignal.timeout(10_000) });
      if (!res.ok) return null;
      const text = await res.text();
      return srtToWebVtt(text);
    } catch {
      return null;
    }
  }
}
