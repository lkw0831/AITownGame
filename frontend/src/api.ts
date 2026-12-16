import {
  TownMapSchema,
  type AccountProfile,
  type ArcadeGameId,
  type ArcadeLeaderboardEntry,
  type ArcadeSubmitRequest,
  type ArcadeSubmitResponse,
  type CinemaBrowseEntry,
  type CinemaCatalogResponse,
  type CinemaMarqueeState,
  type CinemaPublicConfig,
  type DecisionLogEntry,
  type DeliveryOrder,
  type DeliveryRecipientKind,
  type Gender,
  type LifeSummaryRecord,
  type OutfitColorId,
  type PhoneMessage,
  type PhoneThread,
  type StreetNote,
  type StreetNoteComment,
  type TownMap,
} from '@aitown/shared';

export const AUTH_TOKEN_KEY = 'aitown_auth_token';
/** 街坊笔记已读时间戳：手机壳角标据此统计新笔记数 */
export const NOTES_LAST_READ_KEY = 'aitown_notes_last_read';
const EDITOR_TOKEN_KEY = 'aitown_editor_token';

export function getEditorToken(): string {
  return localStorage.getItem(EDITOR_TOKEN_KEY) ?? '';
}

export function setEditorToken(token: string): void {
  const clean = token.trim();
  if (clean) localStorage.setItem(EDITOR_TOKEN_KEY, clean);
  else localStorage.removeItem(EDITOR_TOKEN_KEY);
}

function editorHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...extra };
  const token = getEditorToken();
  if (token) headers['x-editor-token'] = token;
  return headers;
}

