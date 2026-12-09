import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { io as ioc, type Socket } from 'socket.io-client';
import {
  MAX_CUSTOM_GROUPS_PER_ACCOUNT,
  PUBLIC_GROUP_ID,
  extractFirstHttpUrl,
} from '@aitown/shared';
import { createTownServer } from '../app.js';
import { extractReadableTextFromHtml, isBlockedIpAddress } from '../urlReader.js';

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop()!;
    await fn();
  }
});

async function startTestServer(options?: {
  llmHandler?: (body: { messages: Array<{ role: string; content: string }> }) => string;
  urlReader?: (url: string) => Promise<
    | { ok: true; url: string; finalUrl: string; host: string; title: string; excerpt: string }
    | { ok: false; url: string; reason: string }
  >;
}) {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aitown-phone-'));
  let mockLlmServer: http.Server | null = null;
  let llmBaseUrl: string | undefined;

  if (options?.llmHandler) {
    mockLlmServer = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (chunk) => {
        raw += String(chunk);
      });
      req.on('end', () => {
        const parsed = JSON.parse(raw) as { messages: Array<{ role: string; content: string }> };
        const content = options.llmHandler!(parsed);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            choices: [{ message: { content } }],
          }),
        );
      });
    });
    await new Promise<void>((resolve) => mockLlmServer!.listen(0, '127.0.0.1', () => resolve()));
    const addr = mockLlmServer.address() as { port: number };
    llmBaseUrl = `http://127.0.0.1:${addr.port}/v1`;
  }

  const srv = await createTownServer({
    dataDir: tmpDir,
    disableResidentTimers: true,
    phoneTypingDelayMs: 0,
    urlReader: options?.urlReader,
    llmConfig: llmBaseUrl
      ? { baseUrl: llmBaseUrl, apiKey: 'test-key', model: 'mock-flash' }
      : undefined,
  });

  await new Promise<void>((resolve) => srv.httpServer.listen(0, '127.0.0.1', () => resolve()));
  const { port } = srv.httpServer.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${port}`;

  cleanups.push(async () => {
    await srv.close();
    if (mockLlmServer) {
      await new Promise<void>((resolve) => mockLlmServer!.close(() => resolve()));
    }
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  return { srv, baseUrl };
}

async function registerUser(baseUrl: string, username: string, displayName: string) {
  const res = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password: 'secret', displayName, gender: 'male' }),
  });
  const body = (await res.json()) as { ok: boolean; token: string; account: { id: string; displayName: string } };
  expect(body.ok).toBe(true);
  return body;
}

function waitEvent<T>(socket: Socket, event: string, timeoutMs = 4000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout waiting for ${event}`)), timeoutMs);
    socket.once(event, (payload: T) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });
}

