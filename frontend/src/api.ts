import {
  TownMapSchema,
  type AccountProfile,
  type CinemaMarqueeState,
  type OutfitColorId,
  type PhoneMessage,
  type PhonePlayerContact,
  type PhoneThread,
  type StreetFeedItem,
  type TownMap,
} from '@aitown/shared';

export const AUTH_TOKEN_KEY = 'aitown_auth_token';
export const EDITOR_TOKEN_KEY = 'aitown_editor_token';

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

export async function fetchTownMap(): Promise<TownMap> {
  const res = await fetch('/api/map');
  if (!res.ok) throw new Error(`加载地图失败 (${res.status})`);
  return TownMapSchema.parse(await res.json());
}

export async function saveTownMap(map: TownMap): Promise<TownMap> {
  const res = await fetch('/api/map', {
    method: 'PUT',
    headers: editorHeaders({ 'content-type': 'application/json' }),
    body: JSON.stringify(map),
  });
  const body = (await res.json()) as { ok: boolean; map?: TownMap; error?: string };
  if (!res.ok || !body.ok || !body.map) {
    throw new Error(body.error ?? `保存失败 (${res.status})`);
  }
  return TownMapSchema.parse(body.map);
}

export async function uploadTextureFile(file: File): Promise<string> {
  const form = new FormData();
  form.append('file', file);
  const res = await fetch('/api/uploads', {
    method: 'POST',
    headers: editorHeaders(),
    body: form,
  });
  const body = (await res.json()) as { ok: boolean; url?: string; error?: string };
  if (!res.ok || !body.ok || !body.url) {
    throw new Error(body.error ?? `上传失败 (${res.status})`);
  }
  return body.url;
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
  outfitColor: OutfitColorId;
  inviteCode?: string;
}): Promise<{ token: string; account: AccountProfile }> {
  const res = await fetch('/api/auth/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const body = (await res.json()) as {
    ok: boolean;
    token?: string;
    account?: AccountProfile;
    error?: string;
  };
  if (!res.ok || !body.ok || !body.token || !body.account) {
    throw new Error(body.error ?? '注册失败');
  }
  return { token: body.token, account: body.account };
}

export async function loginAccount(payload: {
  username: string;
  password: string;
}): Promise<{ token: string; account: AccountProfile }> {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const body = (await res.json()) as {
    ok: boolean;
    token?: string;
    account?: AccountProfile;
    error?: string;
  };
  if (!res.ok || !body.ok || !body.token || !body.account) {
    throw new Error(body.error ?? '登录失败');
  }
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
  patch: { displayName?: string; outfitColor?: OutfitColorId },
): Promise<AccountProfile> {
  const res = await fetch('/api/auth/profile', {
    method: 'PATCH',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(patch),
  });
  const body = (await res.json()) as { ok: boolean; account?: AccountProfile; error?: string };
  if (!res.ok || !body.ok || !body.account) {
    throw new Error(body.error ?? '更新资料失败');
  }
  return body.account;
}

export interface LlmConfigView {
  baseUrl: string;
  model: string;
  hasApiKey: boolean;
  apiKeyMasked: string;
  enabled: boolean;
}

export async function fetchLlmConfig(): Promise<LlmConfigView> {
  const res = await fetch('/api/llm-config', { headers: editorHeaders() });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `读取模型配置失败 (${res.status})`);
  }
  return (await res.json()) as LlmConfigView;
}

