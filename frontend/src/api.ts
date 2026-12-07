import { TownMapSchema, type TownMap } from '@aitown/shared';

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
