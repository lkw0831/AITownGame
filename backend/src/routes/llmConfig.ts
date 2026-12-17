/** HTTP routes — Runtime LLM config (localhost / EDITOR_TOKEN only). */
import type { Express } from 'express';

import { maskApiKey } from './context.js';
import type { RouteContext } from './context.js';

export function registerLlmConfigRoutes(app: Express, ctx: RouteContext): void {
  const { options, db, writeGuard } = ctx;

  // Localhost / EDITOR_TOKEN runtime LLM config (hot-reloaded + persisted in SQLite town_meta)
  const formatLlmConfigResponse = (cfg: {
    baseUrl: string;
    apiKey: string;
    model: string;
    chatBaseUrl?: string;
    chatApiKey?: string;
    chatModel?: string;
  }) => {
    const chatBaseUrl = cfg.chatBaseUrl ?? '';
    const chatApiKey = cfg.chatApiKey ?? '';
    const chatModel = cfg.chatModel ?? '';
    const effectiveChatBase = chatBaseUrl || cfg.baseUrl;
    const effectiveChatKey = chatApiKey || cfg.apiKey;
    const effectiveChatModel = chatModel || cfg.model;
    return {
      baseUrl: cfg.baseUrl,
      model: cfg.model,
      hasApiKey: Boolean(cfg.apiKey),
      apiKeyMasked: maskApiKey(cfg.apiKey),
      enabled: Boolean(cfg.baseUrl && cfg.apiKey && cfg.model),
      chatBaseUrl,
      chatModel,
      chatHasApiKey: Boolean(chatApiKey),
      chatApiKeyMasked: maskApiKey(chatApiKey),
      chatConfigured: Boolean(chatBaseUrl || chatApiKey || chatModel),
      chatEnabled: Boolean(effectiveChatBase && effectiveChatKey && effectiveChatModel),
      effectiveChatModel,
    };
  };

  app.get('/api/llm-config', writeGuard, (_req, res) => {
    const llm = options.getLlmClient?.();
    const cfg = llm?.getConfig() ??
      db.loadLlmConfig() ?? { baseUrl: '', apiKey: '', model: '', chatBaseUrl: '', chatApiKey: '', chatModel: '' };
    res.json(formatLlmConfigResponse(cfg));
  });

  app.put('/api/llm-config', writeGuard, (req, res) => {
    const body = (req.body ?? {}) as {
      baseUrl?: unknown;
      apiKey?: unknown;
      model?: unknown;
      clearApiKey?: unknown;
      chatBaseUrl?: unknown;
      chatApiKey?: unknown;
      chatModel?: unknown;
      clearChatApiKey?: unknown;
    };
    const llm = options.getLlmClient?.();
    const prev = llm?.getConfig() ??
      db.loadLlmConfig() ?? { baseUrl: '', apiKey: '', model: '', chatBaseUrl: '', chatApiKey: '', chatModel: '' };
    const nextBaseUrl = typeof body.baseUrl === 'string' ? body.baseUrl.trim() : prev.baseUrl;
    const nextModel = typeof body.model === 'string' ? body.model.trim() : prev.model;
    const incomingKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
    const nextApiKey = body.clearApiKey === true ? '' : incomingKey || prev.apiKey;

    const nextChatBaseUrl =
      typeof body.chatBaseUrl === 'string' ? body.chatBaseUrl.trim() : (prev.chatBaseUrl ?? '');
    const nextChatModel =
      typeof body.chatModel === 'string' ? body.chatModel.trim() : (prev.chatModel ?? '');
    const incomingChatKey = typeof body.chatApiKey === 'string' ? body.chatApiKey.trim() : '';
    const nextChatApiKey =
      body.clearChatApiKey === true ? '' : incomingChatKey || (prev.chatApiKey ?? '');

    const nextCfg = {
      baseUrl: nextBaseUrl,
      apiKey: nextApiKey,
      model: nextModel,
      chatBaseUrl: nextChatBaseUrl,
      chatApiKey: nextChatApiKey,
      chatModel: nextChatModel,
    };

    llm?.updateConfig(nextCfg);
    db.saveLlmConfig(nextCfg);
    res.json({ ok: true, ...formatLlmConfigResponse(nextCfg) });
  });

  app.post('/api/llm-config/test', writeGuard, async (req, res) => {
    const llm = options.getLlmClient?.();
    if (!llm) {
      res.status(503).json({ ok: false, latencyMs: 0, error: 'LLM 引擎未初始化' });
      return;
    }
    const body = (req.body ?? {}) as {
      tier?: unknown;
      baseUrl?: unknown;
      apiKey?: unknown;
      model?: unknown;
    };
    const result = await llm.testConnection({
      tier: body.tier === 'chat' ? 'chat' : 'routine',
      baseUrl: typeof body.baseUrl === 'string' ? body.baseUrl : undefined,
      apiKey: typeof body.apiKey === 'string' ? body.apiKey : undefined,
      model: typeof body.model === 'string' ? body.model : undefined,
    });
    res.json(result);
  });
}
