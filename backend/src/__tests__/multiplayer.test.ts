import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { io as ioc, type Socket } from 'socket.io-client';
import { deriveInteractionSlots, type ChatMessage } from '@aitown/shared';
import { createTownServer } from '../app.js';

function waitEvent<T>(socket: Socket, event: string, timeoutMs = 4000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout waiting for ${event}`)), timeoutMs);
    socket.once(event, (payload: T) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });
}

describe('M2 SQLite auth & Socket.io multiplayer server', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function bootServer(inviteCode?: string) {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aitown-m2-'));
    const srv = await createTownServer({
      dataDir: tmpDir,
      inviteCode,
      authSecret: 'test-secret-key-for-m2-unit-tests-1234',
    });
    await new Promise<void>((resolve) => srv.httpServer.listen(0, '127.0.0.1', resolve));
    const port = (srv.httpServer.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;
    cleanups.push(async () => {
      await srv.close();
      await fs.rm(tmpDir, { recursive: true, force: true });
    });
    return { baseUrl, srv, tmpDir };
  }

  it('registers, logs in, enforces optional invite code, rejects bad password, and updates profile in SQLite', async () => {
    const { baseUrl } = await bootServer('CHENGDU2026');

    const cfg = (await (await fetch(`${baseUrl}/api/auth/config`)).json()) as {
      inviteRequired: boolean;
    };
    expect(cfg.inviteRequired).toBe(true);

    // Wrong invite code blocked
    const badInvite = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'wang_erwa',
        password: 'password123',
        displayName: '王二娃',
        gender: 'male',
        outfitColor: 'brick',
        inviteCode: 'WRONG',
      }),
    });
    expect(badInvite.status).toBe(403);

    // Valid registration
    const reg = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'wang_erwa',
        password: 'password123',
        displayName: '王二娃',
        gender: 'male',
        outfitColor: 'brick',
        inviteCode: 'CHENGDU2026',
      }),
    });
    expect(reg.status).toBe(201);
    const regBody = (await reg.json()) as { ok: boolean; token: string; account: { displayName: string; outfitColor: string } };
    expect(regBody.ok).toBe(true);
    expect(regBody.account.displayName).toBe('王二娃');
    expect(regBody.account.outfitColor).toBe('brick');

    // Duplicate username rejected
    const dup = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'WANG_ERWA',
        password: 'password123',
        displayName: '重复娃',
        gender: 'male',
        inviteCode: 'CHENGDU2026',
      }),
    });
    expect(dup.status).toBe(400);

    // Bad password rejected
    const badLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'wang_erwa', password: 'wrong' }),
    });
    expect(badLogin.status).toBe(401);

    // Profile update persisted
    const patch = await fetch(`${baseUrl}/api/auth/profile`, {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${regBody.token}`,
      },
      body: JSON.stringify({ displayName: '王老板', outfitColor: 'navy' }),
    });
    expect(patch.status).toBe(200);
    const me = (await (
      await fetch(`${baseUrl}/api/auth/me`, {
        headers: { authorization: `Bearer ${regBody.token}` },
      })
    ).json()) as { account: { displayName: string; outfitColor: string } };
    expect(me.account.displayName).toBe('王老板');
    expect(me.account.outfitColor).toBe('navy');
  });

  it('enforces single active session, authoritative seat locks, nearby vs whisper chat privacy, and position resume', async () => {
    const { baseUrl } = await bootServer();

    const register = async (username: string, displayName: string) => {
      const res = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username, password: 'secret', displayName, gender: 'male', outfitColor: 'olive' }),
      });
      return (await res.json()) as { token: string; account: { id: string } };
    };

    const a = await register('zhang_嬢嬢', '张嬢嬢');
    const b = await register('li_daye', '李大爷');
    const c = await register('wang_erwa2', '王二娃');

    const mapRes = await (await fetch(`${baseUrl}/api/map`)).json();
    const benchSlot = deriveInteractionSlots(mapRes).find(
      (s) => s.sourceId === 'prop_bench_plaza_1',
    )!;

    const sockA = ioc(baseUrl, { auth: { token: a.token }, transports: ['websocket'] });
    const sockB = ioc(baseUrl, { auth: { token: b.token }, transports: ['websocket'] });
    const sockC = ioc(baseUrl, { auth: { token: c.token }, transports: ['websocket'] });
    cleanups.push(async () => {
      sockA.disconnect();
      sockB.disconnect();
      sockC.disconnect();
    });

    await Promise.all([
      waitEvent(sockA, 'world:init'),
      waitEvent(sockB, 'world:init'),
      waitEvent(sockC, 'world:init'),
    ]);

    // Move all three players next to the north plaza bench
    for (const [sock, dx] of [
      [sockA, 0],
      [sockB, 12],
      [sockC, 24],
    ] as const) {
      sock.emit('player:move', {
        x: benchSlot.x + dx,
        y: benchSlot.y + 12,
        floor: 1,
        yawRad: 0,
        moving: false,
        sprinting: false,
        teleport: true,
      });
    }

    // Player A sits on benchSlot -> succeeds
    const sitA = await new Promise<{ ok: boolean }>((resolve) =>
      sockA.emit('interact:sit', { slotId: benchSlot.id }, resolve),
    );
    expect(sitA.ok).toBe(true);

    // Player B tries to sit on the SAME occupied slot -> rejected by server lock
    const sitB = await new Promise<{ ok: boolean; error?: string }>((resolve) =>
      sockB.emit('interact:sit', { slotId: benchSlot.id }, resolve),
    );
    expect(sitB.ok).toBe(false);
    expect(sitB.error).toContain('有人坐');

    // Player A stands up -> Player B can now take the seat
    await new Promise((resolve) => sockA.emit('interact:stand', resolve));
    const sitB2 = await new Promise<{ ok: boolean }>((resolve) =>
      sockB.emit('interact:sit', { slotId: benchSlot.id }, resolve),
    );
    expect(sitB2.ok).toBe(true);

    // Nearby loud chat reaches close players B and C
    const msgPromise = waitEvent<ChatMessage>(sockB, 'chat:message');
    await new Promise((resolve) =>
      sockA.emit('chat:send', { channel: 'nearby', content: '茶馆巴适得板！' }, resolve),
    );
    const received = await msgPromise;
    expect(received.content).toBe('茶馆巴适得板！');
    expect(received.channel).toBe('nearby');
    expect(received.displayName).toBe('张嬢嬢');

    // Whisper to B reaches ONLY A & B, NEVER bystander C standing right beside them
    let cHeardWhisper = false;
    const onCWhisper = (m: ChatMessage) => {
      if (m.content === '只给你一个人说') cHeardWhisper = true;
    };
    sockC.on('chat:message', onCWhisper);
    const whisperPromise = new Promise<ChatMessage>((resolve, reject) => {
      const timer = setTimeout(() => {
        sockB.off('chat:message', onMsg);
        reject(new Error('Timeout waiting for whisper chat:message'));
      }, 4000);
      const onMsg = (m: ChatMessage) => {
        if (m.content === '只给你一个人说') {
          clearTimeout(timer);
          sockB.off('chat:message', onMsg);
          resolve(m);
        }
      };
      sockB.on('chat:message', onMsg);
    });
    const whisperAck = await new Promise<{ ok: boolean }>((resolve) =>
      sockA.emit(
        'chat:send',
        { channel: 'whisper', targetId: b.account.id, content: '只给你一个人说' },
        resolve,
      ),
    );
    expect(whisperAck.ok).toBe(true);
    const whisperMsg = await whisperPromise;
    expect(whisperMsg.channel).toBe('whisper');
    expect(whisperMsg.targetId).toBe(b.account.id);
    await new Promise((r) => setTimeout(r, 60));
    sockC.off('chat:message', onCWhisper);
    expect(cHeardWhisper).toBe(false);

    // Move Player B far away (> 480px) -> neither nearby nor whisper reaches B (no global 'all' broadcast)
    sockB.emit('player:move', {
      x: 500,
      y: 500,
      floor: 1,
      yawRad: 0,
      moving: false,
      sprinting: false,
      teleport: true,
    });
    await new Promise((r) => setTimeout(r, 40));
    const farWhisperAck = await new Promise<{ ok: boolean; error?: string }>((resolve) =>
      sockA.emit(
        'chat:send',
        { channel: 'whisper', targetId: b.account.id, content: '隔太远听不到' },
        resolve,
      ),
    );
    expect(farWhisperAck.ok).toBe(false);

    let bGotFarMessage = false;
    const onFar = (m: ChatMessage) => {
      if (m.content === '大声喊话' || m.content === '旧全街尝试') bGotFarMessage = true;
    };
    sockB.on('chat:message', onFar);
    await new Promise((resolve) =>
      sockA.emit('chat:send', { channel: 'nearby', content: '大声喊话' }, resolve),
    );
    await new Promise((resolve) =>
      sockA.emit('chat:send', { channel: 'all', content: '旧全街尝试' }, resolve),
    );
    await new Promise((r) => setTimeout(r, 60));
    sockB.off('chat:message', onFar);
    expect(bGotFarMessage).toBe(false);

    // Single-session enforcement: opening a second connection for A kicks the first socket
    const kickedPromise = waitEvent<{ reason: string }>(sockA, 'session:kicked');
    const sockA2 = ioc(baseUrl, { auth: { token: a.token }, transports: ['websocket'] });
    cleanups.push(async () => {
      sockA2.disconnect();
    });
    const [kicked, init2] = await Promise.all([
      kickedPromise,
      waitEvent<{ recentChat?: unknown; self: { x: number; y: number } }>(sockA2, 'world:init'),
    ]);
    expect(kicked.reason).toContain('别处登录');
    // No global street chat history replayed on login
    expect(init2.recentChat).toBeUndefined();

    // Position saved on disconnect & restored on next login
    sockA2.emit('player:move', {
      x: 1500,
      y: 1400,
      floor: 1,
      yawRad: 0,
      moving: false,
      sprinting: false,
      teleport: true,
    });
    await new Promise((r) => setTimeout(r, 40));
    sockA2.disconnect();
    await new Promise((r) => setTimeout(r, 80));

    const meAfter = (await (
      await fetch(`${baseUrl}/api/auth/me`, {
        headers: { authorization: `Bearer ${a.token}` },
      })
    ).json()) as { account: { lastX: number; lastY: number } };
    expect(meAfter.account.lastX).toBe(1500);
    expect(meAfter.account.lastY).toBe(1400);
  });
});
