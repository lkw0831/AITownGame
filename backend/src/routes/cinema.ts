/** HTTP routes — Cinema: now-showing marquee, OpenList catalog/config and streaming. */
import type { Express } from 'express';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { Readable } from 'node:stream';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import { OpenListCinemaService } from '../openlistCinema.js';
import { extractBearerToken } from './context.js';
import type { RouteContext } from './context.js';

export function registerCinemaRoutes(app: Express, ctx: RouteContext): void {
  const { options, db, writeGuard } = ctx;

  const openlistCinema =
    options.openlistCinema ?? new OpenListCinemaService({ db, dataDir: options.dataDir });
  // Track at most 1 live ffmpeg transcode per account so seeking/switching kills old jobs instantly
  const activeTranscodes = new Map<string, ChildProcess>();

  // Public real-time Chengdu now-showing movies & SSRF-safe poster proxy for cinema entrance marquee
  app.get('/api/cinema/now-showing', async (_req, res) => {
    const ownMovies = openlistCinema.getMarqueeMovies(3);
    if (ownMovies.length > 0) {
      res.json({ movies: ownMovies, updatedAt: Date.now() });
      return;
    }
    if (!options.cinemaBoard) {
      res.json({ movies: [], updatedAt: 0 });
      return;
    }
    res.json(await options.cinemaBoard.ensureFresh());
  });

  app.get('/api/cinema/poster/:movieId', async (req, res) => {
    const movieId = String(req.params.movieId ?? '').replace(/[^a-zA-Z0-9_-]/g, '');
    if (!movieId) {
      res.status(404).end();
      return;
    }
    const localImg = openlistCinema.getLocalPosterBuffer(movieId);
    if (localImg) {
      res.setHeader('content-type', localImg.contentType);
      res.setHeader('cache-control', 'public, max-age=86400');
      res.send(localImg.buf);
      return;
    }
    if (!options.cinemaBoard) {
      res.status(404).end();
      return;
    }
    const img = await options.cinemaBoard.getPosterImage(movieId);
    if (!img) {
      res.status(404).end();
      return;
    }
    res.setHeader('content-type', img.contentType);
    res.setHeader('cache-control', 'public, max-age=1800');
    res.send(img.buf);
  });

  // OpenList Cinema catalog, config, directory browser, subtitle, and Quark-safe Range 206 streaming
  app.get('/api/cinema/catalog', (req, res) => {
    const token = extractBearerToken(req);
    if (!token || !db.verifyToken(token)) {
      res.status(401).json({ ok: false, error: '未登录' });
      return;
    }
    res.json(openlistCinema.getCatalog());
  });

  // Admin-only OpenList configuration, folder browsing, and catalog sync (protected by writeGuard / EDITOR_TOKEN)
  app.get('/api/cinema/config', writeGuard, (_req, res) => {
    res.json(openlistCinema.getPublicConfig());
  });

  app.put('/api/cinema/config', writeGuard, (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const updated = openlistCinema.updateConfig({
      baseUrl: typeof body.baseUrl === 'string' ? body.baseUrl : undefined,
      username: typeof body.username === 'string' ? body.username : undefined,
      password: typeof body.password === 'string' ? body.password : undefined,
      token: typeof body.token === 'string' ? body.token : undefined,
      moviePaths: typeof body.moviePaths === 'string' ? body.moviePaths : undefined,
      tvPaths: typeof body.tvPaths === 'string' ? body.tvPaths : undefined,
      musicPaths: typeof body.musicPaths === 'string' ? body.musicPaths : undefined,
      clearToken: Boolean(body.clearToken),
      clearPassword: Boolean(body.clearPassword),
    });
    res.json({ ok: true, config: updated });
  });

  app.post('/api/cinema/browse', writeGuard, async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const dirPath = typeof body.path === 'string' ? body.path : '/';
    try {
      const entries = await openlistCinema.browseDirectory(dirPath, {
        baseUrl: typeof body.baseUrl === 'string' && body.baseUrl.trim() ? body.baseUrl : undefined,
        username: typeof body.username === 'string' && body.username.trim() ? body.username : undefined,
        password: typeof body.password === 'string' && body.password ? body.password : undefined,
        token: typeof body.token === 'string' && body.token.trim() ? body.token : undefined,
      });
      res.json({ ok: true, path: dirPath || '/', entries });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/cinema/sync', writeGuard, async (_req, res) => {
    try {
      const catalog = await openlistCinema.syncCatalog();
      // Also refresh live stage music playlist in the background if configured
      let musicTrackCount = openlistCinema.getMusicTracks().length;
      try {
        const tracks = await openlistCinema.syncMusicPlaylist();
        musicTrackCount = tracks.length;
      } catch {
        // Non-fatal: cinema sync still succeeds even if /music folder does not exist yet
      }
      res.json({ ok: true, catalog, musicTrackCount });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Live Stage Radio (拾光音乐小院): current track state, admin playlist resync, and Range/transcode audio stream
  app.get('/api/music/state', (_req, res) => {
    if (!options.liveStageRadio) {
      res.json({
        configured: openlistCinema.isConfigured(),
        trackCount: 0,
        currentTrack: null,
        startedAtMs: 0,
        serverNowMs: Date.now(),
        trackSeq: 0,
        lastSyncAt: 0,
        lastSyncError: '',
      });
      return;
    }
    res.json(options.liveStageRadio.getState());
  });

  app.post('/api/music/sync', writeGuard, async (_req, res) => {
    try {
      const tracks = await openlistCinema.syncMusicPlaylist();
      res.json({
        ok: true,
        trackCount: tracks.length,
        state: options.liveStageRadio?.getState() ?? null,
      });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  const activeMusicTranscodes = new Map<string, ChildProcess>();

  app.get('/api/music/stream/:trackId', async (req, res) => {
    const token = extractBearerToken(req) || (typeof req.query.token === 'string' ? req.query.token : '');
    const accountId = token ? db.verifyToken(token) : null;
    if (!accountId) {
      res.status(401).json({ ok: false, error: '未登录' });
      return;
    }
    const track = openlistCinema.getMusicTrackById(String(req.params.trackId ?? ''));
    if (!track) {
      res.status(404).json({ ok: false, error: '歌曲不存在' });
      return;
    }

    let source: { rawUrl: string; headers: Record<string, string>; size: number; name: string };
    try {
      source = await openlistCinema.resolvePlayableFile(track.openlistPath);
    } catch (err) {
      res.status(502).json({ ok: false, error: err instanceof Error ? err.message : '获取音频链接失败' });
      return;
    }

    const ext = path.posix.extname(track.openlistPath).toLowerCase();
    const needsTranscode = ext === '.wma' || ext === '.ape' || req.query.compat === '1';

    if (needsTranscode && openlistCinema.isFfmpegAvailable()) {
      const prevProc = activeMusicTranscodes.get(accountId);
      if (prevProc && !prevProc.killed) prevProc.kill('SIGKILL');
      const startSec = Math.max(0, Math.floor(Number(req.query.t) || 0));
      const headerStr = Object.entries(source.headers)
        .map(([k, v]) => `${k}: ${v}`)
        .join('\r\n');
      const args = [
        '-hide_banner',
        '-loglevel',
        'error',
        '-reconnect',
        '1',
        '-reconnect_streamed',
        '1',
        '-reconnect_delay_max',
        '3',
        ...(headerStr ? ['-headers', `${headerStr}\r\n`] : []),
        ...(startSec > 0 ? ['-ss', String(startSec)] : []),
        '-i',
        source.rawUrl,
        '-vn',
        '-c:a',
        'libmp3lame',
        '-b:a',
        '192k',
        '-ac',
        '2',
        '-f',
        'mp3',
        'pipe:1',
      ];
      res.setHeader('content-type', 'audio/mpeg');
      res.setHeader('cache-control', 'no-store');
      res.setHeader('x-accel-buffering', 'no');
      const ff = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'ignore'] });
      activeMusicTranscodes.set(accountId, ff);
      ff.stdout.pipe(res);
      const cleanup = () => {
        if (activeMusicTranscodes.get(accountId) === ff) activeMusicTranscodes.delete(accountId);
        if (!ff.killed) ff.kill('SIGKILL');
      };
      ff.on('exit', () => {
        if (activeMusicTranscodes.get(accountId) === ff) activeMusicTranscodes.delete(accountId);
      });
      req.on('close', cleanup);
      res.on('close', cleanup);
      return;
    }

    const ac = new AbortController();
    req.on('close', () => ac.abort());
    const upstreamHeaders: Record<string, string> = { ...source.headers };
    if (typeof req.headers.range === 'string') {
      upstreamHeaders.Range = req.headers.range;
    }
    try {
      const upstream = await fetch(source.rawUrl, {
        headers: upstreamHeaders,
        redirect: 'follow',
        signal: ac.signal,
      });
      if (!upstream.ok && upstream.status !== 206) {
        res.status(upstream.status).end();
        return;
      }
      const audioMimeByExt: Record<string, string> = {
        '.mp3': 'audio/mpeg',
        '.m4a': 'audio/mp4',
        '.aac': 'audio/aac',
        '.ogg': 'audio/ogg',
        '.opus': 'audio/opus',
        '.wav': 'audio/wav',
        '.flac': 'audio/flac',
      };
      const upstreamCt = (upstream.headers.get('content-type') || '').toLowerCase();
      const ct = upstreamCt.startsWith('audio/') ? upstreamCt : audioMimeByExt[ext] ?? 'audio/mpeg';

      res.status(upstream.status);
      res.setHeader('content-type', ct);
      res.setHeader('x-accel-buffering', 'no');
      res.setHeader('accept-ranges', upstream.headers.get('accept-ranges') || 'bytes');
      const cl = upstream.headers.get('content-length');
      if (cl) res.setHeader('content-length', cl);
      const cr = upstream.headers.get('content-range');
      if (cr) res.setHeader('content-range', cr);

      if (!upstream.body) {
        res.end();
        return;
      }
      const nodeStream = Readable.fromWeb(upstream.body as unknown as NodeReadableStream);
      nodeStream.on('error', () => {
        if (!res.writableEnded) res.end();
      });
      nodeStream.pipe(res);
    } catch {
      if (!res.headersSent) res.status(502).end();
    }
  });

  app.get('/api/cinema/subtitle/:episodeId', async (req, res) => {
    const token = extractBearerToken(req) || (typeof req.query.token === 'string' ? req.query.token : '');
    if (!token || !db.verifyToken(token)) {
      res.status(401).end();
      return;
    }
    const ep = db.getCinemaEpisode(String(req.params.episodeId ?? ''));
    if (!ep?.subtitlePath) {
      res.status(404).end();
      return;
    }
    const vtt = await openlistCinema.fetchSubtitleVtt(ep.subtitlePath);
    if (!vtt) {
      res.status(404).end();
      return;
    }
    res.setHeader('content-type', 'text/vtt; charset=utf-8');
    res.setHeader('cache-control', 'private, max-age=3600');
    res.send(vtt);
  });

  app.get('/api/cinema/meta/:episodeId', async (req, res) => {
    const token = extractBearerToken(req) || (typeof req.query.token === 'string' ? req.query.token : '');
    if (!token || !db.verifyToken(token)) {
      res.status(401).json({ ok: false, error: '未登录' });
      return;
    }
    const ep = db.getCinemaEpisode(String(req.params.episodeId ?? ''));
    if (!ep) {
      res.status(404).json({ ok: false, error: '影片文件不存在' });
      return;
    }
    const durationSec = await openlistCinema.probeDurationSec(ep.openlistPath);
    res.json({ ok: true, durationSec });
  });

  app.get('/api/cinema/stream/:episodeId', async (req, res) => {
    const token = extractBearerToken(req) || (typeof req.query.token === 'string' ? req.query.token : '');
    const accountId = token ? db.verifyToken(token) : null;
    if (!accountId) {
      res.status(401).json({ ok: false, error: '未登录' });
      return;
    }
    const ep = db.getCinemaEpisode(String(req.params.episodeId ?? ''));
    if (!ep) {
      res.status(404).json({ ok: false, error: '影片文件不存在' });
      return;
    }

    let source: { rawUrl: string; headers: Record<string, string>; size: number; name: string };
    try {
      source = await openlistCinema.resolvePlayableFile(ep.openlistPath);
    } catch (err) {
      res.status(502).json({ ok: false, error: err instanceof Error ? err.message : '获取播放链接失败' });
      return;
    }

    // Real-time universal web transcode (H.264 yuv420p 720p + Stereo AAC) with fast ?t=<sec> seeking
    if (req.query.compat === '1' && openlistCinema.isFfmpegAvailable()) {
      const prevProc = activeTranscodes.get(accountId);
      if (prevProc && !prevProc.killed) {
        prevProc.kill('SIGKILL');
      }
      const startSec = Math.max(0, Math.floor(Number(req.query.t) || 0));
      const headerStr = Object.entries(source.headers)
        .map(([k, v]) => `${k}: ${v}`)
        .join('\r\n');
      const args = [
        '-hide_banner',
        '-loglevel',
        'error',
        '-reconnect',
        '1',
        '-reconnect_streamed',
        '1',
        '-reconnect_delay_max',
        '3',
        ...(headerStr ? ['-headers', `${headerStr}\r\n`] : []),
        ...(startSec > 0 ? ['-ss', String(startSec)] : []),
        '-i',
        source.rawUrl,
        '-map',
        '0:v:0',
        '-map',
        '0:a:0?',
        '-vf',
        "scale='min(1280,iw)':-2",
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '23',
        '-pix_fmt',
        'yuv420p',
        '-g',
        '48',
        '-c:a',
        'aac',
        '-b:a',
        '160k',
        '-ac',
        '2',
        '-movflags',
        'frag_keyframe+empty_moov+default_base_moof',
        '-f',
        'mp4',
        'pipe:1',
      ];
      res.setHeader('content-type', 'video/mp4');
      res.setHeader('cache-control', 'no-store');
      res.setHeader('x-accel-buffering', 'no');
      const ff = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'ignore'] });
      activeTranscodes.set(accountId, ff);
      ff.stdout.pipe(res);
      const cleanup = () => {
        if (activeTranscodes.get(accountId) === ff) activeTranscodes.delete(accountId);
        if (!ff.killed) ff.kill('SIGKILL');
      };
      ff.on('exit', () => {
        if (activeTranscodes.get(accountId) === ff) activeTranscodes.delete(accountId);
      });
      req.on('close', cleanup);
      res.on('close', cleanup);
      return;
    }

    // Direct streaming Range 206 proxy (injects Quark Referer/UA/Cookie cleanly, zero buffering)
    const ac = new AbortController();
    req.on('close', () => ac.abort());
    const upstreamHeaders: Record<string, string> = { ...source.headers };
    if (typeof req.headers.range === 'string') {
      upstreamHeaders.Range = req.headers.range;
    }
    try {
      const upstream = await fetch(source.rawUrl, {
        headers: upstreamHeaders,
        redirect: 'follow',
        signal: ac.signal,
      });
      if (!upstream.ok && upstream.status !== 206) {
        res.status(upstream.status).end();
        return;
      }
      const ext = path.posix.extname(ep.fileName).toLowerCase();
      const guessedMime =
        ext === '.mkv'
          ? 'video/x-matroska'
          : ext === '.webm'
            ? 'video/webm'
            : ext === '.mov'
              ? 'video/quicktime'
              : 'video/mp4';
      const upstreamCt = (upstream.headers.get('content-type') || '').toLowerCase();
      const ct = upstreamCt.startsWith('video/') ? upstreamCt : guessedMime;

      res.status(upstream.status);
      res.setHeader('content-type', ct);
      res.setHeader('x-accel-buffering', 'no');
      res.setHeader('accept-ranges', upstream.headers.get('accept-ranges') || 'bytes');
      const cl = upstream.headers.get('content-length');
      if (cl) res.setHeader('content-length', cl);
      const cr = upstream.headers.get('content-range');
      if (cr) res.setHeader('content-range', cr);

      if (!upstream.body) {
        res.end();
        return;
      }
      const nodeStream = Readable.fromWeb(upstream.body as unknown as NodeReadableStream);
      nodeStream.on('error', () => {
        if (!res.writableEnded) res.end();
      });
      nodeStream.pipe(res);
    } catch {
      if (!res.headersSent) res.status(502).end();
    }
  });
}
