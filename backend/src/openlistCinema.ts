import crypto from 'node:crypto';
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type {
  CinemaBrowseEntry,
  CinemaCatalogResponse,
  CinemaEpisodeItem,
  CinemaMediaItem,
  CinemaMediaKind,
  CinemaPublicConfig,
  LiveMusicTrack,
  LiveVocalRole,
  NowShowingMovie,
} from '@aitown/shared';
import type { StoredCinemaConfig, TownDatabase } from './db.js';

const VIDEO_EXTS = new Set(['.mp4', '.mkv', '.webm', '.mov', '.m4v', '.avi', '.ts', '.flv']);
const AUDIO_EXTS = new Set(['.mp3', '.m4a', '.aac', '.ogg', '.opus', '.wav', '.flac', '.wma', '.ape']);
const SUB_EXTS = new Set(['.srt', '.vtt', '.ass']);
const SKIP_DIR_RE = /^(?:sample|screens|screenshots|bdmv|certificate|extras|featurettes|subs|subtitles|\..*|@.*)$/i;
const PROMO_FILE_RE = /(?:更多.*请访问|请访问\s*www\.|www\.(?:bp|hd|pt)hdtv\.com|宣传片|公众号|扫码关注)/i;
const MIN_MAIN_VIDEO_BYTES = 15 * 1024 * 1024; // 15 MB threshold to drop tiny ad clips when real videos exist
const DEFAULT_MUSIC_DURATION_SEC = 210;
const MUSIC_META_KEY = 'live_music_tracks';

function classifyVocalByRelativePath(relPath: string): LiveVocalRole {
  const segs = relPath.split('/').slice(0, -1).filter(Boolean);
  for (const seg of segs) {
    const s = seg.trim();
    if (/^(?:男|男唱|男声|男生|male|man|boy|boys)$/i.test(s) || /男唱|男声/.test(s)) return 'male';
    if (/^(?:女|女唱|女声|女生|female|woman|girl|girls)$/i.test(s) || /女唱|女声/.test(s)) return 'female';
    if (/^(?:合唱|对唱|男女|男女合唱|duet|mix)$/i.test(s) || /合唱|对唱/.test(s)) return 'duet';
  }
  return 'duet';
}

function parseTrackTitleAndArtist(fileName: string): { title: string; artist: string } {
  const stem = fileName
    .replace(/\.[a-zA-Z0-9]{2,5}$/, '')
    .replace(/^\d{1,3}[\s._-]+(?=\S)/, '')
    .replace(/【[^】]*】/g, '')
    .replace(/\[[^\]]*\]/g, '')
    .trim();
  const sep = stem.match(/^(.+?)\s*[-–—]\s*(.+)$/);
  if (sep && sep[1].trim().length >= 1 && sep[2].trim().length >= 1) {
    return { artist: sep[1].trim().slice(0, 32), title: sep[2].trim().slice(0, 48) };
  }
  return { artist: '', title: (stem || fileName).slice(0, 48) };
}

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

