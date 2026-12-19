import fsSync from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import { CinemaNowShowingService } from './cinemaBoard.js';
import { TownDatabase } from './db.js';
import type { LlmConfig } from './llmClient.js';
import { createDioramaTownMap } from '@aitown/shared';
import type { StreetNotesService } from './notesService.js';
import { LiveStageRadio } from './liveStageRadio.js';
import { OpenListCinemaService } from './openlistCinema.js';
import { TownRealtime, type HonorRecordInput, type PhoneNotifier } from './realtime.js';
import type { ResidentEngine } from './residentEngine.js';
import { createWriteGuard } from './security.js';
import type { UrlReaderFn } from './urlReader.js';
import type { WebSearchFn } from './webSearch.js';
import { createRequireAuth, type RouteContext } from './routes/context.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerPhoneRoutes } from './routes/phone.js';
import { registerNotesRoutes } from './routes/notes.js';
import { registerDeliveryRoutes } from './routes/delivery.js';
import { registerArcadeRoutes } from './routes/arcade.js';
import { registerAssetsRoutes } from './routes/assets.js';
import { registerLlmConfigRoutes } from './routes/llmConfig.js';
import { registerCinemaRoutes } from './routes/cinema.js';
import { registerResidentsRoutes } from './routes/residents.js';

export interface AppOptions {
  dataDir: string;
  editorToken?: string;
  staticDir?: string;
  inviteCode?: string;
  authSecret?: string;
  llmConfig?: LlmConfig;
  webSearch?: WebSearchFn;
  urlReader?: UrlReaderFn;
  phoneTypingDelayMs?: number;
  disableResidentTimers?: boolean;
  db?: TownDatabase;
  getResidentDebug?: (residentId: string) => unknown;
  getLlmClient?: () => {
    enabled: boolean;
    getConfig: () => {
      baseUrl: string;
      apiKey: string;
      model: string;
      chatBaseUrl: string;
      chatApiKey: string;
      chatModel: string;
    };
    updateConfig: (next: {
      baseUrl?: string;
      apiKey?: string;
      model?: string;
      chatBaseUrl?: string;
      chatApiKey?: string;
      chatModel?: string;
    }) => void;
    testConnection: (override?: {
      tier?: 'routine' | 'chat';
      baseUrl?: string;
      apiKey?: string;
      model?: string;
    }) => Promise<{ ok: boolean; latencyMs: number; preview?: string; error?: string }>;
  } | null;
  cinemaBoard?: CinemaNowShowingService;
  openlistCinema?: OpenListCinemaService;
  liveStageRadio?: LiveStageRadio;
  /** Optional realtime fan-out for phone threads; absent in plain REST-only tests. */
  phoneNotifier?: PhoneNotifier;
  getResidentEngine?: () => ResidentEngine | null;
  getNotes?: () => StreetNotesService | null;
  onHonorScoreRecorded?: (input: HonorRecordInput) => void;
}

function createApp(options: AppOptions) {
  const app = express();
  const writeGuard = createWriteGuard(options.editorToken);
  const db = options.db ?? new TownDatabase(options.dataDir, { authSecret: options.authSecret });

  app.use(express.json({ limit: '5mb' }));

  // Hot-serve VRM avatar models & optional ambient audio directly
  const repoPublicDir = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../frontend/public');
  const repoPublicAssets = path.join(repoPublicDir, 'assets');
  app.use('/assets/models', express.static(path.join(repoPublicAssets, 'models')));
  app.use('/assets/audio', express.static(path.join(repoPublicAssets, 'audio')));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  const requireAuthAccountId = createRequireAuth(db);
  const ctx: RouteContext = { options, db, writeGuard, requireAuthAccountId, repoPublicAssets };
  registerAuthRoutes(app, ctx);
  registerPhoneRoutes(app, ctx);
  registerNotesRoutes(app, ctx);
  registerDeliveryRoutes(app, ctx);
  registerArcadeRoutes(app, ctx);
  registerAssetsRoutes(app, ctx);
  registerLlmConfigRoutes(app, ctx);
  registerCinemaRoutes(app, ctx);
  registerResidentsRoutes(app, ctx);

  if (options.staticDir && fsSync.existsSync(options.staticDir)) {
    const assetsDir = path.join(options.staticDir, 'assets');
    if (fsSync.existsSync(assetsDir)) {
      app.use('/assets', express.static(assetsDir, { maxAge: '30d', immutable: true }));
    }
    app.use(express.static(options.staticDir, { maxAge: 0 }));
    app.get(/^(?!\/api\/|\/socket\.io\/).*/, (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(options.staticDir!, 'index.html'));
    });
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('[backend]', err);
    res.status(500).json({ ok: false, error: 'Internal server error' });
  });

  return app;
}