export async function saveLlmConfig(payload: {
  baseUrl: string;
  model: string;
  apiKey?: string;
  clearApiKey?: boolean;
}): Promise<LlmConfigView> {
  const res = await fetch('/api/llm-config', {
    method: 'PUT',
    headers: editorHeaders({ 'content-type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  const body = (await res.json()) as LlmConfigView & { ok?: boolean; error?: string };
  if (!res.ok || !body.ok) {
    throw new Error(body.error ?? `保存模型配置失败 (${res.status})`);
  }
  return body;
}

export async function testLlmConfig(payload: {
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

export async function fetchTtsConfig(): Promise<TtsConfigView> {
  const res = await fetch('/api/tts-config', { headers: editorHeaders() });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `读取语音配置失败 (${res.status})`);
  }
  return (await res.json()) as TtsConfigView;
}

export async function saveTtsConfig(payload: {
  enabled: boolean;
  baseUrl: string;
  model: string;
  dialectPrompt: string;
  defaultVoice: string;
  apiKey?: string;
  clearApiKey?: boolean;
}): Promise<TtsConfigView> {
  const res = await fetch('/api/tts-config', {
    method: 'PUT',
    headers: editorHeaders({ 'content-type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  const body = (await res.json()) as TtsConfigView & { ok?: boolean; error?: string };
  if (!res.ok || !body.ok) {
    throw new Error(body.error ?? `保存语音配置失败 (${res.status})`);
  }
  return body;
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

export async function fetchPhoneThreads(
  token: string,
): Promise<{
  threads: PhoneThread[];
  contacts: PhonePlayerContact[];
  streetFeed: StreetFeedItem[];
}> {
  const res = await fetch('/api/phone/threads', {
    headers: { authorization: `Bearer ${token}` },
  });
  const body = (await res.json()) as {
    ok: boolean;
    threads?: PhoneThread[];
    contacts?: PhonePlayerContact[];
    streetFeed?: StreetFeedItem[];
    error?: string;
  };
  if (!res.ok || !body.ok) {
    throw new Error(body.error ?? '读取手机会话失败');
  }
  return {
    threads: body.threads ?? [],
    contacts: body.contacts ?? [],
    streetFeed: body.streetFeed ?? [],
  };
}

export async function fetchPhoneMessages(
  token: string,
  threadId: string,
): Promise<PhoneMessage[]> {
  const res = await fetch(`/api/phone/threads/${encodeURIComponent(threadId)}/messages`, {
    headers: { authorization: `Bearer ${token}` },
  });
  const body = (await res.json()) as {
    ok: boolean;
    messages?: PhoneMessage[];
    error?: string;
  };
  if (!res.ok || !body.ok) {
    throw new Error(body.error ?? '读取聊天记录失败');
  }
  return body.messages ?? [];
}

export async function markPhoneThreadRead(
  token: string,
  threadId: string,
  lastReadMessageId?: number,
): Promise<void> {
  const res = await fetch(`/api/phone/threads/${encodeURIComponent(threadId)}/read`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(lastReadMessageId ? { lastReadMessageId } : {}),
  });
  const body = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
  if (!res.ok || !body.ok) {
    throw new Error(body.error ?? '上报已读失败');
  }
}

export async function openPhoneDm(
  token: string,
  residentId: string,
): Promise<{ thread: PhoneThread; messages: PhoneMessage[] }> {
  const res = await fetch('/api/phone/dm', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ residentId }),
  });
  const body = (await res.json()) as {
    ok: boolean;
    thread?: PhoneThread;
    messages?: PhoneMessage[];
    error?: string;
  };
  if (!res.ok || !body.ok || !body.thread) {
    throw new Error(body.error ?? '发起微聊失败');
  }
  return { thread: body.thread, messages: body.messages ?? [] };
}

export async function openPhonePlayerDm(
  token: string,
  playerAccountId: string,
): Promise<{ thread: PhoneThread; messages: PhoneMessage[] }> {
  const res = await fetch('/api/phone/dm', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ playerAccountId }),
  });
  const body = (await res.json()) as {
    ok: boolean;
    thread?: PhoneThread;
    messages?: PhoneMessage[];
    error?: string;
  };
  if (!res.ok || !body.ok || !body.thread) {
    throw new Error(body.error ?? '发起私聊失败');
  }
  return { thread: body.thread, messages: body.messages ?? [] };
}

export async function createPhoneGroup(
  token: string,
  title: string,
  memberIds: string[],
  playerMemberIds: string[],
): Promise<{ thread: PhoneThread; messages: PhoneMessage[] }> {
  const res = await fetch('/api/phone/groups', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ title, memberIds, playerMemberIds }),
  });
  const body = (await res.json()) as {
    ok: boolean;
    thread?: PhoneThread;
    messages?: PhoneMessage[];
    error?: string;
  };
  if (!res.ok || !body.ok || !body.thread) {
    throw new Error(body.error ?? '创建群聊失败');
  }
  return { thread: body.thread, messages: body.messages ?? [] };
}

export async function updatePhoneGroup(
  token: string,
  threadId: string,
  patch: { title?: string; memberIds?: string[]; playerMemberIds?: string[] },
): Promise<PhoneThread> {
  const res = await fetch(`/api/phone/groups/${encodeURIComponent(threadId)}`, {
    method: 'PATCH',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(patch),
  });
  const body = (await res.json()) as { ok: boolean; thread?: PhoneThread; error?: string };
  if (!res.ok || !body.ok || !body.thread) {
    throw new Error(body.error ?? '修改群聊失败');
  }
  return body.thread;
}

export async function deletePhoneGroup(token: string, threadId: string): Promise<void> {
  const res = await fetch(`/api/phone/groups/${encodeURIComponent(threadId)}`, {
    method: 'DELETE',
    headers: { authorization: `Bearer ${token}` },
  });
  const body = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
  if (!res.ok || !body.ok) {
    throw new Error(body.error ?? '解散群聊失败');
  }
}

export async function leavePhoneGroup(token: string, threadId: string): Promise<void> {
  const res = await fetch(`/api/phone/groups/${encodeURIComponent(threadId)}/leave`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}` },
  });
  const body = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
  if (!res.ok || !body.ok) {
    throw new Error(body.error ?? '退群失败');
  }
}