/** Clean real-world Quark / BT folder & file names into a crisp searchable title + year. */
function parseTitleAndYear(rawName: string): { title: string; year: string } {
  const noExt = rawName.replace(/\.(?:mp4|mkv|webm|mov|m4v|avi|ts|flv|nfo)$/i, '');
  const yearMatch = noExt.match(/(?:^|[\s._([（【-])((?:19|20)\d{2})(?:$|[\s._)\]）】-])/);
  const year = yearMatch ? yearMatch[1] : '';

  let s = noExt.trim();

  // Handle "[心想事成][2023][全36集]..." where the actual title is inside the leading [brackets]
  const leadingBracketTitle = s.match(/^\[([^\]]{2,30})\]\s*\[(?:(?:19|20)\d{2}|全\d+集|国语|中字|4K|1080)/i);
  if (leadingBracketTitle) {
    s = leadingBracketTitle[1];
  } else {
    // Strip site release prefixes like 【高清剧集网发布 www.BPHDTV.com】 and bracketed tech tags
    s = s
      .replace(/【[^】]*】/g, ' ')
      .replace(/\[[^\]]*\]/g, ' ')
      .replace(/\((?:19|20)\d{2}\)/g, ' ')
      .replace(/（(?:19|20)\d{2}）/g, ' ');
  }

  // Strip Quark single-letter anti-censorship prefix like "T 特别小组" / "D 独角兽之死" / "W 无I.限超I.越班"
  s = s.replace(/^[A-Z]\s+(?=[\u4e00-\u9fa5])/u, '');
  // Strip noisy obfuscation like "I." inside Chinese titles ("无I.限超I.越班" -> "无限超越班")
  s = s.replace(/([\u4e00-\u9fa5])[I|]\.(?=[\u4e00-\u9fa5])/gu, '$1');
  // Collapse single dots between Chinese characters ("锦.囊.妙.录" -> "锦囊妙录")
  while (/([\u4e00-\u9fa5])\.(?=[\u4e00-\u9fa5])/u.test(s)) {
    s = s.replace(/([\u4e00-\u9fa5])\.(?=[\u4e00-\u9fa5])/gu, '$1');
  }

  // Cut trailing release/resolution/season markers
  const cutRe =
    /(?:^|[\s._（(「-])(?:S\d{1,2}E\d{1,3}|S\d{1,2}|EP?\d{1,3}|第\s*\d+\s*[集话期]|2160p|4K|1080p|720p|480p|BluRay|BDRip|CHDRip|WEB-DL|WEBRip|WEB\.|HDTV|REMUX|Hybrid|HEVC|H\.?265|x265|H\.?264|x264|HDR|DV|DoVi|AAC|DDP\d|DD\d|DTS|TrueHD|Atmos|杜比|内封|外挂|内嵌|国粤双语|国语|粤语|中英双字|中文字幕|双语字幕|高码|无删减|完整版|全\d+集|更新至)/i;
  const cutIdx = s.search(cutRe);
  if (cutIdx > 1) s = s.slice(0, cutIdx);
  if (year) {
    const yIdx = s.indexOf(year);
    if (yIdx > 1) s = s.slice(0, yIdx);
  }

  // If title starts with clean Chinese followed by a dot/space English alias ("悬案解码 .Dept.Q" / "泰坦尼克号 .Titanic"), keep Chinese
  const zhLead = s
    .trim()
    .match(/^([\u4e00-\u9fa5][\u4e00-\u9fa5\d：:·\s第季]{1,22}?)(?:\s*\.[A-Za-z]|\s+[A-Za-z]{3,})/);
  if (zhLead && zhLead[1].trim().length >= 2) {
    s = zhLead[1];
  }

  s = s
    .replace(/[._]+/g, ' ')
    .replace(/[-–—（(\s]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  return { title: s || noExt.trim(), year };
}

/** Extract season & episode numbers from a video filename. */
function parseEpisodeNumbers(fileName: string): { season: number; episode: number; matched: boolean } {
  const stem = fileName.replace(/\.[a-zA-Z0-9]{2,4}$/, '');
  const se = stem.match(/S(\d{1,2})[\s._-]*E(\d{1,3})/i);
  if (se) return { season: Number(se[1]), episode: Number(se[2]), matched: true };
  const zh = stem.match(/第\s*(\d{1,3})\s*[集话期]/);
  if (zh) return { season: 1, episode: Number(zh[1]), matched: true };
  const ep = stem.match(/(?:^|[\s._-])EP?(\d{1,3})(?:$|[\s._-])/i);
  if (ep) return { season: 1, episode: Number(ep[1]), matched: true };
  // Leading episode number like "01.mkv", "07 4K.mp4", "15 4K.mkv", "10 HDR.mkv"
  const lead = stem.match(/^(\d{1,3})(?:$|[\s._-])/);
  if (lead && Number(lead[1]) > 0 && Number(lead[1]) < 400) {
    return { season: 1, episode: Number(lead[1]), matched: true };
  }
  const tail = stem.match(/(?:^|[\s._-])(\d{1,3})$/);
  if (tail && Number(tail[1]) > 0 && Number(tail[1]) < 400) {
    return { season: 1, episode: Number(tail[1]), matched: true };
  }
  return { season: 1, episode: 1, matched: false };
}

/** Convert standard .srt or .ass subtitle text to browser-native WebVTT. */
function subtitleToWebVtt(raw: string, ext: string): string {
  const cleaned = raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (/^WEBVTT/i.test(cleaned.trimStart())) return cleaned;

  if (ext === '.ass') {
    const cues: string[] = [];
    for (const line of cleaned.split('\n')) {
      if (!line.startsWith('Dialogue:')) continue;
      const parts = line.slice(9).split(',');
      if (parts.length < 10) continue;
      const start = formatAssTime(parts[1].trim());
      const end = formatAssTime(parts[2].trim());
      const text = parts
        .slice(9)
        .join(',')
        .replace(/\{[^}]*\}/g, '')
        .replace(/\\N/g, '\n')
        .replace(/\\n/g, '\n')
        .trim();
      if (start && end && text) {
        cues.push(`${start} --> ${end}\n${text}`);
      }
    }
    return `WEBVTT\n\n${cues.join('\n\n')}\n`;
  }

  const converted = cleaned.replace(
    /(\d{2}:\d{2}:\d{2}),(\d{3})\s*-->\s*(\d{2}:\d{2}:\d{2}),(\d{3})/g,
    '$1.$2 --> $3.$4',
  );
  return `WEBVTT\n\n${converted}`;
}

function formatAssTime(ts: string): string {
  const m = ts.match(/^(\d+):(\d{2}):(\d{2})\.(\d{1,3})$/);
  if (!m) return '';
  const hh = m[1].padStart(2, '0');
  const ms = (m[4] + '000').slice(0, 3);
  return `${hh}:${m[2]}:${m[3]}.${ms}`;
}

function isUsableTitle(name: string): boolean {
  const { title } = parseTitleAndYear(name);
  if (title.length < 2) return false;
  if (/^(?:4k|1080p|720p|hdr|dv|sdr|aoc|nfo|movie|movies|tv|series)$/i.test(title)) return false;
  if (/[\u{1F300}-\u{1FAFF}]/u.test(title)) return false;
  return true;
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
  private musicSyncing = false;
  private lastMusicSyncAt = 0;
  private lastMusicSyncError = '';
  private durationCache = new Map<string, number>();
  private onCatalogUpdated?: () => void;
  private onMusicUpdated?: () => void;

  constructor(options: {
    db: TownDatabase;
    dataDir: string;
    onCatalogUpdated?: () => void;
    onMusicUpdated?: () => void;
  }) {
    this.db = options.db;
    this.posterDir = path.join(options.dataDir, 'cinema-posters');
    fs.mkdirSync(this.posterDir, { recursive: true });
    this.ffmpegAvailable = detectFfmpegBinary();
    this.onCatalogUpdated = options.onCatalogUpdated;
    this.onMusicUpdated = options.onMusicUpdated;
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
      musicPaths: saved?.musicPaths || process.env.OPENLIST_MUSIC_PATHS || '/music',
    };
  }

  isConfigured(cfg = this.getConfig()): boolean {
    return Boolean(cfg.baseUrl && (cfg.token || (cfg.username && cfg.password)));
  }

  getPublicConfig(): CinemaPublicConfig {
    const cfg = this.getConfig();
    const items = this.db.listCinemaCatalog();
    const musicTracks = this.getMusicTracks();
    return {
      enabled: this.isConfigured(cfg),
      baseUrl: cfg.baseUrl,
      username: cfg.username,
      hasPassword: Boolean(cfg.password),
      hasToken: Boolean(cfg.token),
      moviePaths: cfg.moviePaths,
      tvPaths: cfg.tvPaths,
      musicPaths: cfg.musicPaths,
      ffmpegAvailable: this.ffmpegAvailable,
      syncing: this.syncing || this.musicSyncing,
      lastSyncAt: this.lastSyncAt,
      lastSyncError: this.lastSyncError,
      itemCount: items.length,
      musicTrackCount: musicTracks.length,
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
      musicPaths: typeof input.musicPaths === 'string' ? input.musicPaths.trim() : cur.musicPaths,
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
      musicPaths: cur.musicPaths,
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
        if (SKIP_DIR_RE.test(entry.name)) continue;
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
          if (PROMO_FILE_RE.test(entry.name)) continue;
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
    return subs.find((s) => /简|chs|zh|中/i.test(s.name))?.fullPath ?? subs[0].fullPath;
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

    // 1. Primary keyless source: Douban Suggest (covers both Chinese & foreign Movies + TV series)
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
        throw new Error('请至少填写一个电影目录或连续剧目录（如 /夸克网盘/来自：分享）');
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
          files: Array<{ file: RawFileRecord; subtitlePath: string; edition: string }>;
        }
      >();

      const scanRoot = async (root: string, forceSeries: boolean) => {
        const videos: RawFileRecord[] = [];
        const subs = new Map<string, RawFileRecord[]>();
        await this.walkFolder(root, 3, videos, subs);

        // Group every discovered video by its top-level item directly under `root`
        const byTop = new Map<string, RawFileRecord[]>();
        for (const v of videos) {
          const rel = v.fullPath.slice(root === '/' ? 1 : root.length + 1);
          const firstSeg = rel.split('/')[0] || v.name;
          const isDirectFile = !rel.includes('/');
          const topKey = isDirectFile ? v.fullPath : `${root === '/' ? '' : root}/${firstSeg}`;
          const list = byTop.get(topKey) ?? [];
          list.push(v);
          byTop.set(topKey, list);
        }

        for (const [topPath, rawFiles] of byTop) {
          const topName = path.posix.basename(topPath);
          // Skip non-film course/study folders cleanly
          if (/(?:初中数学|高中数学|考研|网课|教程|试卷|新课标)/.test(topName)) continue;

          // Filter out tiny promo/sample clips if real feature files (>15MB) exist in this folder
          const largeFiles = rawFiles.filter((f) => f.sizeBytes >= MIN_MAIN_VIDEO_BYTES || f.sizeBytes === 0);
          const files = largeFiles.length > 0 ? largeFiles : rawFiles;
          if (files.length === 0) continue;

          // Determine series vs movie:
          // - Forced by tvPaths, OR folder name mentions 集/季/S01, OR >=2 distinct episode numbers exist
          const epNumbers = new Set(
            files.map((f) => parseEpisodeNumbers(f.name)).filter((p) => p.matched).map((p) => `${p.season}-${p.episode}`),
          );
          const hasSeriesCue =
            forceSeries ||
            epNumbers.size >= 2 ||
            /(?:全\d+集|更新至|第[一二三四五六七八九十\d]+季|S\d{1,2}E\d{1,2})/i.test(topName) ||
            (files.length >= 4 && files.every((f) => f.folderPath === files[0].folderPath));

          // If a folder contains multiple resolution subfolders (e.g. 1080P & 4K.DV), prefer 1080P/MP4 for web playback or dedupe single movie
          const bySubfolder = new Map<string, RawFileRecord[]>();
          for (const f of files) {
            const sub = f.folderPath === topPath ? '' : path.posix.relative(topPath, f.folderPath);
            const list = bySubfolder.get(sub) ?? [];
            list.push(f);
            bySubfolder.set(sub, list);
          }

          let chosenFiles: Array<{ file: RawFileRecord; edition: string }> = [];
          if (!hasSeriesCue && files.length > 1) {
            // Multiple versions of a single movie (e.g. 4K SDR vs 4K DV): pick the most web-friendly single file (prefer mp4/1080p/SDR)
            const ranked = [...files].sort((a, b) => {
              const score = (f: RawFileRecord) =>
                (f.name.toLowerCase().endsWith('.mp4') ? 4 : 0) +
                (/1080p/i.test(f.fullPath) ? 3 : 0) +
                (/sdr/i.test(f.fullPath) ? 2 : 0) -
                (/dv|杜比视界/i.test(f.fullPath) ? 1 : 0);
              return score(b) - score(a) || b.sizeBytes - a.sizeBytes;
            });
            chosenFiles = [{ file: ranked[0], edition: '' }];
          } else if (hasSeriesCue && bySubfolder.size > 1) {
            // Multi-edition series folder (e.g. "1080P" + "4K.DV"): pick the best single edition folder so episodes aren't duplicated
            const bestEntry = [...bySubfolder.entries()].sort((a, b) => {
              const rank = (subName: string, list: RawFileRecord[]) =>
                (/1080p/i.test(subName) ? 5 : 0) +
                (/sdr/i.test(subName) ? 3 : 0) +
                (list.some((f) => f.name.toLowerCase().endsWith('.mp4')) ? 2 : 0) -
                (/dv|杜比视界/i.test(subName) ? 1 : 0) +
                Math.min(list.length, 40) * 0.1;
              return rank(b[0], b[1]) - rank(a[0], a[1]);
            })[0];
            chosenFiles = bestEntry[1].map((file) => ({ file, edition: bestEntry[0] }));
          } else {
            chosenFiles = files.map((file) => ({ file, edition: '' }));
          }

          const kind: CinemaMediaKind = hasSeriesCue ? 'series' : 'movie';
          const id = stableId(kind === 'series' ? 'ser' : 'mov', topPath);
          const rawName = isUsableTitle(topName) ? topName : chosenFiles[0].file.name;
          groups.set(id, {
            id,
            kind,
            rawName,
            folderPath: topPath,
            files: chosenFiles.map(({ file, edition }) => ({
              file,
              edition,
              subtitlePath: this.matchSubtitle(file, subs),
            })),
          });
        }
      };

      for (const root of movieRoots) await scanRoot(root, false);
      for (const root of tvRoots) await scanRoot(root, true);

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
          await new Promise((r) => setTimeout(r, 180));
        }

        const episodes: CinemaEpisodeItem[] = g.files
          .map(({ file, subtitlePath }) => {
            const { season, episode, matched } = parseEpisodeNumbers(file.name);
            const fallbackLabel = file.name.replace(/\.[a-zA-Z0-9]{2,4}$/, '').slice(0, 22);
            return {
              id: stableId('ep', file.fullPath),
              mediaId: g.id,
              season,
              episode,
              title:
                g.kind === 'series'
                  ? matched
                    ? season > 1
                      ? `S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}`
                      : `第 ${episode} 集`
                    : fallbackLabel
                  : title,
              fileName: file.name,
              openlistPath: file.fullPath,
              subtitlePath,
              sizeBytes: file.sizeBytes,
            };
          })
          .sort((a, b) => a.season - b.season || a.episode - b.episode || a.fileName.localeCompare(b.fileName, 'zh-CN'));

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
      const ext = path.posix.extname(subtitlePath).toLowerCase();
      return subtitleToWebVtt(text, ext);
    } catch {
      return null;
    }
  }

  getMusicTracks(): LiveMusicTrack[] {
    const stored = this.db.loadJsonMeta<LiveMusicTrack[]>(MUSIC_META_KEY);
    return Array.isArray(stored) ? stored : [];
  }

  getMusicTrackById(trackId: string): LiveMusicTrack | null {
    return this.getMusicTracks().find((t) => t.id === trackId) ?? null;
  }

  getMusicSyncMeta(): { lastSyncAt: number; lastSyncError: string } {
    return { lastSyncAt: this.lastMusicSyncAt, lastSyncError: this.lastMusicSyncError };
  }

  private async walkAudioFolder(
    rootPath: string,
    baseRoot: string,
    maxDepth: number,
    outTracks: Array<{ name: string; fullPath: string; relPath: string; sizeBytes: number }>,
    depth = 0,
  ): Promise<void> {
    if (depth > maxDepth) return;
    const perPage = 200;
    const entries: OpenListFsEntry[] = [];
    for (let page = 1; page <= 10; page++) {
      let data: { content?: OpenListFsEntry[] | null; total?: number };
      try {
        data = await this.openlistPost<{ content?: OpenListFsEntry[] | null; total?: number }>('/api/fs/list', {
          path: rootPath,
          page,
          per_page: perPage,
          refresh: page === 1 && depth === 0,
        });
      } catch {
        return;
      }
      const list = Array.isArray(data.content) ? data.content : [];
      entries.push(...list);
      if (list.length < perPage || (typeof data.total === 'number' && entries.length >= data.total)) break;
    }

    const base = rootPath === '/' ? '' : rootPath.replace(/\/+$/, '');
    const normalizedRoot = baseRoot === '/' ? '' : baseRoot.replace(/\/+$/, '');

    for (const entry of entries) {
      if (!entry.name || entry.name.startsWith('.') || entry.name.startsWith('@')) continue;
      const fullPath = `${base}/${entry.name}`;
      if (entry.is_dir) {
        if (SKIP_DIR_RE.test(entry.name)) continue;
        await this.walkAudioFolder(fullPath, baseRoot, maxDepth, outTracks, depth + 1);
      } else {
        const ext = path.posix.extname(entry.name).toLowerCase();
        if (!AUDIO_EXTS.has(ext)) continue;
        const relPath = normalizedRoot && fullPath.startsWith(`${normalizedRoot}/`)
          ? fullPath.slice(normalizedRoot.length + 1)
          : entry.name;
        outTracks.push({
          name: entry.name,
          fullPath,
          relPath,
          sizeBytes: Number(entry.size) || 0,
        });
      }
    }
  }

  /** Scan configured OpenList music root(s), detect male/female/duet subfolders, and probe durations. */
  async syncMusicPlaylist(): Promise<LiveMusicTrack[]> {
    if (this.musicSyncing) return this.getMusicTracks();
    const cfg = this.getConfig();
    if (!this.isConfigured(cfg)) {
      throw new Error('请先配置 OpenList 地址和账号/Token');
    }
    const roots = normalizePathList(cfg.musicPaths);
    if (roots.length === 0) {
      this.db.saveJsonMeta(MUSIC_META_KEY, []);
      this.lastMusicSyncAt = Date.now();
      this.lastMusicSyncError = '';
      this.onMusicUpdated?.();
      return [];
    }

    this.musicSyncing = true;
    this.lastMusicSyncError = '';
    try {
      const existingByPath = new Map(this.getMusicTracks().map((t) => [t.openlistPath, t]));
      const rawFiles: Array<{ name: string; fullPath: string; relPath: string; sizeBytes: number }> = [];
      for (const root of roots) {
        await this.walkAudioFolder(root, root, 3, rawFiles);
      }
      // Deduplicate by fullPath
      const uniqueFiles = Array.from(new Map(rawFiles.map((f) => [f.fullPath, f])).values());

      // Probe durations with small concurrency (reuse stored duration when file size unchanged)
      const tracks: LiveMusicTrack[] = new Array(uniqueFiles.length);
      let cursor = 0;
      const worker = async () => {
        while (cursor < uniqueFiles.length) {
          const i = cursor++;
          const f = uniqueFiles[i];
          const prev = existingByPath.get(f.fullPath);
          let durationSec =
            prev && prev.sizeBytes === f.sizeBytes && prev.durationSec > 15 ? prev.durationSec : 0;
          if (!durationSec) {
            durationSec = await this.probeDurationSec(f.fullPath);
          }
          if (!durationSec || durationSec < 15) {
            durationSec = DEFAULT_MUSIC_DURATION_SEC;
          }
          const { title, artist } = parseTrackTitleAndArtist(f.name);
          tracks[i] = {
            id: stableId('trk', f.fullPath),
            title,
            artist,
            vocal: classifyVocalByRelativePath(f.relPath),
            durationSec,
            openlistPath: f.fullPath,
            sizeBytes: f.sizeBytes,
          };
        }
      };
      await Promise.all(Array.from({ length: Math.min(4, Math.max(1, uniqueFiles.length)) }, () => worker()));

      this.db.saveJsonMeta(MUSIC_META_KEY, tracks);
      this.lastMusicSyncAt = Date.now();
      this.onMusicUpdated?.();
      return tracks;
    } catch (err) {
      this.lastMusicSyncError = err instanceof Error ? err.message : String(err);
      throw err;
    } finally {
      this.musicSyncing = false;
    }
  }

  /** Fast bounded ffprobe for total media duration (cached in memory for transcode seek bar). */
  async probeDurationSec(openlistPath: string): Promise<number> {
    const cached = this.durationCache.get(openlistPath);
    if (cached !== undefined) return cached;
    if (!this.ffmpegAvailable) return 0;
    try {
      const source = await this.resolvePlayableFile(openlistPath);
      const headerStr = Object.entries(source.headers)
        .map(([k, v]) => `${k}: ${v}`)
        .join('\r\n');
      const args = [
        '-v',
        'error',
        '-probesize',
        '1000000',
        '-analyzeduration',
        '1000000',
        ...(headerStr ? ['-headers', `${headerStr}\r\n`] : []),
        '-show_entries',
        'format=duration',
        '-of',
        'default=noprint_wrappers=1:nokey=1',
        source.rawUrl,
      ];
      const out = await new Promise<string>((resolve) => {
        execFile('ffprobe', args, { timeout: 8000 }, (_err, stdout) => resolve(stdout || ''));
      });
      const sec = Math.floor(Number(out.trim()));
      if (Number.isFinite(sec) && sec > 0) {
        this.durationCache.set(openlistPath, sec);
        return sec;
      }
    } catch {
      // Non-fatal
    }
    return 0;
  }
}
