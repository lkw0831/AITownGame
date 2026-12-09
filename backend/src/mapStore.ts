import fs from 'node:fs/promises';
import path from 'node:path';
import {
  createDefaultTownMap,
  TownMapSchema,
  type TownMap,
} from '@aitown/shared';

export async function loadOrSeedMap(mapFilePath: string): Promise<TownMap> {
  try {
    const raw = await fs.readFile(mapFilePath, 'utf8');
    const parsed = TownMapSchema.parse(JSON.parse(raw));
    // Clean-break upgrade to 1:1 Yulin True-3D Urban Fabric 0.4.1 (exact 3D-aligned collisions)
    if (parsed.meta.version !== '0.4.1') {
      const upgraded = createDefaultTownMap();
      await saveMapAtomically(mapFilePath, upgraded);
      return upgraded;
    }
    return parsed;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      const initial = createDefaultTownMap();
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
