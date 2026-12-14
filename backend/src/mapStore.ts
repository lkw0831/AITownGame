import fs from 'node:fs/promises';
import path from 'node:path';
import {
  DIORAMA_MAP_VERSION,
  createDioramaTownMap,
  TownMapSchema,
  type TownMap,
} from '@aitown/shared';

export async function loadOrSeedMap(mapFilePath: string): Promise<TownMap> {
  let raw: string | null = null;
  try {
    raw = await fs.readFile(mapFilePath, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }

  if (raw !== null) {
    try {
      const candidate = JSON.parse(raw) as { meta?: { version?: unknown } } | null;
      if (candidate?.meta?.version === DIORAMA_MAP_VERSION) {
        return TownMapSchema.parse(candidate);
      }
    } catch {
      // 旧版或损坏的地图文件，走下方重新生成流程
    }
    console.warn(`[mapStore] 地图文件与当前版本不兼容，已重新生成：${mapFilePath}`);
  }

  const initial = createDioramaTownMap();
  await saveMapAtomically(mapFilePath, initial);
  return initial;
}

/**
 * Validate with Zod, keep a .bak copy of the previous file, and atomically rename.
 */
export async function saveMapAtomically(
  mapFilePath: string,
  payload: unknown,
): Promise<TownMap> {
  const validated = TownMapSchema.parse(payload);
  await fs.mkdir(path.dirname(mapFilePath), { recursive: true });

  const tmpPath = `${mapFilePath}.tmp.${process.pid}.${Date.now()}`;
  const serialized = `${JSON.stringify(validated, null, 2)}\n`;
  await fs.writeFile(tmpPath, serialized, 'utf8');

  try {
    await fs.copyFile(mapFilePath, `${mapFilePath}.bak`);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }

  await fs.rename(tmpPath, mapFilePath);
  return validated;
}
