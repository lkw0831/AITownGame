import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Copy,
  Film,
  FolderOpen,
  Loader2,
  Play,
  RefreshCw,
  Search,
  Settings,
  Star,
  Tv,
  X,
} from 'lucide-react';
import type {
  CinemaBrowseEntry,
  CinemaEpisodeItem,
  CinemaMediaItem,
  CinemaPublicConfig,
} from '@aitown/shared';
import {
  browseCinemaDirectory,
  fetchCinemaCatalog,
  fetchCinemaConfig,
  fetchCinemaEpisodeMeta,
  getCinemaStreamUrl,
  getCinemaSubtitleUrl,
  saveCinemaConfig,
  syncCinemaCatalog,
  syncLiveMusicPlaylist,
} from '../../api.js';

interface CinemaArcadeModalProps {
  token: string;
  onActivityUpdate: (label: string) => void;
  onToast: (msg: string) => void;
  onClose: () => void;
}

function formatSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '';
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(2)} GB`;
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}

function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const mm = String(m).padStart(2, '0');
  const rr = String(r).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${rr}` : `${mm}:${rr}`;
}

function shouldAutoTranscode(fileName: string): boolean {
  return /\.(?:mkv|avi|ts|flv)$|(?:h\.?265|hevc|x265|2160p|4k|hdr|dovi|\.dv\.|ddp|eac3|truehd|dts|atmos|10bit)/i.test(
    fileName,
  );
}