export async function createTownServer(options: AppOptions): Promise<{
  httpServer: http.Server;
  db: TownDatabase;
  realtime: TownRealtime;
  close: () => Promise<void>;
}> {
  const db = options.db ?? new TownDatabase(options.dataDir, { authSecret: options.authSecret });
  const initialMap = createDioramaTownMap();
  const savedLlm = db.loadLlmConfig();
  const initialLlmConfig =
    options.llmConfig ??
    (savedLlm
      ? {
          baseUrl: savedLlm.baseUrl,
          apiKey: savedLlm.apiKey,
          model: savedLlm.model,
          chatBaseUrl: savedLlm.chatBaseUrl,
          chatApiKey: savedLlm.chatApiKey,
          chatModel: savedLlm.chatModel,
        }
      : undefined);

  let realtimeRef: TownRealtime | null = null;
  let liveStageRadioRef: LiveStageRadio | null = null;
  const openlistCinema = new OpenListCinemaService({
    db,
    dataDir: options.dataDir,
    onCatalogUpdated: () => {
      const own = openlistCinema.getMarqueeMovies(3);
      if (own.length > 0) {
        realtimeRef?.broadcastCinemaMarquee({ movies: own, updatedAt: Date.now() });
      }
    },
    onMusicUpdated: () => {
      liveStageRadioRef?.reloadPlaylist(Date.now(), true);
    },
  });
  const liveStageRadio = new LiveStageRadio({
    openlist: openlistCinema,
    disableTimers: options.disableResidentTimers,
    onStateChanged: (state) => {
      realtimeRef?.broadcastMusicState(state);
    },
  });
  liveStageRadioRef = liveStageRadio;
  const cinemaBoard =
    options.cinemaBoard ??
    new CinemaNowShowingService({
      webSearch: options.webSearch,
      disableTimers: options.disableResidentTimers,
      onUpdate: (state) => {
        if (openlistCinema.getMarqueeMovies(1).length === 0) {
          realtimeRef?.broadcastCinemaMarquee(state);
        }
      },
    });
  const getActiveMarquee = () => {
    const own = openlistCinema.getMarqueeMovies(3);
    return own.length > 0 ? { movies: own, updatedAt: Date.now() } : cinemaBoard.getState();
  };

  const lazyPhoneNotifier: PhoneNotifier = {
    upsertThread: (threadId, accountIds) => realtimeRef?.upsertThread(threadId, accountIds),
    removeThread: (accountIds, payload) => realtimeRef?.removeThread(accountIds, payload),
    message: (msg, targetAccountIds) => realtimeRef?.message(msg, targetAccountIds),
    notifyFollowed: (targetAccountId, followerAccountId, followerDisplayName) =>
      realtimeRef?.notifyPlayerFollowed(targetAccountId, followerAccountId, followerDisplayName),
    getOnlineAccountIds: () => realtimeRef?.getOnlineAccountIds() ?? new Set<string>(),
    markActive: (accountId) => realtimeRef?.markPlayerActive(accountId),
  };

  const app = createApp({
    ...options,
    db,
    cinemaBoard,
    openlistCinema,
    liveStageRadio,
    phoneNotifier: options.phoneNotifier ?? lazyPhoneNotifier,
    getResidentDebug: (residentId) => realtimeRef?.residents.getResidentDebug(residentId) ?? null,
    getResidentEngine: () => realtimeRef?.residents ?? null,
    getNotes: () => realtimeRef?.notes ?? null,
    getLlmClient: () => realtimeRef?.residents.getLlmClient() ?? null,
    onHonorScoreRecorded: (input) => realtimeRef?.handleHonorScoreRecorded(input),
  });

  const httpServer = http.createServer(app);
  httpServer.keepAliveTimeout = 65_000;
  httpServer.headersTimeout = 66_000;
  const realtime = new TownRealtime(httpServer, db, initialMap, {
    dataDir: options.dataDir,
    llmConfig: initialLlmConfig,
    webSearch: options.webSearch,
    urlReader: options.urlReader,
    phoneTypingDelayMs: options.phoneTypingDelayMs,
    disableResidentTimers: options.disableResidentTimers,
    getCinemaMarquee: getActiveMarquee,
    getMusicRadioState: () => liveStageRadio.getState(),
    onMusicTick: (now) => liveStageRadio.step(now),
  });
  realtime.residents.getLlmClient().setCinemaMoviesProvider(() => getActiveMarquee().movies);
  realtimeRef = realtime;

  // If OpenList is configured via .env/DB and catalog is empty on boot, trigger one background initial scan
  if (
    !options.disableResidentTimers &&
    openlistCinema.isConfigured() &&
    openlistCinema.getCatalog().items.length === 0
  ) {
    void openlistCinema.syncCatalog().catch((err) => {
      console.warn('[cinema] initial OpenList sync failed:', err instanceof Error ? err.message : err);
    });
  }

  return {
    httpServer,
    db,
    realtime,
    close: async () => {
      liveStageRadio.stop();
      cinemaBoard.close();
      realtime.close();
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      db.close();
    },
  };
}
