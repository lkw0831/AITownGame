import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { io as ioc, type Socket } from 'socket.io-client';
import {
  IDLE_DORMANCY_MS,
  type FamiliarityLabel,
  type ResidentSnapshot,
  type TownClockState,
} from '@aitown/shared';
import { createTownServer } from '../app.js';
import { ResidentMemoryStore, mentionsBeyondRetention } from '../residentMemory.js';

function waitEvent<T>(socket: Socket, event: string, timeoutMs = 4000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout waiting for ${event}`)), timeoutMs);
    socket.once(event, (payload: T) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });
}

describe('M3 per-resident memory DB, age-based pruning, dormancy & spoken-only sync', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  it('prunes episodic memories by real calendar days per age group while keeping relationship impressions & favors', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aitown-mem-'));
    cleanups.push(() => fs.rm(tmpDir, { recursive: true, force: true }));

    const now = Date.UTC(2026, 11, 7, 12, 0, 0);
    const DAY = 86_400_000;

    const elderly = new ResidentMemoryStore(tmpDir, 'res_elderly', 'elderly'); // 10d
    const middle = new ResidentMemoryStore(tmpDir, 'res_middle', 'middle'); // 20d
    const young = new ResidentMemoryStore(tmpDir, 'res_young', 'young'); // 30d
    cleanups.push(async () => {
      elderly.close();
      middle.close();
      young.close();
    });

    // Separate SQLite file per resident
    expect(fsSync.existsSync(path.join(tmpDir, 'res_elderly.db'))).toBe(true);
    expect(fsSync.existsSync(path.join(tmpDir, 'res_middle.db'))).toBe(true);
    expect(fsSync.existsSync(path.join(tmpDir, 'res_young.db'))).toBe(true);

    for (const store of [elderly, middle, young]) {
      store.addMemory({
        kind: 'conversation',
        partnerId: 'acc_1',
        partnerName: '王二娃',
        summary: '聊了12天前的麻将局',
        privateNote: '这娃儿还挺客气',
        importance: 7,
        createdAt: now - 12 * DAY,
      });
      store.addMemory({
        kind: 'conversation',
        partnerId: 'acc_1',
        partnerName: '王二娃',
        summary: '聊了25天前的超市特价',
        importance: 6,
        createdAt: now - 25 * DAY,
      });
      store.addMemory({
        kind: 'conversation',
        partnerId: 'acc_1',
        partnerName: '王二娃',
        summary: '聊了35天前的陈年往事',
        importance: 8,
        createdAt: now - 35 * DAY,
      });
      store.applyRelationshipDelta({
        targetId: 'acc_1',
        targetName: '王二娃',
        affinityDelta: 12,
        faceDelta: 5,
        addFavor: '上次顺路帮提了一袋米',
        nowMs: now - 15 * DAY,
      });
    }

    // Elderly (10d): all 3 (>10d) pruned, yet long-term impression & unsettled favor remain!
    expect(elderly.retrieve('麻将', 'acc_1', 10, now)).toHaveLength(0);
    const elderlyRel = elderly.getRelationship('acc_1');
    expect(elderlyRel.affinity).toBe(12);
    expect(elderlyRel.favors).toContain('上次顺路帮提了一袋米');

    // Middle-aged (20d): keeps 12d memory, prunes 25d & 35d
    expect(middle.retrieve('麻将', 'acc_1', 10, now)).toHaveLength(1);

    // Young (30d): keeps 12d & 25d memories, prunes 35d
    expect(young.retrieve('超市', 'acc_1', 10, now)).toHaveLength(2);

    // Natural forgetting detection helper
    expect(mentionsBeyondRetention('半个月前咱聊的那个事还记得不？', 10)).toBe(true);
    expect(mentionsBeyondRetention('半个月前咱聊的那个事还记得不？', 20)).toBe(false);
    expect(mentionsBeyondRetention('25天前你跟我说啥了？', 20)).toBe(true);
    expect(mentionsBeyondRetention('25天前你跟我说啥了？', 30)).toBe(false);
  });

  it('runs 10 residents, enforces 5-minute idle dormancy, hides privateNote/numbers from clients, and supports spoken talk', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aitown-m3-'));
    const srv = await createTownServer({
      dataDir: tmpDir,
      authSecret: 'm3-test-secret-key-0123456789abcdef',
      llmConfig: { baseUrl: '', apiKey: '', model: '' }, // deterministic local Sichuan fallback
      disableResidentTimers: true,
    });
    await new Promise<void>((resolve) => srv.httpServer.listen(0, '127.0.0.1', resolve));
    const port = (srv.httpServer.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;
    cleanups.push(async () => {
      await srv.close();
      await fs.rm(tmpDir, { recursive: true, force: true });
    });

    // 0 humans online -> paused & dormant
    const initialClock = srv.realtime.residents.getClockState();
    expect(initialClock.paused).toBe(true);
    expect(initialClock.dormant).toBe(true);

    // Register & connect a human player
    const reg = (await (
      await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          username: 'xiao_luo',
          password: 'password123',
          displayName: '小罗',
          outfitColor: 'olive',
        }),
      })
    ).json()) as { token: string };

    const sock = ioc(baseUrl, { auth: { token: reg.token }, transports: ['websocket'] });
    cleanups.push(async () => {
      sock.disconnect();
    });

    const init = await waitEvent<{
      residents: ResidentSnapshot[];
      familiarity: Record<string, FamiliarityLabel>;
      clock: TownClockState;
    }>(sock, 'world:init');

    expect(init.residents).toHaveLength(10);
    expect(init.clock.paused).toBe(false);
    expect(init.clock.dormant).toBe(false);

    // Verify ZERO privateNote / raw affinity / raw face leak in public init payload
    const serialized = JSON.stringify(init);
    expect(serialized).not.toContain('privateNote');
    expect(serialized).not.toContain('affinity');
    expect(serialized).not.toContain('favors');

    // Dormancy activates after 5 minutes of human inactivity and wakes immediately on activity
    const afterSixMin = Date.now() + IDLE_DORMANCY_MS + 60_000;
    expect(srv.realtime.residents.isDormant(afterSixMin)).toBe(true);
    srv.realtime.residents.markHumanActivity(afterSixMin);
    expect(srv.realtime.residents.isDormant(afterSixMin)).toBe(false);

    // Move next to Zhang Niangniang and ask about a forgotten event beyond 10 days
    const zhang = init.residents.find((r) => r.residentId === 'res_zhang_niangniang')!;
    sock.emit('player:move', {
      x: zhang.x,
      y: zhang.y + 18,
      floor: zhang.floor,
      yawRad: 0,
      moving: false,
      sprinting: false,
      teleport: true,
    });
    await new Promise((r) => setTimeout(r, 40));

    const talkRes = await new Promise<{
      ok: boolean;
      speech?: string;
      familiarity?: string;
      privateNote?: unknown;
    }>((resolve) =>
      sock.emit(
        'resident:talk',
        { residentId: zhang.residentId, content: '张嬢嬢，半个月前借你的伞还记得不？' },
        resolve,
      ),
    );
    expect(talkRes.ok).toBe(true);
    expect(talkRes.speech).toContain('搞忘了');
    expect(talkRes.privateNote).toBeUndefined();

    // Localhost diagnostic endpoint can inspect Zhang Niangniang's isolated SQLite memory DB
    const debugRes = (await (
      await fetch(`${baseUrl}/api/residents/${zhang.residentId}/debug`)
    ).json()) as { ok: boolean; resident: { retentionDays: number; memoryCount: number } };
    expect(debugRes.ok).toBe(true);
    expect(debugRes.resident.retentionDays).toBe(10);
    expect(debugRes.resident.memoryCount).toBeGreaterThanOrEqual(1);
  });

  it('supports runtime LLM config GET/PUT with API key masking, preserve-on-blank, SQLite persistence, and hot reload', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aitown-llmcfg-'));
    const srv = await createTownServer({
      dataDir: tmpDir,
      authSecret: 'm3-llm-config-test-secret-0123456789',
      llmConfig: { baseUrl: '', apiKey: '', model: '' },
      disableResidentTimers: true,
    });
    await new Promise<void>((resolve) => srv.httpServer.listen(0, '127.0.0.1', resolve));
    const port = (srv.httpServer.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;
    cleanups.push(async () => {
      await srv.close();
      await fs.rm(tmpDir, { recursive: true, force: true });
    });

    // Save initial config
    const saved1 = (await (
      await fetch(`${baseUrl}/api/llm-config`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          baseUrl: 'https://example.com/v1/',
          apiKey: 'sk-test-1234567890abcd',
          model: 'deepseek-chat',
        }),
      })
    ).json()) as { ok: boolean; baseUrl: string; model: string; apiKeyMasked: string; enabled: boolean };
    expect(saved1.ok).toBe(true);
    expect(saved1.model).toBe('deepseek-chat');
    expect(saved1.enabled).toBe(true);
    expect(saved1.apiKeyMasked).toBe('sk-tes••••abcd');
    expect(srv.realtime.residents.getLlmClient().enabled).toBe(true);

    // Swap model only (leave apiKey blank) -> preserves existing key & updates DB
    const saved2 = (await (
      await fetch(`${baseUrl}/api/llm-config`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          baseUrl: 'https://example.com/v1',
          model: 'gpt-4o-mini',
        }),
      })
    ).json()) as { ok: boolean; model: string; hasApiKey: boolean; enabled: boolean };
    expect(saved2.ok).toBe(true);
    expect(saved2.model).toBe('gpt-4o-mini');
    expect(saved2.hasApiKey).toBe(true);
    expect(saved2.enabled).toBe(true);

    // Persisted in SQLite town_meta across restarts
    const persisted = srv.db.loadLlmConfig();
    expect(persisted?.model).toBe('gpt-4o-mini');
    expect(persisted?.apiKey).toBe('sk-test-1234567890abcd');

    // GET never leaks full plaintext key
    const fetched = (await (await fetch(`${baseUrl}/api/llm-config`)).json()) as {
      apiKey?: unknown;
      apiKeyMasked: string;
    };
    expect(fetched.apiKey).toBeUndefined();
    expect(fetched.apiKeyMasked).toBe('sk-tes••••abcd');
  });
});