export function CinemaArcadeModal({
  token,
  onActivityUpdate,
  onToast,
  onClose,
}: CinemaArcadeModalProps) {
  const [items, setItems] = useState<CinemaMediaItem[]>([]);
  const [configured, setConfigured] = useState(false);
  const [ffmpegAvailable, setFfmpegAvailable] = useState(false);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [lastSyncError, setLastSyncError] = useState('');
  const [isAdmin, setIsAdmin] = useState(false);

  const [filterKind, setFilterKind] = useState<'all' | 'movie' | 'series'>('all');
  const [search, setSearch] = useState('');
  const [selectedSeries, setSelectedSeries] = useState<CinemaMediaItem | null>(null);

  // Playback + lights-down transition state
  const [playing, setPlaying] = useState<{ media: CinemaMediaItem; episode: CinemaEpisodeItem } | null>(null);
  const [lightsDimming, setLightsDimming] = useState(false);
  const [compatMode, setCompatMode] = useState(false);
  const [seekOffsetSec, setSeekOffsetSec] = useState(0);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [dragSec, setDragSec] = useState<number | null>(null);
  const [durationSec, setDurationSec] = useState(0);
  const [buffering, setBuffering] = useState(false);
  const [videoError, setVideoError] = useState('');
  const dimTimerRef = useRef<number | null>(null);

  // Settings & OpenList folder browser drawer
  const [showSettings, setShowSettings] = useState(false);
  const [cfgState, setCfgState] = useState<CinemaPublicConfig | null>(null);
  const [baseUrl, setBaseUrl] = useState('http://127.0.0.1:5244');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [apiToken, setApiToken] = useState('');
  const [moviePaths, setMoviePaths] = useState('');
  const [tvPaths, setTvPaths] = useState('');
  const [musicPaths, setMusicPaths] = useState('/music');
  const [savingCfg, setSavingCfg] = useState(false);

  const [browsePath, setBrowsePath] = useState('/');
  const [browseEntries, setBrowseEntries] = useState<CinemaBrowseEntry[] | null>(null);
  const [browsing, setBrowsing] = useState(false);
  const [browseError, setBrowseError] = useState('');

  const loadCatalog = useCallback(async () => {
    try {
      const data = await fetchCinemaCatalog(token);
      setItems(data.items);
      setConfigured(data.configured);
      setFfmpegAvailable(data.ffmpegAvailable);
      setSyncing(data.syncing);
      setLastSyncError(data.lastSyncError);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '读取影城片库失败');
    } finally {
      setLoading(false);
    }
  }, [onToast, token]);

  useEffect(() => {
    void loadCatalog();
    // Silently check if current browser holds admin privilege (localhost or EDITOR_TOKEN); normal players never see settings
    void fetchCinemaConfig()
      .then((cfg) => {
        setIsAdmin(true);
        setCfgState(cfg);
      })
      .catch(() => {
        setIsAdmin(false);
      });
  }, [loadCatalog]);

  useEffect(() => {
    return () => {
      if (dimTimerRef.current !== null) clearTimeout(dimTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      if (showSettings) {
        setShowSettings(false);
      } else if (playing) {
        setPlaying(null);
        setVideoError('');
      } else if (selectedSeries) {
        setSelectedSeries(null);
      } else {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, playing, selectedSeries, showSettings]);

  const openSettings = async () => {
    setShowSettings(true);
    setBrowseError('');
    try {
      const cfg = await fetchCinemaConfig();
      setCfgState(cfg);
      setBaseUrl(cfg.baseUrl || 'http://127.0.0.1:5244');
      setUsername(cfg.username || '');
      setPassword('');
      setApiToken('');
      setMoviePaths(cfg.moviePaths || '');
      setTvPaths(cfg.tvPaths || '');
      setMusicPaths(cfg.musicPaths || '/music');
    } catch {
      // ignore
    }
  };

  const handleBrowse = async (targetPath: string) => {
    setBrowsing(true);
    setBrowseError('');
    try {
      const res = await browseCinemaDirectory({
        path: targetPath,
        baseUrl,
        username,
        password: password || undefined,
        token: apiToken || undefined,
      });
      setBrowsePath(res.path);
      setBrowseEntries(res.entries);
    } catch (err) {
      setBrowseError(err instanceof Error ? err.message : '连接 OpenList 失败');
    } finally {
      setBrowsing(false);
    }
  };

  const appendPath = (current: string, nextPath: string): string => {
    const list = current
      .split(/\n|,/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (!list.includes(nextPath)) list.push(nextPath);
    return list.join('\n');
  };

  const handleSaveAndSync = async () => {
    setSavingCfg(true);
    setSyncing(true);
    try {
      const saved = await saveCinemaConfig({
        baseUrl,
        username,
        password: password || undefined,
        token: apiToken || undefined,
        moviePaths,
        tvPaths,
        musicPaths,
      });
      setCfgState(saved);
      setConfigured(saved.enabled);
      const [catalog, musicState] = await Promise.all([
        syncCinemaCatalog(),
        syncLiveMusicPlaylist().catch(() => null),
      ]);
      setItems(catalog.items);
      setLastSyncError(catalog.lastSyncError);
      setShowSettings(false);
      const musicNote = musicState ? `；拾光音乐小院同步 ${musicState.trackCount} 首歌曲` : '';
      onToast(`🎬 片库扫描完成，共 ${catalog.items.length} 部影视${musicNote}`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '保存或扫描失败');
    } finally {
      setSavingCfg(false);
      setSyncing(false);
    }
  };

  const handleRefreshCatalog = async () => {
    if (!configured) {
      void openSettings();
      return;
    }
    setSyncing(true);
    try {
      const catalog = await syncCinemaCatalog();
      setItems(catalog.items);
      setLastSyncError(catalog.lastSyncError);
      onToast(`🎬 已刷新片库，共 ${catalog.items.length} 部影视`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '刷新片库失败');
    } finally {
      setSyncing(false);
    }
  };

  const startPlayback = (media: CinemaMediaItem, episode: CinemaEpisodeItem) => {
    if (dimTimerRef.current !== null) clearTimeout(dimTimerRef.current);
    const autoTranscode = ffmpegAvailable && shouldAutoTranscode(episode.fileName);
    setSelectedSeries(null);
    setVideoError('');
    setCompatMode(autoTranscode);
    setSeekOffsetSec(0);
    setElapsedSec(0);
    setDragSec(null);
    setDurationSec(0);
    setBuffering(true);
    setPlaying({ media, episode });
    setLightsDimming(true);
    onActivityUpdate(`正在 IMAX 影城观看《${media.title}》`);
    if (ffmpegAvailable) {
      void fetchCinemaEpisodeMeta(episode.id, token).then((meta) => {
        setDurationSec(meta.durationSec);
      });
    }
    dimTimerRef.current = window.setTimeout(() => {
      setLightsDimming(false);
    }, 750);
  };

  const filteredItems = useMemo(() => {
    const kw = search.trim().toLowerCase();
    return items.filter((item) => {
      if (filterKind !== 'all' && item.kind !== filterKind) return false;
      if (!kw) return true;
      return (
        item.title.toLowerCase().includes(kw) ||
        item.genres.toLowerCase().includes(kw) ||
        item.year.includes(kw)
      );
    });
  }, [filterKind, items, search]);

  const currentEpIndex = playing
    ? playing.media.episodes.findIndex((e) => e.id === playing.episode.id)
    : -1;
  const prevEp = playing && currentEpIndex > 0 ? playing.media.episodes[currentEpIndex - 1] : null;
  const nextEp =
    playing && currentEpIndex >= 0 && currentEpIndex < playing.media.episodes.length - 1
      ? playing.media.episodes[currentEpIndex + 1]
      : null;

  const streamUrl = playing
    ? getCinemaStreamUrl(playing.episode.id, token, compatMode, seekOffsetSec)
    : '';
  const directUrl = playing ? getCinemaStreamUrl(playing.episode.id, token, false, 0) : '';
  const subtitleUrl =
    playing && playing.episode.subtitlePath ? getCinemaSubtitleUrl(playing.episode.id, token) : '';

  const copyStreamUrl = async () => {
    if (!directUrl) return;
    const abs = `${window.location.origin}${directUrl}`;
    try {
      await navigator.clipboard.writeText(abs);
      onToast('已复制原画直链，可粘贴到 PotPlayer / IINA / VLC 播放');
    } catch {
      onToast('复制失败，请手动允许剪贴板权限');
    }
  };

  // === Theater Playback View (Lights-Down + Pure Screen) ===
  if (playing) {
    const currentPosSec =
      dragSec !== null ? dragSec : Math.min(durationSec || Infinity, seekOffsetSec + elapsedSec);
    const commitSeek = (targetSec: number) => {
      const clean = Math.max(0, Math.floor(targetSec));
      setDragSec(null);
      setSeekOffsetSec(clean);
      setElapsedSec(0);
      setBuffering(true);
      setVideoError('');
    };
    return (
      <div className="fixed inset-0 z-50 bg-[#020306] flex flex-col select-none">
        {/* Minimal Theater Top Bar */}
        <div className="h-12 px-2.5 sm:px-4 bg-gradient-to-b from-black/95 to-transparent flex items-center justify-between gap-2 text-xs shrink-0 z-10 overflow-hidden">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => {
                setPlaying(null);
                setVideoError('');
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900/90 hover:bg-slate-800 border border-slate-700/80 text-slate-200 whitespace-nowrap shrink-0 transition"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>返回选片</span>
            </button>
            <span className="font-bold text-amber-100 truncate">
              《{playing.media.title}》
              {playing.media.kind === 'series' ? ` · ${playing.episode.title}` : ''}
            </span>
            {playing.episode.sizeBytes > 0 && (
              <span className="hidden lg:inline text-[11px] text-slate-400 whitespace-nowrap shrink-0">
                {formatSize(playing.episode.sizeBytes)}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {prevEp && (
              <button
                type="button"
                onClick={() => startPlayback(playing.media, prevEp)}
                className="inline-flex items-center gap-0.5 px-2 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 whitespace-nowrap transition"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span className="hidden md:inline">上一集</span>
              </button>
            )}
            {nextEp && (
              <button
                type="button"
                onClick={() => startPlayback(playing.media, nextEp)}
                className="inline-flex items-center gap-0.5 px-2 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/50 text-amber-200 whitespace-nowrap transition"
              >
                <span className="hidden md:inline">下一集</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            )}
            {ffmpegAvailable && (
              <button
                type="button"
                onClick={() => {
                  const next = !compatMode;
                  setCompatMode(next);
                  setSeekOffsetSec(0);
                  setElapsedSec(0);
                  setBuffering(true);
                  setVideoError('');
                }}
                className={`px-2 py-1.5 rounded-lg border whitespace-nowrap transition ${
                  compatMode
                    ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                    : 'bg-slate-900 border-slate-700 text-slate-300 hover:bg-slate-800'
                }`}
                title="兼容转码（720p H.264 + AAC）适用于 4K MKV / HEVC / 杜比音轨"
              >
                {compatMode ? '流畅转码' : '原画直出'}
              </button>
            )}
            <button
              type="button"
              onClick={() => void copyStreamUrl()}
              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 whitespace-nowrap transition"
              title="复制原画直链到 PotPlayer / IINA / VLC 播放"
            >
              <Copy className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">复制直链</span>
            </button>
            <button
              type="button"
              aria-label="离开影城"
              onClick={onClose}
              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-slate-900 hover:bg-rose-900/70 border border-slate-700 hover:border-rose-500/60 text-slate-200 whitespace-nowrap transition"
            >
              <X className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">离开</span>
            </button>
          </div>
        </div>

        {/* Main Widescreen IMAX Screen */}
        <div className="relative flex-1 flex flex-col items-center justify-center p-2 sm:px-6 sm:pb-4 overflow-hidden gap-2">
          <div className="relative w-full flex-1 min-h-0 max-w-[1440px] flex items-center justify-center">
            <video
              key={streamUrl}
              src={streamUrl}
              controls
              autoPlay
              playsInline
              crossOrigin="anonymous"
              onCanPlay={() => setBuffering(false)}
              onWaiting={() => setBuffering(true)}
              onPlaying={() => {
                setBuffering(false);
                setVideoError('');
              }}
              onTimeUpdate={(e) => {
                setElapsedSec(e.currentTarget.currentTime || 0);
              }}
              onEnded={() => {
                if (nextEp) startPlayback(playing.media, nextEp);
              }}
              onError={() => {
                if (ffmpegAvailable && !compatMode) {
                  setCompatMode(true);
                  setSeekOffsetSec(0);
                  setElapsedSec(0);
                  setBuffering(true);
                  onToast('已自动切换为「流畅转码 (H.264 + AAC)」播放');
                  return;
                }
                setBuffering(false);
                setVideoError(
                  '流加载失败或该片源编码异常。可重试切换右上角「流畅转码 / 原画直出」，或点「复制直链」用 PotPlayer / IINA / VLC 播放。',
                );
              }}
              className="w-full h-full rounded-xl bg-black shadow-[0_0_90px_rgba(239,68,68,0.12)]"
            >
              {subtitleUrl && !compatMode && (
                <track kind="subtitles" label="外挂字幕" srcLang="zh" src={subtitleUrl} default />
              )}
            </video>

            {buffering && !lightsDimming && !videoError && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="px-4 py-2.5 rounded-xl bg-black/80 border border-slate-700/80 text-xs text-amber-100 flex items-center gap-2 shadow-xl">
                  <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
                  <span>{compatMode ? '正在实时转码缓冲（约 2~3 秒）...' : '正在加载视频流...'}</span>
                </div>
              </div>
            )}

            {videoError && (
              <div className="absolute bottom-8 left-1/2 -translate-x-1/2 max-w-lg px-4 py-3 rounded-xl bg-slate-950/95 border border-amber-500/50 text-xs text-amber-100 shadow-2xl flex items-center gap-3">
                <span className="leading-relaxed">{videoError}</span>
                <button
                  type="button"
                  onClick={() => void copyStreamUrl()}
                  className="px-3 py-1.5 rounded-lg bg-amber-500 text-slate-950 font-bold whitespace-nowrap shrink-0"
                >
                  复制直链
                </button>
              </div>
            )}
          </div>

          {/* Server-side Seek Scrubber for Real-Time Transcoded Streams */}
          {compatMode && durationSec > 0 && (
            <div className="w-full max-w-[1440px] px-3 py-2 rounded-xl bg-slate-950/90 border border-slate-800 flex items-center gap-3 text-[11px] text-slate-300 shrink-0">
              <span className="font-mono text-amber-200 whitespace-nowrap">{formatClock(currentPosSec)}</span>
              <input
                type="range"
                min={0}
                max={durationSec}
                value={Math.min(durationSec, Math.floor(currentPosSec))}
                onChange={(e) => setDragSec(Math.max(0, Math.floor(Number(e.target.value) || 0)))}
                onPointerUp={(e) => commitSeek(Number(e.currentTarget.value) || 0)}
                onKeyUp={(e) => commitSeek(Number(e.currentTarget.value) || 0)}
                aria-label="拖动转码播放进度"
                className="flex-1 accent-rose-500 cursor-pointer h-1.5"
              />
              <span className="font-mono text-slate-400 whitespace-nowrap">{formatClock(durationSec)}</span>
              <span className="hidden sm:inline text-[10px] text-slate-500 whitespace-nowrap">
                720p H.264 兼容流 · 拖动可任意跳转
              </span>
            </div>
          )}

          {/* Lights-Down Entrance Curtain */}
          <div
            className={`pointer-events-none absolute inset-0 bg-black flex flex-col items-center justify-center gap-2 transition-opacity duration-700 ${
              lightsDimming ? 'opacity-100' : 'opacity-0'
            }`}
          >
            <div className="text-[11px] tracking-[0.35em] text-amber-400/80 uppercase">PACIFIC IMAX · 影厅熄灯</div>
            <div className="text-xl sm:text-2xl font-black text-white">
              即将放映《{playing.media.title}》
            </div>
            {playing.media.kind === 'series' && (
              <div className="text-xs text-slate-400">{playing.episode.title}</div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // === Poster Wall Lobby ===
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#06060b] p-2.5 sm:p-5">
      <div className="relative w-full max-w-[1120px] h-[min(88vh,740px)] rounded-2xl overflow-hidden bg-slate-950 border border-rose-500/35 shadow-[0_24px_80px_rgba(0,0,0,0.88)] flex flex-col">
        {/* Header */}
        <div className="min-h-12 px-3 sm:px-4 py-2 bg-gradient-to-r from-slate-950 via-rose-950/35 to-slate-950 border-b border-white/10 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-base shrink-0">🎬</span>
            <span className="font-bold text-amber-100 tracking-wide truncate">太平洋 IMAX 影城</span>
            <span className="hidden sm:inline-block px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/40 text-emerald-300 text-[10px] font-semibold whitespace-nowrap">
              免费观影 · ¥0
            </span>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
            <div className="flex items-center rounded-lg bg-slate-900 border border-slate-700/80 p-0.5">
              {(
                [
                  ['all', '全部'],
                  ['movie', '电影'],
                  ['series', '连续剧'],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setFilterKind(k)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap transition ${
                    filterKind === k ? 'bg-rose-600 text-white' : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="relative hidden sm:block">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="搜片名 / 类型..."
                className="w-36 lg:w-48 pl-8 pr-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-rose-400"
              />
            </div>

            {isAdmin && (
              <>
                <button
                  type="button"
                  onClick={() => void handleRefreshCatalog()}
                  disabled={syncing}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 whitespace-nowrap disabled:opacity-50 transition"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin text-amber-300' : ''}`} />
                  <span className="hidden md:inline">{syncing ? '扫描中' : '刷新片库'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => void openSettings()}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 whitespace-nowrap transition"
                >
                  <Settings className="w-3.5 h-3.5 text-amber-300" />
                  <span className="hidden sm:inline">片库设置</span>
                </button>
              </>
            )}

            <button
              type="button"
              aria-label="离开影城"
              onClick={onClose}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-rose-900/70 border border-slate-700 hover:border-rose-500/60 text-slate-200 whitespace-nowrap transition"
            >
              <X className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">离开影城</span>
            </button>
          </div>
        </div>

        {/* Poster Wall Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5">
          {loading ? (
            <div className="h-full flex flex-col items-center justify-center text-slate-400 gap-2 text-xs">
              <Loader2 className="w-6 h-6 animate-spin text-rose-400" />
              正在加载影城片单...
            </div>
          ) : !configured ? (
            <div className="h-full flex flex-col items-center justify-center text-center max-w-md mx-auto space-y-3">
              <div className="text-5xl">🎞️</div>
              {isAdmin ? (
                <>
                  <h3 className="text-lg font-black text-amber-100">接入服务器 OpenList 全服片库</h3>
                  <p className="text-xs text-slate-400 leading-relaxed">
                    仅管理员配置一次（全服玩家共享，无需各自设置）。填入 OpenList（默认 <code className="text-amber-300">http://127.0.0.1:5244</code>）令牌并选好目录即可自动免 Key 刮削海报。
                  </p>
                  <button
                    type="button"
                    onClick={() => void openSettings()}
                    className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs shadow-lg transition"
                  >
                    <Settings className="w-4 h-4" />
                    配置全服片库
                  </button>
                </>
              ) : (
                <>
                  <h3 className="text-lg font-black text-amber-100">影城正在排片筹备中</h3>
                  <p className="text-xs text-slate-400 leading-relaxed">
                    管理员正在整理片库，片单就绪后打开影城即可直接免费观看。
                  </p>
                </>
              )}
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center space-y-3 text-slate-400 text-xs">
              <div className="text-4xl">🍿</div>
              <div>{items.length === 0 ? '当前目录下还没有扫到影片' : '没有匹配的影片'}</div>
              {isAdmin && lastSyncError && <div className="text-rose-400 max-w-md">{lastSyncError}</div>}
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => void openSettings()}
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 transition"
                >
                  检查片库目录设置
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3.5 sm:gap-4">
              {filteredItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    if (item.kind === 'series' && item.episodes.length > 1) {
                      setSelectedSeries(item);
                    } else if (item.episodes[0]) {
                      startPlayback(item, item.episodes[0]);
                    }
                  }}
                  className="group text-left rounded-xl overflow-hidden bg-slate-900/90 border border-slate-800 hover:border-rose-400/70 transition flex flex-col shadow-lg hover:-translate-y-0.5"
                >
                  <div className="relative w-full aspect-[2/3] bg-gradient-to-br from-slate-800 via-slate-900 to-rose-950/60 overflow-hidden">
                    {item.posterPath ? (
                      <img
                        src={item.posterPath}
                        alt={item.title}
                        loading="lazy"
                        className="w-full h-full object-cover group-hover:scale-105 transition duration-300"
                      />
                    ) : (
                      <div className="w-full h-full flex flex-col items-center justify-center p-3 text-center gap-2">
                        {item.kind === 'series' ? (
                          <Tv className="w-8 h-8 text-rose-400/70" />
                        ) : (
                          <Film className="w-8 h-8 text-amber-400/70" />
                        )}
                        <div className="text-xs font-bold text-slate-200 line-clamp-3">{item.title}</div>
                      </div>
                    )}

                    {/* Top badges */}
                    <div className="absolute top-2 left-2 right-2 flex items-center justify-between gap-1">
                      <span className="px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-bold text-slate-100">
                        {item.kind === 'series' ? `共 ${item.episodes.length} 集` : '电影'}
                      </span>
                      {item.score !== null && (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-black/80 text-[10px] font-black text-amber-300">
                          <Star className="w-2.5 h-2.5 fill-current" />
                          {item.score.toFixed(1)}
                        </span>
                      )}
                    </div>

                    {/* Hover Play Overlay */}
                    <div className="absolute inset-0 bg-black/45 opacity-0 group-hover:opacity-100 transition flex items-center justify-center">
                      <div className="w-11 h-11 rounded-full bg-rose-600/95 text-white flex items-center justify-center shadow-xl">
                        <Play className="w-5 h-5 fill-current ml-0.5" />
                      </div>
                    </div>
                  </div>

                  <div className="p-2.5 space-y-0.5">
                    <div className="text-xs font-bold text-slate-100 truncate">{item.title}</div>
                    <div className="text-[10px] text-slate-400 truncate">
                      {[item.year, item.genres].filter(Boolean).join(' · ') || '点击免费观影'}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Series Episode Picker Overlay */}
        {selectedSeries && (
          <div className="absolute inset-0 z-20 bg-black/80 flex items-center justify-center p-3 sm:p-6">
            <div className="w-full max-w-2xl max-h-[85%] rounded-2xl bg-slate-900 border border-rose-500/40 shadow-2xl flex flex-col overflow-hidden">
              <div className="p-4 border-b border-slate-800 flex items-start justify-between gap-3">
                <div className="flex items-start gap-3 min-w-0">
                  {selectedSeries.posterPath && (
                    <img
                      src={selectedSeries.posterPath}
                      alt={selectedSeries.title}
                      className="w-16 h-24 rounded-lg object-cover shrink-0 border border-slate-700"
                    />
                  )}
                  <div className="min-w-0 space-y-1">
                    <h3 className="text-base font-black text-white truncate">{selectedSeries.title}</h3>
                    <div className="text-[11px] text-slate-400">
                      {[selectedSeries.year, selectedSeries.genres, `共 ${selectedSeries.episodes.length} 集`]
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                    {selectedSeries.overview && (
                      <p className="text-[11px] text-slate-300 line-clamp-2">{selectedSeries.overview}</p>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedSeries(null)}
                  className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="p-4 overflow-y-auto grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-2">
                {selectedSeries.episodes.map((ep) => (
                  <button
                    key={ep.id}
                    type="button"
                    onClick={() => startPlayback(selectedSeries, ep)}
                    className="px-2.5 py-2 rounded-xl bg-slate-800 hover:bg-rose-600 border border-slate-700 hover:border-rose-400 text-xs font-semibold text-slate-100 truncate transition"
                    title={ep.fileName}
                  >
                    {ep.title}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* OpenList Settings & Interactive Folder Browser Modal */}
        {showSettings && (
          <div className="absolute inset-0 z-30 bg-black/80 flex items-center justify-center p-3 sm:p-5">
            <div className="w-full max-w-2xl max-h-[92%] rounded-2xl bg-slate-900 border border-slate-700 shadow-2xl flex flex-col overflow-hidden text-xs">
              <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
                <span className="font-bold text-amber-100 flex items-center gap-1.5">
                  <Settings className="w-4 h-4 text-amber-300" />
                  OpenList 片库设置（免 Key 自动刮削海报）
                </span>
                <button
                  type="button"
                  onClick={() => setShowSettings(false)}
                  className="text-slate-400 hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-4 overflow-y-auto space-y-3.5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="space-y-1">
                    <span className="text-slate-300 font-semibold">OpenList 地址</span>
                    <input
                      type="text"
                      value={baseUrl}
                      onChange={(e) => setBaseUrl(e.target.value)}
                      placeholder="http://127.0.0.1:5244"
                      className="w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-slate-100"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-300 font-semibold">
                      API Token（可选，填了可不填账密）
                      {cfgState?.hasToken && <em className="ml-1 text-emerald-400 not-italic">已保存</em>}
                    </span>
                    <input
                      type="password"
                      value={apiToken}
                      onChange={(e) => setApiToken(e.target.value)}
                      placeholder={cfgState?.hasToken ? '留空保持已保存 Token' : 'OpenList 后台设置里的令牌'}
                      className="w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-slate-100"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="space-y-1">
                    <span className="text-slate-300 font-semibold">OpenList 用户名</span>
                    <input
                      type="text"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="例如 admin"
                      className="w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-slate-100"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-300 font-semibold">
                      OpenList 密码
                      {cfgState?.hasPassword && <em className="ml-1 text-emerald-400 not-italic">已保存</em>}
                    </span>
                    <input
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={cfgState?.hasPassword ? '留空保持已保存密码' : '输入密码'}
                      className="w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-slate-100"
                    />
                  </label>
                </div>

                {/* Live OpenList Folder Browser */}
                <div className="rounded-xl bg-slate-950/90 border border-slate-800 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-sky-300 flex items-center gap-1.5">
                      <FolderOpen className="w-3.5 h-3.5" />
                      在线浏览 OpenList 目录（免手打路径）
                    </span>
                    <button
                      type="button"
                      disabled={browsing}
                      onClick={() => void handleBrowse('/')}
                      className="px-2.5 py-1 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-semibold disabled:opacity-50"
                    >
                      {browsing ? '连接中...' : '连接并浏览根目录'}
                    </button>
                  </div>
                  {browseError && <div className="text-rose-400">{browseError}</div>}
                  {browseEntries && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px] text-slate-400">
                        <span className="font-mono truncate">当前：{browsePath}</span>
                        {browsePath !== '/' && (
                          <button
                            type="button"
                            onClick={() => {
                              const parent = browsePath.split('/').slice(0, -1).join('/') || '/';
                              void handleBrowse(parent);
                            }}
                            className="text-sky-300 hover:underline shrink-0"
                          >
                            返回上一级
                          </button>
                        )}
                      </div>
                      <div className="max-h-36 overflow-y-auto space-y-1 pr-1">
                        {browseEntries.filter((e) => e.isDir).length === 0 ? (
                          <div className="text-slate-500 py-2 text-center">该目录下没有子文件夹</div>
                        ) : (
                          browseEntries
                            .filter((e) => e.isDir)
                            .map((dir) => (
                              <div
                                key={dir.path}
                                className="flex items-center justify-between gap-2 px-2 py-1 rounded-lg bg-slate-900 border border-slate-800"
                              >
                                <button
                                  type="button"
                                  onClick={() => void handleBrowse(dir.path)}
                                  className="text-left text-slate-200 hover:text-sky-300 truncate flex-1"
                                >
                                  📁 {dir.name}
                                </button>
                                <div className="flex items-center gap-1 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => setMoviePaths((cur) => appendPath(cur, dir.path))}
                                    className="px-1.5 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/35 text-amber-200 text-[10px]"
                                  >
                                    +电影
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setTvPaths((cur) => appendPath(cur, dir.path))}
                                    className="px-1.5 py-0.5 rounded bg-rose-500/20 hover:bg-rose-500/35 text-rose-200 text-[10px]"
                                  >
                                    +连续剧
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setMusicPaths((cur) => appendPath(cur, dir.path))}
                                    className="px-1.5 py-0.5 rounded bg-emerald-500/20 hover:bg-emerald-500/35 text-emerald-200 text-[10px]"
                                  >
                                    +驻唱歌单
                                  </button>
                                </div>
                              </div>
                            ))
                        )}
                      </div>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <label className="space-y-1">
                    <span className="text-slate-300 font-semibold">电影目录（每行一个）</span>
                    <textarea
                      rows={2}
                      value={moviePaths}
                      onChange={(e) => setMoviePaths(e.target.value)}
                      placeholder="/夸克网盘/电影"
                      className="w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-slate-100 font-mono"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-300 font-semibold">连续剧目录（每行一个）</span>
                    <textarea
                      rows={2}
                      value={tvPaths}
                      onChange={(e) => setTvPaths(e.target.value)}
                      placeholder="/夸克网盘/连续剧"
                      className="w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-slate-100 font-mono"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-emerald-300 font-semibold">
                      拾光小院歌单目录（支持 男唱/女唱/合唱 子目录）
                    </span>
                    <textarea
                      rows={2}
                      value={musicPaths}
                      onChange={(e) => setMusicPaths(e.target.value)}
                      placeholder="/music"
                      className="w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-emerald-700/70 text-slate-100 font-mono"
                    />
                  </label>
                </div>
              </div>

              <div className="px-4 py-3 border-t border-slate-800 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowSettings(false)}
                  className="px-4 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300"
                >
                  取消
                </button>
                <button
                  type="button"
                  disabled={savingCfg}
                  onClick={() => void handleSaveAndSync()}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold disabled:opacity-50"
                >
                  {savingCfg && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  保存并立即扫描片库
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
