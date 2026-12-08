import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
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
    body: JSON.stringify({ username, password: 'secret', displayName }),
  });
  const body = (await res.json()) as { ok: boolean; token: string; account: { id: string; displayName: string } };
  expect(body.ok).toBe(true);
  return body;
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
    expect(pub.memberIds.length).toBe(10);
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
});
