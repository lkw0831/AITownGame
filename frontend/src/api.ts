import {
  TownMapSchema,
  type AccountProfile,
  type OutfitColorId,
  type TownMap,
} from '@aitown/shared';

export const AUTH_TOKEN_KEY = 'aitown_auth_token';

export async function fetchTownMap(): Promise<TownMap> {
  const res = await fetch('/api/map');
  if (!res.ok) throw new Error(`加载地图失败 (${res.status})`);
  return TownMapSchema.parse(await res.json());
}

export async function saveTownMap(map: TownMap): Promise<TownMap> {
  const res = await fetch('/api/map', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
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
  const res = await fetch('/api/uploads', { method: 'POST', body: form });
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
  const res = await fetch('/api/llm-config');
  if (!res.ok) throw new Error(`读取模型配置失败 (${res.status})`);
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
    headers: { 'content-type': 'application/json' },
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
}): Promise<{ ok: boolean; latencyMs: number; preview?: string; error?: string }> {
  const res = await fetch('/api/llm-config/test', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return (await res.json()) as {
    ok: boolean;
    latencyMs: number;
    preview?: string;
    error?: string;
  };
}
