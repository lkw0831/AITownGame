import { fetchTownMap } from '../api.js';
import { BoutiqueDioramaStage } from '../diorama/BoutiqueDioramaStage.js';

const CACHE_PREFIX = 'aitown_note_shot:';

export function readNoteShot(landmarkId: string): string | null {
  return localStorage.getItem(`${CACHE_PREFIX}${landmarkId}`);
}

let pending: Promise<unknown> | null = null;

/** 把还没缓存的地标各拍一张存进 localStorage；服务端只存地标 id，不存图片字节。 */
export async function ensureNoteShots(landmarkIds: string[]): Promise<void> {
  const missing = Array.from(new Set(landmarkIds)).filter((id) => id && !readNoteShot(id));
  if (missing.length === 0) return;
  pending ??= captureAll(missing).finally(() => {
    pending = null;
  });
  await pending;
}

async function captureAll(ids: string[]): Promise<void> {
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:-9999px;top:0;width:640px;height:420px;';
  document.body.appendChild(host);
  try {
    const map = await fetchTownMap();
    const noop = () => {};
    const stage = await BoutiqueDioramaStage.create(host, map, {
      onAvatarChange: noop,
      onNearActionChange: noop,
      onSelect: noop,
      onMapCommit: noop,
      onToast: noop,
      onDraftCountChange: noop,
    });
    for (const id of ids) {
      const shot = stage.captureLandmarkShot(id);
      if (!shot) continue;
      try {
        localStorage.setItem(`${CACHE_PREFIX}${id}`, shot);
      } catch {
        // localStorage 配额满了就不缓存，下次进来重拍
      }
    }
    stage.destroy();
  } finally {
    host.remove();
  }
}