function waitEventWhere<T>(
  socket: Socket,
  event: string,
  predicate: (payload: T) => boolean,
  timeoutMs = 4000,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout waiting for ${event}`)), timeoutMs);
    const handler = (payload: T) => {
      if (!predicate(payload)) return;
      clearTimeout(timer);
      socket.off(event, handler);
      resolve(payload);
    };
    socket.on(event, handler);
  });
}

describe('Town Phone: URL safety, group caps, isolation, StreetFeed & live URL reading', () => {
  it('validates SSRF IP blocking, URL extraction, and HTML readable text cleanup', () => {
    expect(isBlockedIpAddress('127.0.0.1')).toBe(true);
    expect(isBlockedIpAddress('10.20.30.40')).toBe(true);
    expect(isBlockedIpAddress('192.168.1.5')).toBe(true);
    expect(isBlockedIpAddress('169.254.169.254')).toBe(true);
    expect(isBlockedIpAddress('::1')).toBe(true);
    expect(isBlockedIpAddress('::ffff:127.0.0.1')).toBe(true);
    expect(isBlockedIpAddress('93.184.216.34')).toBe(false);

    expect(extractFirstHttpUrl('小陈帮我看看 https://example.com/news?a=1，谢了！')).toBe(
      'https://example.com/news?a=1',
    );
    expect(extractFirstHttpUrl('没有链接的普通消息')).toBeNull();

    const parsed = extractReadableTextFromHtml(`
      <html>
        <head><title>成都新地铁开通 &amp; 指南</title><style>.x{color:red}</style></head>
        <body>
          <nav>导航菜单</nav>
          <main>
            <h1>成都地铁新线今日试运营</h1>
            <p>串联高新区与老城区，全程约35分钟。</p>
            <script>console.log('ignored')</script>
          </main>
        </body>
      </html>
    `);
    expect(parsed.title).toBe('成都新地铁开通 & 指南');
    expect(parsed.excerpt).toContain('串联高新区与老城区');
    expect(parsed.excerpt).not.toContain('ignored');
    expect(parsed.excerpt).not.toContain('导航菜单');
  });

  it('enforces max 3 custom groups, blocks child res_lele, and isolates threads per player account', async () => {
    const { baseUrl } = await startTestServer();
    const alice = await registerUser(baseUrl, 'alice', '阿丽');
    const bob = await registerUser(baseUrl, 'bob', '阿博');

    // Initial threads include official group excluding no-phone child res_lele
    const initRes = await fetch(`${baseUrl}/api/phone/threads`, {
      headers: { authorization: `Bearer ${alice.token}` },
    });
    const initBody = (await initRes.json()) as {
      ok: boolean;
      threads: Array<{ id: string; memberIds: string[] }>;
      streetFeed: Array<{ category: string }>;
    };
    expect(initBody.ok).toBe(true);
    const pub = initBody.threads.find((t) => t.id === PUBLIC_GROUP_ID)!;
    expect(pub).toBeTruthy();
    expect(pub.memberIds).not.toContain('res_lele');
    expect(pub.memberIds).toContain('res_lu_fei');
    expect(pub.memberIds.length).toBe(19);
    expect(initBody.streetFeed.length).toBeGreaterThanOrEqual(1);

    // Child res_lele cannot be DMed
    const leleDm = await fetch(`${baseUrl}/api/phone/dm`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${alice.token}`,
      },
      body: JSON.stringify({ residentId: 'res_lele' }),
    });
    expect(leleDm.status).toBe(400);

    // Create up to MAX_CUSTOM_GROUPS_PER_ACCOUNT (3) custom groups; 4th is rejected
    const createdIds: string[] = [];
    for (let i = 1; i <= MAX_CUSTOM_GROUPS_PER_ACCOUNT; i++) {
      const r = await fetch(`${baseUrl}/api/phone/groups`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${alice.token}`,
        },
        body: JSON.stringify({
          title: `摸鱼群${i}`,
          memberIds: ['res_chen_hao', 'res_wang_laoban', 'res_lele'],
        }),
      });
      expect(r.status).toBe(201);
      const b = (await r.json()) as { thread: { id: string; memberIds: string[] } };
      expect(b.thread.memberIds).toEqual(['res_chen_hao', 'res_wang_laoban']);
      createdIds.push(b.thread.id);
    }

    const fourth = await fetch(`${baseUrl}/api/phone/groups`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${alice.token}`,
      },
      body: JSON.stringify({ title: '第四个群', memberIds: ['res_wang_laoban'] }),
    });
    expect(fourth.status).toBe(400);

    // Bob cannot read, rename, or delete Alice's custom group
    const bobRead = await fetch(`${baseUrl}/api/phone/threads/${createdIds[0]}/messages`, {
      headers: { authorization: `Bearer ${bob.token}` },
    });
    expect(bobRead.status).toBe(404);

    const bobPatch = await fetch(`${baseUrl}/api/phone/groups/${createdIds[0]}`, {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${bob.token}`,
      },
      body: JSON.stringify({ title: '抢群' }),
    });
    expect(bobPatch.status).toBe(400);

    // Alice can rename and delete her custom group, freeing a slot
    const rename = await fetch(`${baseUrl}/api/phone/groups/${createdIds[0]}`, {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${alice.token}`,
      },
      body: JSON.stringify({ title: '幸福巷铁三角', memberIds: ['res_chen_hao', 'res_li_daifu'] }),
    });
    expect(rename.status).toBe(200);
    const renameBody = (await rename.json()) as { thread: { title: string; memberIds: string[] } };
    expect(renameBody.thread.title).toBe('幸福巷铁三角');
    expect(renameBody.thread.memberIds).toEqual(['res_chen_hao', 'res_li_daifu']);

    const del = await fetch(`${baseUrl}/api/phone/groups/${createdIds[0]}`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${alice.token}` },
    });
    expect(del.status).toBe(200);
  });

  it('broadcasts 0-token StreetFeed + custom-group private vent, reads URLs once via resident brain, and resolves 3D obsession online', async () => {
    const promptsReceived: string[] = [];
    let urlFetchCount = 0;

    const { srv, baseUrl } = await startTestServer({
      urlReader: async (url) => {
        urlFetchCount += 1;
        return {
          ok: true,
          url,
          finalUrl: url,
          host: 'docs.example.com',
          title: 'Vitest 3 极速单测指南',
          excerpt: 'Vitest 3 支持原生 ESM 与极速增量测试，配置简洁且零打包开销。',
        };
      },
      llmHandler: ({ messages }) => {
        const userText = messages.find((m) => m.role === 'user')?.content ?? '';
        promptsReceived.push(userText);
        if (userText.includes('Vitest 3 极速单测指南')) {
          return JSON.stringify({
            speech: '我点开看了哈，讲的是 Vitest 3 跑原生 ESM 单测贼快，配置也简单。',
            privateNote: '帮阿丽看技术文档',
            memorySummary: '在微聊里帮阿丽看了 Vitest 3 文档并总结要点',
            importance: 7,
            affinityDelta: 3,
            faceDelta: 1,
          });
        }
        return JSON.stringify({
          speech: '哈哈听你这么一劝舒服多了，不跟老板置气了，喝完这口茶我就回公司！',
          privateNote: '阿丽在微聊里安慰我',
          memorySummary: '阿丽在微聊里把我劝通了，决定回数码大厦',
          importance: 8,
          affinityDelta: 5,
          faceDelta: 2,
          moodShift: 'happy',
          resolveObsession: true,
        });
      },
    });

    const alice = await registerUser(baseUrl, 'alice_url', '阿丽');

    // Create a custom group containing Xiao Chen & Boss Wang
    const grp = srv.db.createCustomGroup(alice.account.id, '程序员摸鱼群', [
      'res_chen_hao',
      'res_wang_laoban',
    ]);

    // Trigger Xiao Chen's life twist (0 token) -> public group + street_feed + custom group private vent!
    srv.realtime.residents.triggerLifeEvent('evt_chen_boss_scold');

    const pubMsgs = srv.db.getPhoneMessages(PUBLIC_GROUP_ID, 20);
    expect(pubMsgs.some((m) => m.content.includes('小陈') && m.landmarkId === 'lm_teahouse_mj1')).toBe(
      true,
    );
    const grpMsgs = srv.db.getPhoneMessages(grp.id, 20);
    expect(grpMsgs.some((m) => m.senderId === 'res_chen_hao' && m.content.includes('请半天年假'))).toBe(
      true,
    );
    expect(srv.db.getRecentStreetFeed(10).some((f) => f.category === 'life_event')).toBe(true);

    // Send a real URL in DM to Xiao Chen -> fetched ONCE, summarized in prompt, saved in resident memory!
    const dm = srv.db.ensureDmThread(alice.account.id, 'res_chen_hao');
    const urlSend = srv.realtime.residents.handlePhoneSendMessage({
      accountId: alice.account.id,
      displayName: alice.account.displayName,
      threadId: dm.id,
      content: '小陈帮我看看这个链接讲的啥 https://docs.example.com/vitest3',
    });
    expect(urlSend.ok).toBe(true);
    const urlReplies = await urlSend.repliesDone!;
    expect(urlFetchCount).toBe(1);
    expect(urlReplies).toHaveLength(1);
    expect(urlReplies[0].content).toContain('Vitest 3');
    expect(promptsReceived[0]).toContain('Vitest 3 支持原生 ESM');

    // Memory persisted into Xiao Chen's isolated SQLite DB
    const chenMem = srv.realtime.residents.getMemoryStore('res_chen_hao')!;
    const memHits = chenMem.retrieve('Vitest', alice.account.id, 5);
    expect(memHits.some((m) => m.summary.includes('Vitest'))).toBe(true);

    // Comfort Xiao Chen in the custom group via explicit @mention -> resolves 3D obsession & posts resolved ripple!
    const comfortSend = srv.realtime.residents.handlePhoneSendMessage({
      accountId: alice.account.id,
      displayName: alice.account.displayName,
      threadId: grp.id,
      content: '@小陈 别跟老板置气了，早点想开点嘛！',
    });
    expect(comfortSend.ok).toBe(true);
    const comfortReplies = await comfortSend.repliesDone!;
    expect(comfortReplies).toHaveLength(1);
    expect(comfortReplies[0].senderId).toBe('res_chen_hao');

    const lifeAfter = chenMem.getLifeState(Date.now(), 1, 600);
    expect(lifeAfter.obsession).toBeNull();
    expect(lifeAfter.overrideLandmarkId).toBeNull();
    expect(lifeAfter.mood).toBe('happy');
    expect(srv.db.getRecentStreetFeed(10).some((f) => f.category === 'resolved')).toBe(true);
  });

  it('supports pure-human groups, player 1v1 DMs, joined_at history isolation and permissions', async () => {
    const { srv, baseUrl } = await startTestServer();
    const alice = await registerUser(baseUrl, 'alice_h', '阿丽');
    const bob = await registerUser(baseUrl, 'bob_h', '阿博');

    // Pure-human group: 0 NPCs allowed
    const pureRes = await fetch(`${baseUrl}/api/phone/groups`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${alice.token}`,
      },
      body: JSON.stringify({ title: '真人小群', memberIds: [], playerMemberIds: [bob.account.id] }),
    });
    expect(pureRes.status).toBe(201);
    const pure = (await pureRes.json()) as {
      thread: { id: string; memberIds: string[]; playerMemberIds: string[] };
    };
    expect(pure.thread.memberIds).toEqual([]);
    expect(pure.thread.playerMemberIds).toContain(bob.account.id);

    // Pure-human group never triggers NPCs / LLM, even with a URL
    const pureSend = srv.realtime.residents.handlePhoneSendMessage({
      accountId: alice.account.id,
      displayName: alice.account.displayName,
      threadId: pure.thread.id,
      content: '看下这个 https://example.com/x',
    });
    expect(pureSend.ok).toBe(true);
    expect(await pureSend.repliesDone!).toEqual([]);

    // Player 1v1 DM: both directions hit the same normalized thread id
    const a2b = srv.db.ensurePlayerDmThread(alice.account.id, bob.account.id);
    const b2a = srv.db.ensurePlayerDmThread(bob.account.id, alice.account.id);
    expect(a2b.id).toBe(b2a.id);
    expect(a2b.title).toBe('阿博');
    expect(b2a.title).toBe('阿丽');
    expect(() => srv.db.ensurePlayerDmThread(alice.account.id, alice.account.id)).toThrow();

    const dmSend = srv.realtime.residents.handlePhoneSendMessage({
      accountId: alice.account.id,
      displayName: alice.account.displayName,
      threadId: a2b.id,
      content: '在不在',
    });
    expect(await dmSend.repliesDone!).toEqual([]);

    // joined_at isolation: Bob only sees messages after being pulled in
    const grp = srv.db.createCustomGroup(alice.account.id, '混合群', ['res_chen_hao']);
    srv.realtime.residents.handlePhoneSendMessage({
      accountId: alice.account.id,
      displayName: alice.account.displayName,
      threadId: grp.id,
      content: '入群前的消息',
    });
    srv.db.updateCustomGroup(alice.account.id, grp.id, { playerMemberIds: [bob.account.id] });
    srv.realtime.residents.handlePhoneSendMessage({
      accountId: alice.account.id,
      displayName: alice.account.displayName,
      threadId: grp.id,
      content: '入群后的消息',
    });
    const bobMsgs = srv.db.getPhoneMessagesForAccount(bob.account.id, grp.id, 100);
    expect(bobMsgs.some((m) => m.content === '入群前的消息')).toBe(false);
    expect(bobMsgs.some((m) => m.content === '入群后的消息')).toBe(true);

    // Non-owner cannot patch/delete; owner cannot leave; member can leave
    const bobPatch = await fetch(`${baseUrl}/api/phone/groups/${grp.id}`, {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${bob.token}`,
      },
      body: JSON.stringify({ title: '抢群' }),
    });
    expect(bobPatch.status).toBe(400);

    const bobDelete = await fetch(`${baseUrl}/api/phone/groups/${grp.id}`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${bob.token}` },
    });
    expect(bobDelete.status).toBe(404);

    const ownerLeave = await fetch(`${baseUrl}/api/phone/groups/${grp.id}/leave`, {
      method: 'POST',
      headers: { authorization: `Bearer ${alice.token}` },
    });
    expect(ownerLeave.status).toBe(400);

    const bobLeave = await fetch(`${baseUrl}/api/phone/groups/${grp.id}/leave`, {
      method: 'POST',
      headers: { authorization: `Bearer ${bob.token}` },
    });
    expect(bobLeave.status).toBe(200);
    expect(srv.db.getPhoneThreadForAccount(bob.account.id, grp.id)).toBeNull();
    expect(
      srv.db.getPhoneMessages(grp.id, 50).some((m) => m.content.includes('退出了群聊')),
    ).toBe(true);

    // Pulled-in groups do not consume Bob's own 3-group quota
    for (let i = 1; i <= MAX_CUSTOM_GROUPS_PER_ACCOUNT; i++) {
      expect(() =>
        srv.db.createCustomGroup(bob.account.id, `阿博群${i}`, ['res_wang_laoban']),
      ).not.toThrow();
    }
    expect(() => srv.db.createCustomGroup(bob.account.id, '第四个', ['res_wang_laoban'])).toThrow();
  });

  it('persists offline unread watermarks and exposes no online state or coordinates', async () => {
    const { srv, baseUrl } = await startTestServer();
    const alice = await registerUser(baseUrl, 'alice_u', '阿丽');
    const bob = await registerUser(baseUrl, 'bob_u', '阿博');

    const grp = srv.db.createCustomGroup(alice.account.id, '红点群', ['res_chen_hao'], [
      bob.account.id,
    ]);
    const dm = srv.db.ensurePlayerDmThread(alice.account.id, bob.account.id);

    srv.realtime.residents.handlePhoneSendMessage({
      accountId: alice.account.id,
      displayName: alice.account.displayName,
      threadId: grp.id,
      content: '群里的悄悄话',
    });
    srv.realtime.residents.handlePhoneSendMessage({
      accountId: alice.account.id,
      displayName: alice.account.displayName,
      threadId: dm.id,
      content: '私聊悄悄话',
    });

    const bobThreads = srv.db.listPhoneThreadsForAccount(bob.account.id);
    const bobGrp = bobThreads.find((t) => t.id === grp.id)!;
    const bobDm = bobThreads.find((t) => t.id === dm.id)!;
    expect(bobGrp.unreadCount).toBeGreaterThanOrEqual(1);
    expect(bobDm.unreadCount).toBe(1);
    // Sender never sees their own message as unread
    expect(srv.db.listPhoneThreadsForAccount(alice.account.id).find((t) => t.id === dm.id)!.unreadCount).toBe(0);

    // Reporting read zeroes the badge; the watermark only moves forward
    const readRes = await fetch(`${baseUrl}/api/phone/threads/${dm.id}/read`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${bob.token}`,
      },
      body: JSON.stringify({}),
    });
    expect(readRes.status).toBe(200);
    const afterRead = srv.db.listPhoneThreadsForAccount(bob.account.id).find((t) => t.id === dm.id)!;
    expect(afterRead.unreadCount).toBe(0);
    srv.db.markPhoneThreadRead(bob.account.id, dm.id, 0);
    expect(
      srv.db.listPhoneThreadsForAccount(bob.account.id).find((t) => t.id === dm.id)!.unreadCount,
    ).toBe(0);

    // Privacy boundary: contacts carry only id / displayName / outfitColor
    const threadsRes = await fetch(`${baseUrl}/api/phone/threads`, {
      headers: { authorization: `Bearer ${alice.token}` },
});
    const threadsBody = (await threadsRes.json()) as {
      contacts: Array<Record<string, unknown>>;
    };
    expect(threadsBody.contacts.length).toBe(1);
    expect(Object.keys(threadsBody.contacts[0]).sort()).toEqual([
      'accountId',
      'displayName',
      'outfitColor',
    ]);
    const bobThreadJson = JSON.stringify(bobThreads);
    expect(bobThreadJson).not.toContain('online');
    expect(bobThreadJson).not.toContain('position');
    expect(bobThreadJson).not.toContain('password');
  });

  it('keeps NPCs from butting in on @human messages and queues concurrent @resident messages', async () => {
    let llmCalls = 0;
    const { srv, baseUrl } = await startTestServer({
      llmHandler: () => {
        llmCalls += 1;
        return JSON.stringify({
          speech: '收到！',
          privateNote: '',
          memorySummary: '回了一句',
          importance: 5,
          affinityDelta: 1,
          faceDelta: 0,
        });
      },
    });
    const alice = await registerUser(baseUrl, 'alice_r', '阿丽');
    const bob = await registerUser(baseUrl, 'bob_r', '阿博');
    const grp = srv.db.createCustomGroup(
      alice.account.id,
      '路由群',
      ['res_chen_hao', 'res_wang_laoban'],
      [bob.account.id],
    );

    // Explicit @human (even with a URL) -> NPCs stay silent
    const humanSend = srv.realtime.residents.handlePhoneSendMessage({
      accountId: alice.account.id,
      displayName: alice.account.displayName,
      threadId: grp.id,
      content: '@阿博 帮我看下 https://example.com/news',
    });
    expect(await humanSend.repliesDone!).toEqual([]);
    expect(llmCalls).toBe(0);

    // Explicit @resident -> guaranteed reply
    const resSend = srv.realtime.residents.handlePhoneSendMessage({
      accountId: alice.account.id,
      displayName: alice.account.displayName,
      threadId: grp.id,
      content: '@小陈 在不在',
    });
    const replies = await resSend.repliesDone!;
    expect(replies).toHaveLength(1);
    expect(replies[0].senderId).toBe('res_chen_hao');

    // Concurrent @resident while a reply burst is in flight must not be dropped
    const before = srv.db.getPhoneMessages(grp.id, 50).length;
    const first = srv.realtime.residents.handlePhoneSendMessage({
      accountId: alice.account.id,
      displayName: alice.account.displayName,
      threadId: grp.id,
      content: '@小陈 第一句',
    });
    const second = srv.realtime.residents.handlePhoneSendMessage({
      accountId: bob.account.id,
      displayName: bob.account.displayName,
      threadId: grp.id,
      content: '@小陈 第二句',
    });
    expect(second.ok).toBe(true);
    await first.repliesDone!;
    await new Promise((r) => setTimeout(r, 50));
    const after = srv.db.getPhoneMessages(grp.id, 50);
    expect(after.length).toBeGreaterThan(before + 1);
    expect(after.some((m) => m.content === '@小陈 第二句')).toBe(true);
    expect(after.filter((m) => m.senderId === 'res_chen_hao').length).toBeGreaterThanOrEqual(2);
  });

  it('multicasts pull / kick / disband / private vents to the other online humans', async () => {
    const { srv, baseUrl } = await startTestServer();
    const alice = await registerUser(baseUrl, 'alice_s', '阿丽');
    const bob = await registerUser(baseUrl, 'bob_s', '阿博');
    const carol = await registerUser(baseUrl, 'carol_s', '阿嘉');

    const sockA = ioc(baseUrl, { auth: { token: alice.token }, transports: ['websocket'] });
    const sockB = ioc(baseUrl, { auth: { token: bob.token }, transports: ['websocket'] });
    cleanups.push(async () => {
      sockA.disconnect();
      sockB.disconnect();
    });
    await Promise.all([waitEvent(sockA, 'world:init'), waitEvent(sockB, 'world:init')]);

    // Alice creates a group and pulls Bob in -> Bob gets a viewer-aware upsert
    const upsertB = waitEvent<{ id: string; title: string; playerMemberIds: string[] }>(
      sockB,
      'phone:thread:upsert',
    );
    const grp = srv.db.createCustomGroup(alice.account.id, '多播群', ['res_chen_hao'], [
      bob.account.id,
    ]);
    srv.realtime.upsertThread(grp.id, grp.playerMemberIds);
    const pushed = await upsertB;
    expect(pushed.id).toBe(grp.id);
    expect(pushed.playerMemberIds).toContain(bob.account.id);

    // A private vent from a resident reaches Bob, not just the group owner
    const ventB = waitEventWhere<{ threadId: string; senderId: string }>(
      sockB,
      'phone:message',
      (m) => m.threadId === grp.id,
    );
    srv.realtime.residents.triggerLifeEvent('evt_chen_boss_scold');
    const vent = await ventB;
    expect(vent.threadId).toBe(grp.id);
    expect(vent.senderId).toBe('res_chen_hao');

    // Kicking Bob pushes phone:thread:removed with reason 'kicked'
    const kickedB = waitEvent<{ threadId: string; reason: string }>(
      sockB,
      'phone:thread:removed',
    );
    srv.realtime.removeThread([bob.account.id], {
      threadId: grp.id,
      title: grp.title,
      reason: 'kicked',
    });
    const kicked = await kickedB;
    expect(kicked.reason).toBe('kicked');

    // Disbanding notifies every non-owner member
    const grp2 = srv.db.createCustomGroup(alice.account.id, '解散群', ['res_chen_hao'], [
      bob.account.id,
      carol.account.id,
    ]);
    const disbandB = waitEvent<{ threadId: string; reason: string }>(
      sockB,
      'phone:thread:removed',
    );
    srv.realtime.removeThread([bob.account.id, carol.account.id], {
      threadId: grp2.id,
      title: grp2.title,
      reason: 'disbanded',
    });
    const disbanded = await disbandB;
    expect(disbanded.threadId).toBe(grp2.id);
    expect(disbanded.reason).toBe('disbanded');

    // A player message in a group is multicast to the other member
    const msgB = waitEventWhere<{ threadId: string; content: string; senderId: string }>(
      sockB,
      'phone:message',
      (m) => m.threadId === grp3.id,
    );
    const grp3 = srv.db.createCustomGroup(alice.account.id, '多播群3', [], [bob.account.id]);
    srv.realtime.residents.handlePhoneSendMessage({
      accountId: alice.account.id,
      displayName: alice.account.displayName,
      threadId: grp3.id,
      content: '只给群里的真人看',
    });
    const got = await msgB;
    expect(got.threadId).toBe(grp3.id);
    expect(got.senderId).toBe(alice.account.id);
  });

  it('pushes both own message and NPC reply in real time over Socket.io in 1v1 NPC DM', async () => {
    const { baseUrl } = await startTestServer();
    const alice = await registerUser(baseUrl, 'alice_dm', '阿丽');

    const sockA = ioc(baseUrl, { auth: { token: alice.token }, transports: ['websocket'] });
    cleanups.push(async () => {
      sockA.disconnect();
    });
    await waitEvent(sockA, 'world:init');

    const dmRes = await fetch(`${baseUrl}/api/phone/dm`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${alice.token}`,
      },
      body: JSON.stringify({ residentId: 'res_zhang_niangniang' }),
    });
    const dmJson = (await dmRes.json()) as {
      ok: boolean;
      thread: { id: string; playerMemberIds: string[] };
    };
    expect(dmJson.ok).toBe(true);
    expect(dmJson.thread.playerMemberIds).toEqual([alice.account.id]);

    const echoPromise = waitEventWhere<{
      threadId: string;
      senderKind: string;
      senderId: string;
      content: string;
    }>(
      sockA,
      'phone:message',
      (m) => m.threadId === dmJson.thread.id && m.senderKind === 'player',
    );
    const replyPromise = waitEventWhere<{
      threadId: string;
      senderKind: string;
      senderId: string;
      content: string;
    }>(
      sockA,
      'phone:message',
      (m) => m.threadId === dmJson.thread.id && m.senderKind === 'resident',
    );

    const ack = await new Promise<{ ok: boolean; error?: string }>((resolve) => {
      sockA.emit('phone:send', { threadId: dmJson.thread.id, content: '张嬢嬢在不在' }, resolve);
    });
    expect(ack.ok).toBe(true);

    const [echo, reply] = await Promise.all([echoPromise, replyPromise]);
    expect(echo.senderId).toBe(alice.account.id);
    expect(echo.content).toBe('张嬢嬢在不在');
    expect(reply.senderId).toBe('res_zhang_niangniang');
    expect(reply.content.length).toBeGreaterThan(0);
  });

  it('sends 1-3 chunked bubbles in Town Phone from a single LLM call and runs active-only diverse proactive group topics', async () => {
    let llmCalls = 0;
    const { srv, baseUrl } = await startTestServer({
      llmHandler: (body) => {
        llmCalls += 1;
        const userMsg = body.messages[body.messages.length - 1]?.content ?? '';
        const isProactiveOpener = userMsg.includes('【微信群主动发话】');
        if (isProactiveOpener) {
          return JSON.stringify({
            bubbles: ['@阿丽 问个事儿，你们平时刷知乎还多不？', '感觉我最近老刷短剧停不下来哈哈'],
            memorySummary: '在群里聊了知乎和短剧',
          });
        }
        return JSON.stringify({
          bubbles: ['哈哈收到啦', '等我把手头这点活收尾', '晚上去小明火锅涮毛肚！'],
          speech: '哈哈收到啦 等我把手头这点活收尾 晚上去小明火锅涮毛肚！',
          affinityDelta: 1,
          faceDelta: 0,
          privateNote: '',
          memorySummary: '聊了晚上火锅',
        });
      },
    });

    const alice = await registerUser(baseUrl, 'chunk_alice', '阿丽');

    // Dormant (0 online humans): proactive group topic must NOT fire and must burn 0 LLM calls
    const dormantMsgs = await srv.realtime.residents.runProactiveGroupTopic(Date.now());
    expect(dormantMsgs).toHaveLength(0);
    expect(llmCalls).toBe(0);

    // 1. DM chunked multi-bubble reply from a SINGLE LLM call
    const dmRes = await fetch(`${baseUrl}/api/phone/dm`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${alice.token}`,
      },
      body: JSON.stringify({ residentId: 'res_chen_hao' }),
    });
    const dmThread = ((await dmRes.json()) as { thread: { id: string } }).thread;

    const sendRes = srv.realtime.residents.handlePhoneSendMessage({
      accountId: alice.account.id,
      displayName: alice.account.displayName,
      threadId: dmThread.id,
      content: '晚上有空没？',
    });
    expect(sendRes.ok).toBe(true);
    const dmReplies = await sendRes.repliesDone!;
    expect(dmReplies).toHaveLength(3);
    expect(dmReplies.map((m) => m.content)).toEqual([
      '哈哈收到啦',
      '等我把手头这点活收尾',
      '晚上去小明火锅涮毛肚！',
    ]);
    expect(llmCalls).toBe(1);

    // 2. Active online player: proactive group topic in official group with 1 starter + 1 bounded chime-in
    srv.realtime.residents.setOnlinePlayers([
      { accountId: alice.account.id, displayName: alice.account.displayName },
    ]);
    const proactiveMsgs = await srv.realtime.residents.runProactiveGroupTopic(Date.now(), {
      threadId: PUBLIC_GROUP_ID,
      force: true,
      mentionPlayer: true,
      replyCount: 1,
      starterResidentId: 'res_chen_hao',
    });
    expect(proactiveMsgs.length).toBeGreaterThanOrEqual(3);
    expect(proactiveMsgs[0].senderId).toBe('res_chen_hao');
    expect(proactiveMsgs[0].content).toContain('@阿丽');
    const uniqueSenders = new Set(proactiveMsgs.map((m) => m.senderId));
    expect(uniqueSenders.size).toBe(2);
  });
});
