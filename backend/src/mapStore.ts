import fs from 'node:fs/promises';
import path from 'node:path';
import {
  DIORAMA_MAP_VERSION,
  GLB_MAP_VERSION,
  createDefaultTownMap,
  createDioramaTownMap,
  createGlbTownMap,
  TownMapSchema,
  type TownMap,
} from '@aitown/shared';

export type WorldMode = 'legacy' | 'glb' | 'diorama';

export async function loadOrSeedMap(
  mapFilePath: string,
  worldMode: WorldMode = 'diorama',
): Promise<TownMap> {
  const expectedVersion =
    worldMode === 'diorama' ? DIORAMA_MAP_VERSION : worldMode === 'glb' ? GLB_MAP_VERSION : '0.4.2';
  const createSeed = () =>
    worldMode === 'diorama'
      ? createDioramaTownMap()
      : worldMode === 'glb'
        ? createGlbTownMap()
        : createDefaultTownMap();
  try {
    const raw = await fs.readFile(mapFilePath, 'utf8');
    const parsed = TownMapSchema.parse(JSON.parse(raw));
    if (parsed.meta.version !== expectedVersion) {
      const upgraded = createSeed();
      await saveMapAtomically(mapFilePath, upgraded);
      return upgraded;
    }
    return parsed;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      const initial = createSeed();
      await saveMapAtomically(mapFilePath, initial);
      return initial;
    }
    throw err;
  }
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