async function apiJson<T>(
  url: string,
  opts: {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    token?: string;
    editorAuth?: boolean;
    body?: unknown;
    requireOk?: boolean;
    fallbackError: string;
  },
): Promise<T> {
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  const res = await fetch(url, {
    method: opts.method ?? 'GET',
    headers: opts.editorAuth ? editorHeaders(headers) : headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const parsed = (await res.json().catch(() => ({}))) as T & { ok?: boolean; error?: string };
  if (!res.ok || (opts.requireOk !== false && parsed.ok === false)) {
    throw new Error(parsed.error ?? `${opts.fallbackError} (${res.status})`);
  }
  return parsed;
}

export async function fetchTownMap(): Promise<TownMap> {
  const res = await fetch('/api/map');
  if (!res.ok) throw new Error(`加载地图失败 (${res.status})`);
  return TownMapSchema.parse(await res.json());
}

export async function fetchAuthConfig(): Promise<{ inviteRequired: boolean }> {
  const res = await fetch('/api/auth/config');
  if (!res.ok) return { inviteRequired: false };
  return (await res.json()) as { inviteRequired: boolean };
}

export async function registerAccount(payload: {
  username: string;
  password: string;
  displayName: string;
  gender: Gender;
  outfitColor: OutfitColorId;
  inviteCode?: string;
}): Promise<{ token: string; account: AccountProfile }> {
  return authenticate('/api/auth/register', payload, '注册失败');
}

export async function loginAccount(payload: {
  username: string;
  password: string;
}): Promise<{ token: string; account: AccountProfile }> {
  return authenticate('/api/auth/login', payload, '登录失败');
}

async function authenticate(
  endpoint: string,
  payload: Record<string, unknown>,
  fallbackError: string,
): Promise<{ token: string; account: AccountProfile }> {
  const body = await apiJson<{ ok: boolean; token?: string; account?: AccountProfile }>(endpoint, {
    method: 'POST',
    body: payload,
    fallbackError,
  });
  if (!body.token || !body.account) throw new Error(fallbackError);
  return { token: body.token, account: body.account };
}

export async function fetchCurrentAccount(token: string): Promise<AccountProfile | null> {
  const res = await fetch('/api/auth/me', {
    headers: { authorization: `Bearer ${token}` },
  });
  if (!res.ok) return null;
  const body = (await res.json()) as { ok: boolean; account?: AccountProfile };
  return body.ok && body.account ? body.account : null;
}

export async function updateAccountProfile(
  token: string,
  patch: { displayName?: string; outfitColor?: OutfitColorId; gender?: Gender },
): Promise<AccountProfile> {
  const body = await apiJson<{ ok: boolean; account?: AccountProfile }>('/api/auth/profile', {
    method: 'PATCH',
    token,
    body: patch,
    fallbackError: '更新资料失败',
  });
  if (!body.account) throw new Error('更新资料失败');
  return body.account;
}

export interface LlmConfigView {
  baseUrl: string;
  model: string;
  hasApiKey: boolean;
  apiKeyMasked: string;
  enabled: boolean;
  chatBaseUrl: string;
  chatModel: string;
  chatHasApiKey: boolean;
  chatApiKeyMasked: string;
  chatConfigured: boolean;
  chatEnabled: boolean;
  effectiveChatModel: string;
}

export function fetchLlmConfig(): Promise<LlmConfigView> {
  return apiJson<LlmConfigView>('/api/llm-config', {
    editorAuth: true,
    requireOk: false,
    fallbackError: '读取模型配置失败',
  });
}

export function saveLlmConfig(payload: {
  baseUrl?: string;
  model?: string;
  apiKey?: string;
  clearApiKey?: boolean;
  chatBaseUrl?: string;
  chatModel?: string;
  chatApiKey?: string;
  clearChatApiKey?: boolean;
}): Promise<LlmConfigView> {
  return apiJson<LlmConfigView>('/api/llm-config', {
    method: 'PUT',
    editorAuth: true,
    body: payload,
    fallbackError: '保存模型配置失败',
  });
}

export async function testLlmConfig(payload: {
  tier?: 'routine' | 'chat';
  baseUrl?: string;
  model?: string;
  apiKey?: string;
}): Promise<{ ok: boolean; latencyMs?: number; preview?: string; error?: string }> {
  const res = await fetch('/api/llm-config/test', {
    method: 'POST',
    headers: editorHeaders({ 'content-type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  const body = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    latencyMs?: number;
    preview?: string;
    error?: string;
  };
  return {
    ok: Boolean(res.ok && body.ok),
    latencyMs: typeof body.latencyMs === 'number' ? body.latencyMs : undefined,
    preview: body.preview,
    error: body.error ?? (res.ok ? undefined : `请求失败 (${res.status})`),
  };
}

export interface ResidentDebugDump {
  profile: {
    id: string;
    name: string;
    nickname: string;
    age: number;
    ageGroup: string;
    occupation: string;
  };
  activeState?: {
    areaName: string;
    activityLabel: string;
    moving: boolean;
    seatSlotId: string | null;
    actionPose: string | null;
    actionSlot?: string | null;
    talkingWithName: string | null;
    followingPlayerName: string | null;
    lastActions?: string[];
  };
  perceptionPreview?: string | null;
  budget?: {
    autonomousHourCalls: number;
    autonomousHourLimit: number;
    globalAutonomousMinuteCalls: number;
    globalAutonomousMinuteLimit: number;
  };
  cacheStats?: {
    calls: number;
    promptTokens: number;
    cacheHitTokens: number;
    thinkingTokens: number;
    completionTokens: number;
    hitRate: number;
    avgLatencyMs: number;
    byTier: Record<'routine' | 'chat', { calls: number; promptTokens: number; cacheHitTokens: number; hitRate: number }>;
  };
  lifeState?: {
    mood: string;
    bodyCondition: string;
    obsession: string | null;
    activeArcSummary: string | null;
  };
  lifeSummary?: LifeSummaryRecord | null;
  decisionLogs?: DecisionLogEntry[];
  memories?: Array<{
    id: number;
    kind: string;
    partnerName: string | null;
    summary: string;
    privateNote: string | null;
    importance: number;
    timeAgo: string;
  }>;
  relationships?: Array<{
    targetId: string;
    targetName: string;
    affinity: number;
    face: number;
    familiarity: string;
    romance: number;
    romanceLabel: string | null;
  }>;
}

export async function fetchResidentDebug(residentId: string): Promise<ResidentDebugDump> {
  const body = await apiJson<{ ok: boolean; resident?: ResidentDebugDump }>(
    `/api/residents/${encodeURIComponent(residentId)}/debug`,
    { editorAuth: true, fallbackError: '读取调试状态失败' },
  );
  if (!body.resident) throw new Error('读取调试状态失败');
  return body.resident;
}

export interface TtsConfigView {
  enabled: boolean;
  baseUrl: string;
  model: string;
  dialectPrompt: string;
  defaultVoice: string;
  hasApiKey: boolean;
  apiKeyMasked: string;
  ready: boolean;
}

export function fetchTtsConfig(): Promise<TtsConfigView> {
  return apiJson<TtsConfigView>('/api/tts-config', {
    editorAuth: true,
    requireOk: false,
    fallbackError: '读取语音配置失败',
  });
}

export function saveTtsConfig(payload: {
  enabled: boolean;
  baseUrl: string;
  model: string;
  dialectPrompt: string;
  defaultVoice: string;
  apiKey?: string;
  clearApiKey?: boolean;
}): Promise<TtsConfigView> {
  return apiJson<TtsConfigView>('/api/tts-config', {
    method: 'PUT',
    editorAuth: true,
    body: payload,
    fallbackError: '保存语音配置失败',
  });
}

export async function previewTtsAudio(payload: {
  text?: string;
  baseUrl?: string;
  model?: string;
  dialectPrompt?: string;
  defaultVoice?: string;
  apiKey?: string;
}): Promise<Blob> {
  const res = await fetch('/api/tts-config/preview', {
    method: 'POST',
    headers: editorHeaders({ 'content-type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `语音试听失败 (${res.status})`);
  }
  return await res.blob();
}

export async function fetchTtsStatus(): Promise<{ ready: boolean }> {
  const res = await fetch('/api/tts/status');
  if (!res.ok) return { ready: false };
  return (await res.json()) as { ready: boolean };
}

export async function knockResidentApi(
  token: string,
  residentId: string,
): Promise<{ ok: boolean; message?: string; error?: string }> {
  const res = await fetch(`/api/residents/${encodeURIComponent(residentId)}/knock`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}` },
  });
  return (await res.json().catch(() => ({ ok: false, error: '敲门请求失败' }))) as {
    ok: boolean;
    message?: string;
    error?: string;
  };
}

export async function fetchCinemaNowShowing(): Promise<CinemaMarqueeState> {
  const res = await fetch('/api/cinema/now-showing');
  if (!res.ok) return { movies: [], updatedAt: 0 };
  return (await res.json()) as CinemaMarqueeState;
}

export async function synthesizeResidentSpeech(
  token: string,
  residentId: string,
  text: string,
): Promise<Blob | null> {
  const res = await fetch('/api/tts/speak', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ residentId, text }),
  });
  if (res.status === 204 || !res.ok) return null;
  return await res.blob();
}

// === Town Phone & Street Feed API ===

export async function fetchPhoneMessages(
  token: string,
  threadId: string,
): Promise<PhoneMessage[]> {
  const body = await apiJson<{ ok: boolean; messages?: PhoneMessage[] }>(
    `/api/phone/threads/${encodeURIComponent(threadId)}/messages`,
    { token, fallbackError: '读取聊天记录失败' },
  );
  return body.messages ?? [];
}

export async function markPhoneThreadRead(
  token: string,
  threadId: string,
  lastReadMessageId?: number,
): Promise<void> {
  await apiJson(`/api/phone/threads/${encodeURIComponent(threadId)}/read`, {
    method: 'POST',
    token,
    body: lastReadMessageId ? { lastReadMessageId } : {},
    fallbackError: '上报已读失败',
  });
}

export function openPhoneDm(
  token: string,
  residentId: string,
): Promise<{ thread: PhoneThread; messages: PhoneMessage[] }> {
  return postPhoneThread('/api/phone/dm', token, { residentId }, '发起微聊失败');
}

export function openPhonePlayerDm(
  token: string,
  playerAccountId: string,
): Promise<{ thread: PhoneThread; messages: PhoneMessage[] }> {
  return postPhoneThread('/api/phone/dm', token, { playerAccountId }, '发起私聊失败');
}

export function createPhoneGroup(
  token: string,
  title: string,
  memberIds: string[],
  playerMemberIds: string[],
): Promise<{ thread: PhoneThread; messages: PhoneMessage[] }> {
  return postPhoneThread(
    '/api/phone/groups',
    token,
    { title, memberIds, playerMemberIds },
    '创建群聊失败',
  );
}

async function postPhoneThread(
  url: string,
  token: string,
  payload: Record<string, unknown>,
  fallbackError: string,
): Promise<{ thread: PhoneThread; messages: PhoneMessage[] }> {
  const body = await apiJson<{ ok: boolean; thread?: PhoneThread; messages?: PhoneMessage[] }>(
    url,
    { method: 'POST', token, body: payload, fallbackError },
  );
  if (!body.thread) throw new Error(fallbackError);
  return { thread: body.thread, messages: body.messages ?? [] };
}

export async function updatePhoneGroup(
  token: string,
  threadId: string,
  patch: { title?: string; memberIds?: string[]; playerMemberIds?: string[] },
): Promise<PhoneThread> {
  const body = await apiJson<{ ok: boolean; thread?: PhoneThread }>(
    `/api/phone/groups/${encodeURIComponent(threadId)}`,
    { method: 'PATCH', token, body: patch, fallbackError: '修改群聊失败' },
  );
  if (!body.thread) throw new Error('修改群聊失败');
  return body.thread;
}

export async function deletePhoneGroup(token: string, threadId: string): Promise<void> {
  await apiJson(`/api/phone/groups/${encodeURIComponent(threadId)}`, {
    method: 'DELETE',
    token,
    fallbackError: '解散群聊失败',
  });
}

export async function leavePhoneGroup(token: string, threadId: string): Promise<void> {
  await apiJson(`/api/phone/groups/${encodeURIComponent(threadId)}/leave`, {
    method: 'POST',
    token,
    fallbackError: '退群失败',
  });
}

// === Street Notes (街坊笔记) API ===

export async function fetchStreetNotes(
  token: string,
  params: { limit?: number; before?: number; authorId?: string; landmarkId?: string; tag?: string },
): Promise<StreetNote[]> {
  const q = new URLSearchParams();
  if (params.limit) q.set('limit', String(params.limit));
  if (params.before) q.set('before', String(params.before));
  if (params.authorId) q.set('authorId', params.authorId);
  if (params.landmarkId) q.set('landmarkId', params.landmarkId);
  if (params.tag) q.set('tag', params.tag);
  const body = await apiJson<{ ok: boolean; notes?: StreetNote[] }>(`/api/notes?${q.toString()}`, {
    token,
    fallbackError: '读取街坊笔记失败',
  });
  return body.notes ?? [];
}

export async function fetchNotesUnreadCount(token: string, since: number): Promise<number> {
  const res = await fetch(`/api/notes/unread?since=${since}`, {
    headers: { authorization: `Bearer ${token}` },
  });
  if (!res.ok) return 0;
  const body = (await res.json()) as { count?: number };
  return body.count ?? 0;
}

export async function postNoteComment(
  token: string,
  noteId: string,
  content: string,
  parentId: number | null,
): Promise<StreetNoteComment> {
  const body = await apiJson<{ ok: boolean; comment?: StreetNoteComment }>(
    `/api/notes/${encodeURIComponent(noteId)}/comments`,
    { method: 'POST', token, body: { content, parentId }, fallbackError: '评论失败' },
  );
  if (!body.comment) throw new Error('评论失败');
  return body.comment;
}

export async function deleteNoteComment(token: string, noteId: string, commentId: number): Promise<void> {
  await apiJson(`/api/notes/${encodeURIComponent(noteId)}/comments/${commentId}`, {
    method: 'DELETE',
    token,
    requireOk: false,
    fallbackError: '删除评论失败',
  });
}

export async function toggleNoteLike(
  token: string,
  noteId: string,
): Promise<{ liked: boolean; likeCount: number }> {
  const body = await apiJson<{ ok: boolean; liked?: boolean; likeCount?: number }>(
    `/api/notes/${encodeURIComponent(noteId)}/like`,
    { method: 'POST', token, fallbackError: '点赞失败' },
  );
  return { liked: Boolean(body.liked), likeCount: body.likeCount ?? 0 };
}

// === Town Delivery (淘金闪购) API ===

export async function placeDeliveryOrderApi(
  token: string,
  payload: {
    itemId: string;
    recipientKind: DeliveryRecipientKind;
    recipientId: string;
    note?: string;
  },
): Promise<DeliveryOrder> {
  const body = await apiJson<{ ok?: boolean; order?: DeliveryOrder }>('/api/delivery/orders', {
    method: 'POST',
    token,
    body: payload,
    fallbackError: '下单失败',
  });
  if (!body.order) throw new Error('下单失败');
  return body.order;
}

export async function acknowledgeDeliveriesApi(token: string): Promise<void> {
  await fetch('/api/delivery/ack', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}` },
  }).catch(() => undefined);
}

// === Community Arcade Venues API ===

export async function fetchArcadeLeaderboard(
  token: string,
  gameId: ArcadeGameId,
  modeKey: string,
): Promise<{ leaderboard: ArcadeLeaderboardEntry[]; personalBest: number }> {
  const qs = new URLSearchParams({ gameId, modeKey }).toString();
  const body = await apiJson<{
    ok?: boolean;
    leaderboard?: ArcadeLeaderboardEntry[];
    personalBest?: number;
  }>(`/api/arcade/leaderboard?${qs}`, {
    token,
    fallbackError: '读取社区排行榜失败',
  });
  return {
    leaderboard: body.leaderboard ?? [],
    personalBest: body.personalBest ?? 0,
  };
}

export function submitArcadeResult(
  token: string,
  payload: ArcadeSubmitRequest,
): Promise<ArcadeSubmitResponse> {
  return apiJson<ArcadeSubmitResponse>('/api/arcade/submit', {
    method: 'POST',
    token,
    body: payload,
    fallbackError: '结算成绩失败',
  });
}

// === OpenList IMAX Cinema API ===

export function fetchCinemaCatalog(token: string): Promise<CinemaCatalogResponse> {
  return apiJson<CinemaCatalogResponse>('/api/cinema/catalog', {
    token,
    requireOk: false,
    fallbackError: '读取影城片库失败',
  });
}

export function fetchCinemaConfig(): Promise<CinemaPublicConfig> {
  return apiJson<CinemaPublicConfig>('/api/cinema/config', {
    editorAuth: true,
    requireOk: false,
    fallbackError: '读取影城配置失败',
  });
}

export async function saveCinemaConfig(payload: {
  baseUrl?: string;
  username?: string;
  password?: string;
  token?: string;
  moviePaths?: string;
  tvPaths?: string;
  clearToken?: boolean;
  clearPassword?: boolean;
}): Promise<CinemaPublicConfig> {
  const body = await apiJson<{ ok: boolean; config: CinemaPublicConfig }>('/api/cinema/config', {
    method: 'PUT',
    editorAuth: true,
    body: payload,
    fallbackError: '保存影城配置失败',
  });
  return body.config;
}

export async function browseCinemaDirectory(payload: {
  path: string;
  baseUrl?: string;
  username?: string;
  password?: string;
  token?: string;
}): Promise<{ path: string; entries: CinemaBrowseEntry[] }> {
  const body = await apiJson<{ ok: boolean; path: string; entries: CinemaBrowseEntry[] }>('/api/cinema/browse', {
    method: 'POST',
    editorAuth: true,
    body: payload,
    fallbackError: '连接 OpenList 浏览目录失败',
  });
  return { path: body.path, entries: body.entries ?? [] };
}

export async function syncCinemaCatalog(): Promise<CinemaCatalogResponse> {
  const body = await apiJson<{ ok: boolean; catalog: CinemaCatalogResponse }>('/api/cinema/sync', {
    method: 'POST',
    editorAuth: true,
    fallbackError: '扫描片库失败',
  });
  return body.catalog;
}

export async function fetchCinemaEpisodeMeta(
  episodeId: string,
  token: string,
): Promise<{ durationSec: number }> {
  try {
    const body = await apiJson<{ ok?: boolean; durationSec?: number }>(
      `/api/cinema/meta/${encodeURIComponent(episodeId)}`,
      { token, requireOk: false, fallbackError: '' },
    );
    return { durationSec: Math.max(0, Number(body.durationSec) || 0) };
  } catch {
    return { durationSec: 0 };
  }
}

export function getCinemaStreamUrl(
  episodeId: string,
  token: string,
  compat = false,
  startSec = 0,
): string {
  const qs = new URLSearchParams({ token });
  if (compat) {
    qs.set('compat', '1');
    if (startSec > 0) qs.set('t', String(Math.floor(startSec)));
  }
  return `/api/cinema/stream/${encodeURIComponent(episodeId)}?${qs.toString()}`;
}

export function getCinemaSubtitleUrl(episodeId: string, token: string): string {
  const qs = new URLSearchParams({ token });
  return `/api/cinema/subtitle/${encodeURIComponent(episodeId)}?${qs.toString()}`;
}
