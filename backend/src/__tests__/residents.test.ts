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
import { ResidentLlmClient } from '../llmClient.js';
import { ResidentTtsClient } from '../ttsClient.js';
import { ResidentMemoryStore, mentionsBeyondRetention } from '../residentMemory.js';
import { parseBingHtml, parseDuckDuckGoHtml } from '../webSearch.js';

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

    // 0 humans online -> dormant
    const initialClock = srv.realtime.residents.getClockState();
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
          gender: 'male',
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

    expect(init.residents).toHaveLength(12);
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

    // Register & connect a second bystander player standing right next to Zhang Niangniang
    const reg2 = (await (
      await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          username: 'bystander_li',
          password: 'password123',
          displayName: '旁听小李',
          gender: 'male',
          outfitColor: 'navy',
        }),
      })
    ).json()) as { token: string };
    const sock2 = ioc(baseUrl, { auth: { token: reg2.token }, transports: ['websocket'] });
    cleanups.push(async () => {
      sock2.disconnect();
    });
    await waitEvent(sock2, 'world:init');

    // Move both players next to Zhang Niangniang and have sock1 whisper to her
    const zhang = init.residents.find((r) => r.residentId === 'res_zhang_niangniang')!;
    for (const s of [sock, sock2]) {
      s.emit('player:move', {
        x: zhang.x,
        y: zhang.y + 18,
        floor: zhang.floor,
        yawRad: 0,
        moving: false,
        sprinting: false,
        teleport: true,
      });
    }
    await new Promise((r) => setTimeout(r, 40));

    const bystanderMessages: unknown[] = [];
    sock2.on('chat:message', (m) => bystanderMessages.push(m));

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
    await new Promise((r) => setTimeout(r, 60));
    // Whisper with a resident must NEVER be leaked to other nearby players
    expect(bystanderMessages).toHaveLength(0);

    // Autonomous NPC-to-NPC conversation must be persisted in both residents' backend memories
    // while emitting ZERO chat:message events to players
    const player1Messages: unknown[] = [];
    sock.on('chat:message', (m) => player1Messages.push(m));
    const partner = init.residents.find((r) => r.residentId !== zhang.residentId)!;
    const beforeZhang = srv.realtime.residents.getResidentDebug(zhang.residentId)!.memoryCount;
    const beforePartner = srv.realtime.residents.getResidentDebug(partner.residentId)!.memoryCount;

    let leakedNpcThinking = false;
    const onSnap = (snap: { residents?: Array<{ residentId: string; thinking: boolean }> }) => {
      if (
        snap.residents?.some(
          (r) =>
            (r.residentId === zhang.residentId || r.residentId === partner.residentId) &&
            r.thinking,
        )
      ) {
        leakedNpcThinking = true;
      }
    };
    sock.on('world:snapshot', onSnap);
    const ran = await srv.realtime.residents.runNpcEncounterBetween(
      zhang.residentId,
      partner.residentId,
    );
    expect(ran).toBe(true);
    await new Promise((r) => setTimeout(r, 60));
    sock.off('world:snapshot', onSnap);
    expect(leakedNpcThinking).toBe(false);
    expect(player1Messages).toHaveLength(0);
    expect(bystanderMessages).toHaveLength(0);
    expect(srv.realtime.residents.getResidentDebug(zhang.residentId)!.memoryCount).toBeGreaterThan(
      beforeZhang,
    );
    expect(srv.realtime.residents.getResidentDebug(partner.residentId)!.memoryCount).toBeGreaterThan(
      beforePartner,
    );

    // Localhost diagnostic endpoint can inspect Zhang Niangniang's isolated SQLite memory DB
    const debugRes = (await (
      await fetch(`${baseUrl}/api/residents/${zhang.residentId}/debug`)
    ).json()) as { ok: boolean; resident: { retentionDays: number; memoryCount: number } };
    expect(debugRes.ok).toBe(true);
    expect(debugRes.resident.retentionDays).toBe(10);
    expect(debugRes.resident.memoryCount).toBeGreaterThanOrEqual(2);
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

  it('supports runtime Sichuan TTS config GET/PUT, masking, SQLite persistence, and CosyVoice2 voice synthesis payload', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aitown-ttscfg-'));
    const srv = await createTownServer({
      dataDir: tmpDir,
      authSecret: 'm3-tts-config-test-secret-0123456789',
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

    // Default status: not ready until user provides SiliconFlow API key
    const st0 = (await (await fetch(`${baseUrl}/api/tts/status`)).json()) as { ready: boolean };
    expect(st0.ready).toBe(false);

    // Save SiliconFlow CosyVoice2 config
    const saved = (await (
      await fetch(`${baseUrl}/api/tts-config`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          enabled: true,
          baseUrl: 'https://api.siliconflow.cn/v1',
          apiKey: 'sk-sf-9876543210wxyz',
          model: 'FunAudioLLM/CosyVoice2-0.5B',
          dialectPrompt: '用四川话说这句话<|endofprompt|>',
          defaultVoice: '',
        }),
      })
    ).json()) as { ok: boolean; ready: boolean; apiKeyMasked: string; apiKey?: unknown };
    expect(saved.ok).toBe(true);
    expect(saved.ready).toBe(true);
    expect(saved.apiKeyMasked).toBe('sk-sf-••••wxyz');
    expect(saved.apiKey).toBeUndefined();

    // Public status now reports ready, and SQLite persisted it
    const st1 = (await (await fetch(`${baseUrl}/api/tts/status`)).json()) as { ready: boolean };
    expect(st1.ready).toBe(true);
    expect(srv.db.loadTtsConfig()?.model).toBe('FunAudioLLM/CosyVoice2-0.5B');

    // Verify 50+ residents use Sichuan dialect prefix while <50 residents synthesize plain Mandarin
    const seenInputs: string[] = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
      if (String(url).includes('/audio/speech')) {
        const payload = JSON.parse(String(init?.body ?? '{}')) as { input?: string };
        seenInputs.push(payload.input ?? '');
        return new Response(Buffer.alloc(128, 1), {
          status: 200,
          headers: { 'content-type': 'audio/mpeg' },
        });
      }
      return origFetch(url as RequestInfo | URL, init);
    }) as typeof fetch;
    cleanups.push(async () => {
      globalThis.fetch = origFetch;
    });

    const ttsClient = new ResidentTtsClient(srv.db.loadTtsConfig() ?? undefined);
    await ttsClient.synthesize({ residentId: 'res_zhang_niangniang', text: '今天鸡蛋划算得很' });
    await ttsClient.synthesize({ residentId: 'res_chen_hao', text: '刚把线上bug修完' });
    expect(seenInputs[0]).toBe('用四川话说这句话<|endofprompt|>今天鸡蛋划算得很');
    expect(seenInputs[1]).toBe('刚把线上bug修完');
  });

  it('sends disable-thinking parameters by default and falls back cleanly on strict 400 gateways', async () => {
    const seenBodies: Array<Record<string, unknown>> = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      seenBodies.push(body);
      if ('enable_thinking' in body) {
        return new Response(JSON.stringify({ error: 'unknown field' }), { status: 400 });
      }
      return new Response(
        JSON.stringify({ choices: [{ message: { content: '要得嘛！' } }] }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as typeof fetch;
    cleanups.push(async () => {
      globalThis.fetch = origFetch;
    });

    const client = new ResidentLlmClient({
      baseUrl: 'https://strict.example.com/v1',
      apiKey: 'sk-test',
      model: 'strict-model',
    });
    const res1 = await client.testConnection();
    expect(res1.ok).toBe(true);
    expect(res1.preview).toBe('要得嘛！');
    expect(seenBodies).toHaveLength(2);
    expect(seenBodies[0].thinking).toEqual({ type: 'disabled' });
    expect(seenBodies[0].enable_thinking).toBe(false);
    expect(seenBodies[0].reasoning_effort).toBe('none');
    expect('thinking' in seenBodies[1]).toBe(false);

    // Subsequent call remembers strict gateway and sends clean payload directly
    const res2 = await client.testConnection();
    expect(res2.ok).toBe(true);
    expect(seenBodies).toHaveLength(3);
    expect('thinking' in seenBodies[2]).toBe(false);
  });

  it('parses Bing CN & DuckDuckGo HTML snippets cleanly with HTML entity decoding', () => {
    const bingHtml = `
      <ul>
        <li class="b_algo"><h2><a href="#">成都今天天气&amp;预报</a></h2><div class="b_caption"><p>1天前&ensp;&#0183;&ensp;今日阴转多云 12℃~18℃</p></div></li>
        <li class="b_algo"><h2><a href="#">MCP 协议简介</a></h2><p>Model Context Protocol 开放标准</p></li>
      </ul>`;
    const bing = parseBingHtml(bingHtml, 4);
    expect(bing).toHaveLength(2);
    expect(bing[0].title).toBe('成都今天天气&预报');
    expect(bing[0].snippet).toContain('今日阴转多云 12℃~18℃');

    const ddgHtml = `
      <div>
        <a class="result__a">成都农商行大额存单</a>
        <a class="result__snippet">20万元起存，支持转让&amp;靠档规则</a>
      </div>`;
    const ddg = parseDuckDuckGoHtml(ddgHtml, 4);
    expect(ddg).toHaveLength(1);
    expect(ddg[0].title).toBe('成都农商行大额存单');
    expect(ddg[0].snippet).toContain('支持转让&靠档规则');
  });

  it('runs two-stage phone lookup with zero cache, persists learned fact, and blocks search for no_phone child', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aitown-lookup-'));
    const queriesSeen: string[] = [];
    let observedPhonePose = false;
    let llmStage = 0;

    // Mock OpenAI endpoint supporting Stage 1 (needSearch) -> Stage 2 (post-search delivery)
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
      if (String(url).includes('/chat/completions')) {
        llmStage += 1;
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          messages: Array<{ role: string; content: string }>;
        };
        const sys = body.messages[0]?.content ?? '';
        const usr = body.messages[1]?.content ?? '';

        // Child `res_lele` test: even if LLM outputs needSearch:true, engine must NOT search
        if (sys.includes('陈小乐')) {
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      needSearch: true,
                      searchQuery: '量子力学',
                      speech: '叔叔我听不懂耶，外婆不准我买手机！',
                      memorySummary: '叔叔问了我听不懂的东西',
                      importance: 4,
                    }),
                  },
                },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }

        // Stage 2 delivery (receives live search snippet)
        if (usr.includes('实时网页摘要')) {
          expect(usr).toContain('模型上下文协议');
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      speech: '这上面写的啥子…模、模型上下文协议，大概就是给电脑接工具的嘛！',
                      privateNote: '年轻人整的词好拗口',
                      memorySummary: '帮小罗手机查了MCP协议：模型上下文协议',
                      importance: 7,
                      affinityDelta: 2,
                    }),
                  },
                },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }

        // Stage 1 hold line + search request
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    needSearch: true,
                    searchQuery: 'MCP 协议 简介',
                    lookupMode: 'phone',
                    speech: '啥子 MCP 哦？等哈儿，我拿老花镜用手机查一下哈…',
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return origFetch(url as RequestInfo, init);
    }) as typeof fetch;

    const srv = await createTownServer({
      dataDir: tmpDir,
      authSecret: 'm3-lookup-test-secret-0123456789012345',
      llmConfig: { baseUrl: 'https://mock.local/v1', apiKey: 'sk-mock', model: 'mock-flash' },
      webSearch: async (q) => {
        queriesSeen.push(q);
        const liuSnap = srv.realtime.residents
          .getSnapshots()
          .find((r) => r.residentId === 'res_liu_daye');
        if (liuSnap?.actionPose === 'phone') observedPhonePose = true;
        return [{ title: 'MCP 模型上下文协议', snippet: '开放标准，用于连接大模型与外部工具' }];
      },
      disableResidentTimers: true,
    });
    await new Promise<void>((resolve) => srv.httpServer.listen(0, '127.0.0.1', resolve));
    const port = (srv.httpServer.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;
    cleanups.push(async () => {
      globalThis.fetch = origFetch;
      await srv.close();
      await fs.rm(tmpDir, { recursive: true, force: true });
    });

    const reg = (await (
      await origFetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          username: 'tester_lookup',
          password: 'password123',
          displayName: '小罗',
          gender: 'male',
          outfitColor: 'olive',
        }),
      })
    ).json()) as { token: string };

    const sock = ioc(baseUrl, { auth: { token: reg.token }, transports: ['websocket'] });
    cleanups.push(async () => {
      sock.disconnect();
    });
    const init = await waitEvent<{ residents: ResidentSnapshot[] }>(sock, 'world:init');

    // 1) Ask Liu Daye about MCP -> triggers Stage 1 hold line + phone pose -> live search -> Stage 2 reply
    const liu = init.residents.find((r) => r.residentId === 'res_liu_daye')!;
    sock.emit('player:move', {
      x: liu.x,
      y: liu.y + 16,
      floor: liu.floor,
      yawRad: 0,
      moving: false,
      sprinting: false,
      teleport: true,
    });
    await new Promise((r) => setTimeout(r, 40));

    const heardLines: string[] = [];
    sock.on('chat:message', (m: { accountId: string; content: string }) => {
      if (m.accountId === 'res_liu_daye') heardLines.push(m.content);
    });

    const resLiu = await new Promise<{ ok: boolean; speech?: string }>((resolve) =>
      sock.emit('resident:talk', { residentId: 'res_liu_daye', content: '刘大爷你晓得 MCP 是啥不？' }, resolve),
    );
    expect(resLiu.ok).toBe(true);
    expect(observedPhonePose).toBe(true);
    expect(queriesSeen).toEqual(['MCP 协议 简介']);
    expect(heardLines).toHaveLength(2);
    expect(heardLines[0]).toContain('老花镜');
    expect(heardLines[1]).toContain('模型上下文协议');
    // Action pose cleared after Stage 2 completes
    const liuAfter = srv.realtime.residents.getSnapshots().find((r) => r.residentId === 'res_liu_daye')!;
    expect(liuAfter.actionPose).toBeNull();
    // Learned fact persisted to Liu Daye's isolated SQLite DB
    const liuDebug = srv.realtime.residents.getResidentDebug('res_liu_daye')!;
    expect(liuDebug.memories.some((m) => m.summary.includes('MCP'))).toBe(true);

    // 2) Ask 8yo child Lele -> no_phone blocks WebSearch completely, retentionDays = 7
    const lele = init.residents.find((r) => r.residentId === 'res_lele')!;
    sock.emit('player:move', {
      x: lele.x,
      y: lele.y + 16,
      floor: lele.floor,
      yawRad: 0,
      moving: false,
      sprinting: false,
      teleport: true,
    });
    await new Promise((r) => setTimeout(r, 40));

    const resLele = await new Promise<{ ok: boolean; speech?: string }>((resolve) =>
      sock.emit('resident:talk', { residentId: 'res_lele', content: '乐乐你懂量子力学不？' }, resolve),
    );
    expect(resLele.ok).toBe(true);
    expect(resLele.speech).toContain('听不懂');
    // Still only 1 search total (Lele never searched!)
    expect(queriesSeen).toHaveLength(1);
    expect(srv.realtime.residents.getResidentDebug('res_lele')!.retentionDays).toBe(7);
    expect(llmStage).toBeGreaterThanOrEqual(3);
  });

  it('drives 0-token life twists, 3-stage multi-NPC mini-arcs, gossip propagation, and player intervention', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aitown-life-'));
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
      if (String(url).includes('/chat/completions')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          messages: Array<{ role: string; content: string }>;
        };
        const usr = body.messages[1]?.content ?? '';
        // Verify life state & obsession were injected cleanly into prompt
        if (usr.includes('安慰') || usr.includes('别气')) {
          expect(usr).toContain('【你此刻的真实心境与近况】');
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      speech: '听你这么一说心里舒坦多咯，算了莫跟傻逼需求较劲，明天继续干！',
                      privateNote: '这朋友会劝人，记个人情',
                      memorySummary: '小罗安慰了我，气消了决定回去好好上班',
                      importance: 8,
                      affinityDelta: 5,
                      addFavor: '低谷时安慰了我',
                      moodShift: 'happy',
                      resolveObsession: true,
                    }),
                  },
                },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    speech: '哎呀今天真是邪门咯，气死我了！',
                    memorySummary: '在茶馆碰面摆了会儿龙门阵',
                    importance: 5,
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return origFetch(url as RequestInfo, init);
    }) as typeof fetch;

    const srv = await createTownServer({
      dataDir: tmpDir,
      authSecret: 'm3-life-engine-secret-0123456789012345',
      llmConfig: { baseUrl: 'https://mock.local/v1', apiKey: 'sk-mock', model: 'mock-flash' },
      disableResidentTimers: true,
    });
    await new Promise<void>((resolve) => srv.httpServer.listen(0, '127.0.0.1', resolve));
    const port = (srv.httpServer.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;
    cleanups.push(async () => {
      globalThis.fetch = origFetch;
      await srv.close();
      await fs.rm(tmpDir, { recursive: true, force: true });
    });

    // 1) Personal life twist (0 Token): Xiao Chen snaps at boss -> ditches work to teahouse!
    const chenActs = srv.realtime.residents.triggerLifeEvent('evt_chen_boss_scold');
    expect(chenActs).toHaveLength(1);
    expect(chenActs[0].overrideLandmarkId).toBe('lm_teahouse_mj1');
    const chenSnap = srv.realtime.residents
      .getSnapshots()
      .find((r) => r.residentId === 'res_chen_hao')!;
    expect(chenSnap.moodCue).toBe('angry');
    expect(chenSnap.activityLabel).toContain('请假');

    // 2) Multi-character 3-stage Mini-Arc (`arc_liu_scam`, 0 Token): Stage 1 -> Stage 2 -> Stage 3
    const arcActs1 = srv.realtime.residents.startMiniArc('arc_liu_scam');
    expect(arcActs1.map((a) => a.residentId)).toEqual(['res_liu_daye']);
    expect(arcActs1[0].overrideLandmarkId).toBe('lm_bank_counter');

    // Advance real clock +26 real minutes (15-25 real min per stage) to trigger Stage 2
    const director = srv.realtime.residents.getDirector();
    const curClock = srv.realtime.residents.getClockState();
    const stage2Acts = director.tick({
      day: curClock.day,
      minuteOfDay: (curClock.minuteOfDay + 26) % 1440,
      nowMs: Date.now() + 26 * 60_000,
      getMemory: (id) => srv.realtime.residents.getMemoryStore(id),
    });
    const bankActs = stage2Acts.filter((a) => a.overrideLandmarkId === 'lm_bank_counter');
    expect(bankActs.map((a) => a.residentId).sort()).toEqual([
      'res_liu_daye',
      'res_sun_ting',
      'res_zhou_pianjing',
    ]);

    // 3) Gossip propagation: Liu Daye meets Boss Wang -> Boss Wang automatically stores secondhand gossip
    await srv.realtime.residents.runNpcEncounterBetween('res_liu_daye', 'res_wang_laoban');
    const wangDebug = srv.realtime.residents.getResidentDebug('res_wang_laoban')!;
    expect(wangDebug.memories.some((m) => m.kind === 'gossip' && m.summary.includes('刘大爷'))).toBe(
      true,
    );

    // 4) Player intervention: comforting Xiao Chen resolves obsession & flips mood to happy (0 extra LLM calls!)
    const reg = (await (
      await origFetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          username: 'comforter',
          password: 'password123',
          displayName: '小罗',
          gender: 'male',
          outfitColor: 'olive',
        }),
      })
    ).json()) as { token: string };
    const sock = ioc(baseUrl, { auth: { token: reg.token }, transports: ['websocket'] });
    cleanups.push(async () => {
      sock.disconnect();
    });
    await waitEvent(sock, 'world:init');

    const chenPos = srv.realtime.residents
      .getSnapshots()
      .find((r) => r.residentId === 'res_chen_hao')!;
    sock.emit('player:move', {
      x: chenPos.x,
      y: chenPos.y + 16,
      floor: chenPos.floor,
      yawRad: 0,
      moving: false,
      sprinting: false,
      teleport: true,
    });
    await new Promise((r) => setTimeout(r, 40));

    const talkRes = await new Promise<{ ok: boolean; speech?: string }>((resolve) =>
      sock.emit(
        'resident:talk',
        { residentId: 'res_chen_hao', content: '小陈别气啦，安慰你一下，喝口热茶缓一缓嘛！' },
        resolve,
      ),
    );
    expect(talkRes.ok).toBe(true);
    expect(talkRes.speech).toContain('舒坦');

    const chenLifeAfter = srv.realtime.residents.getResidentDebug('res_chen_hao')!.lifeState;
    expect(chenLifeAfter.mood).toBe('happy');
    expect(chenLifeAfter.obsession).toBeNull();
    expect(chenLifeAfter.overrideLandmarkId).toBeNull();
  });

  it('injects full town location directory into NPC system prompts and triggers moveto on promised delay', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aitown-commit-'));
    cleanups.push(() => fs.rm(tmpDir, { recursive: true, force: true }));

    let capturedSystemPrompt = '';
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      if (url.includes('mock-commit-llm.local')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          messages?: Array<{ role: string; content: string }>;
        };
        capturedSystemPrompt = body.messages?.find((m) => m.role === 'system')?.content ?? '';
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    bubbles: ['要得，小明重庆老火锅巴适得很！', '等我把手头这杯茶喝完，3分钟后出发过去。'],
                    speech: '要得，小明重庆老火锅巴适得很！等我把手头这杯茶喝完，3分钟后出发过去。',
                    commitPlace: '火锅楼',
                    commitDelayMinutes: 3,
                    commitActivity: '去小明火锅吃火锅',
                    privateNote: '约了去吃火锅',
                    memorySummary: '答应3分钟后去小明重庆老火锅',
                    importance: 6,
                    affinityDelta: 2,
                    faceDelta: 1,
                    addFavor: '',
                    endConversation: false,
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return origFetch(input, init);
    }) as typeof fetch;
    cleanups.push(async () => {
      globalThis.fetch = origFetch;
    });

    const srv = await createTownServer({
      dataDir: tmpDir,
      disableResidentTimers: true,
      phoneTypingDelayMs: 0,
      llmConfig: {
        baseUrl: 'https://mock-commit-llm.local/v1',
        apiKey: 'mock-key',
        model: 'mock-model',
      },
    });
    await new Promise<void>((resolve) => srv.httpServer.listen(0, '127.0.0.1', resolve));
    cleanups.push(() => srv.close());
    const port = (srv.httpServer.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    const reg = (await (
      await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          username: 'hotpot_fan',
          password: 'password123',
          displayName: '阿凯',
          gender: 'male',
          outfitColor: 'indigo',
        }),
      })
    ).json()) as { token: string; account: { id: string; displayName: string } };

    const sock = ioc(baseUrl, { auth: { token: reg.token }, transports: ['websocket'] });
    cleanups.push(async () => {
      sock.disconnect();
    });
    await waitEvent(sock, 'world:init');

    const dm = srv.db.ensureDmThread(reg.account.id, 'res_zhang_niangniang');
    const sendRes = srv.realtime.residents.handlePhoneSendMessage({
      accountId: reg.account.id,
      displayName: reg.account.displayName,
      threadId: dm.id,
      content: '张嬢嬢，待会一起去新开的小明重庆老火锅吃一顿嘛？',
    });
    expect(sendRes.ok).toBe(true);
    await sendRes.repliesDone;

    // 1. System prompt includes all buildings & hotpot landmarks dynamically
    expect(capturedSystemPrompt).toContain('小明重庆老火锅');
    expect(capturedSystemPrompt).toContain('小明重庆老火锅 1F 大堂九宫格卡座');
    expect(capturedSystemPrompt).toContain('小明重庆老火锅 2F 豪华观景包间');
    expect(capturedSystemPrompt).toContain('玉林广场中心');

    // 2. Commitment is scheduled for +3 min, NOT executed prematurely
    const debugBefore = srv.realtime.residents.getResidentDebug('res_zhang_niangniang')!;
    expect(debugBefore.pendingCommitment).not.toBeNull();
    expect(debugBefore.pendingCommitment?.landmarkId).toBe('lm_hotpot_1f_hall');
    const departAt = debugBefore.pendingCommitment!.departAtMs;

    srv.realtime.residents.step(departAt - 60_000);
    expect(
      srv.realtime.residents.getResidentDebug('res_zhang_niangniang')!.pendingCommitment,
    ).not.toBeNull();

    // 3. Once the promised 3 minutes elapse, step() triggers real moveto + life override
    srv.realtime.residents.step(departAt + 500);
    const debugAfter = srv.realtime.residents.getResidentDebug('res_zhang_niangniang', departAt + 500)!;
    expect(debugAfter.pendingCommitment).toBeNull();
    expect(debugAfter.lifeState.overrideLandmarkId).toBe('lm_hotpot_1f_hall');

    const snap = srv.realtime.residents
      .getSnapshots()
      .find((r) => r.residentId === 'res_zhang_niangniang')!;
    expect(snap.areaName).toBe('小明重庆老火锅 1F 大堂九宫格卡座');
    expect(snap.activityLabel).toBe('去小明火锅吃火锅');
    expect(snap.moving).toBe(true);
  });

  it('passes speaker live location and honors verbal promises even when LLM omits commitPlace', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aitown-verbal-commit-'));
    cleanups.push(() => fs.rm(tmpDir, { recursive: true, force: true }));

    const capturedUserPrompts: string[] = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      if (url.includes('mock-verbal-llm.local')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          messages?: Array<{ role: string; content: string }>;
        };
        const sys = body.messages?.find((m) => m.role === 'system')?.content ?? '';
        const user = body.messages?.find((m) => m.role === 'user')?.content ?? '';
        capturedUserPrompts.push(user);

        let payload: Record<string, unknown>;
        if (sys.includes('刘大爷')) {
          payload = {
            bubbles: ['要得！小明今天硬是阔气哦', '我这哈就下楼，莫等我哈，你们先点起锅底'],
            speech: '要得！小明今天硬是阔气哦 我这哈就下楼，莫等我哈，你们先点起锅底',
            commitPlace: '',
            commitDelayMinutes: 0,
            commitActivity: '',
          };
        } else if (sys.includes('周片警')) {
          payload = {
            bubbles: ['来了来了', '我这台账理到一半，甩了就过去', '小明请客我哪能不去，正好跟你当面聊聊早上那事'],
            speech: '来了来了 我这台账理到一半，甩了就过去 小明请客我哪能不去，正好跟你当面聊聊早上那事',
            commitPlace: '',
            commitDelayMinutes: 0,
            commitActivity: '',
          };
        } else {
          payload = {
            bubbles: ['算了今天太忙不去火锅店了，下次吧'],
            speech: '算了今天太忙不去火锅店了，下次吧',
            commitPlace: '',
            commitDelayMinutes: 0,
            commitActivity: '',
          };
        }

        return new Response(
          JSON.stringify({ choices: [{ message: { content: JSON.stringify(payload) } }] }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return origFetch(input, init);
    }) as typeof fetch;
    cleanups.push(async () => {
      globalThis.fetch = origFetch;
    });

    const srv = await createTownServer({
      dataDir: tmpDir,
      disableResidentTimers: true,
      phoneTypingDelayMs: 0,
      llmConfig: {
        baseUrl: 'https://mock-verbal-llm.local/v1',
        apiKey: 'mock-key',
        model: 'mock-model',
      },
    });
    await new Promise<void>((resolve) => srv.httpServer.listen(0, '127.0.0.1', resolve));
    cleanups.push(() => srv.close());
    const port = (srv.httpServer.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    const reg = (await (
      await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          username: 'hotpot_host',
          password: 'password123',
          displayName: '楼凯炜',
          gender: 'male',
          outfitColor: 'indigo',
        }),
      })
    ).json()) as { token: string; account: { id: string; displayName: string } };

    const sock = ioc(baseUrl, { auth: { token: reg.token }, transports: ['websocket'] });
    cleanups.push(async () => {
      sock.disconnect();
    });
    await waitEvent(sock, 'world:init');

    // Move player into 小明重庆老火锅 1F
    const mapRes = (await (await fetch(`${baseUrl}/api/map`)).json()) as {
      landmarks: Array<{ id: string; x: number; y: number; floor: number }>;
    };
    const hotpot1 = mapRes.landmarks.find((l) => l.id === 'lm_hotpot_1f_hall')!;
    sock.emit('player:move', {
      x: hotpot1.x,
      y: hotpot1.y,
      floor: hotpot1.floor,
      yawRad: 0,
      moving: false,
      sprinting: false,
      teleport: true,
    });
    await new Promise((r) => setTimeout(r, 40));

    const grp = srv.db.createCustomGroup(reg.account.id, '测试群聊', [
      'res_liu_daye',
      'res_zhou_pianjing',
      'res_wang_laoban',
    ]);

    // 1. 刘大爷 promises "我这哈就下楼，你们先点起锅底" (LLM leaves commitPlace blank) -> moves immediately!
    const send1 = srv.realtime.residents.handlePhoneSendMessage({
      accountId: reg.account.id,
      displayName: reg.account.displayName,
      threadId: grp.id,
      content: '@刘大爷 过来吃火锅',
    });
    await send1.repliesDone;
    const liuSnap = srv.realtime.residents
      .getSnapshots()
      .find((r) => r.residentId === 'res_liu_daye')!;
    expect(liuSnap.moving).toBe(true);
    expect(liuSnap.areaName).toBe('小明重庆老火锅 1F 大堂九宫格卡座');

    // 2. "@周片警 老周，过来" -> prompt receives player's live hotpot location; 周片警 schedules 1m & moves!
    const send2 = srv.realtime.residents.handlePhoneSendMessage({
      accountId: reg.account.id,
      displayName: reg.account.displayName,
      threadId: grp.id,
      content: '@周片警 老周，过来',
    });
    await send2.repliesDone;
    expect(capturedUserPrompts.some((p) => p.includes('对方此刻就在：小明重庆老火锅 1F 大堂九宫格卡座'))).toBe(true);

    const zhouDebugBefore = srv.realtime.residents.getResidentDebug('res_zhou_pianjing')!;
    expect(zhouDebugBefore.pendingCommitment?.landmarkId).toBe('lm_hotpot_1f_hall');

    const departAt = zhouDebugBefore.pendingCommitment!.departAtMs;
    srv.realtime.residents.step(departAt + 500);
    const zhouSnap = srv.realtime.residents
      .getSnapshots()
      .find((r) => r.residentId === 'res_zhou_pianjing')!;
    expect(zhouSnap.moving).toBe(true);
    expect(zhouSnap.areaName).toBe('小明重庆老火锅 1F 大堂九宫格卡座');

    // 3. Refusal ("算了今天太忙不去火锅店了，下次吧") must NOT trigger movement
    const send3 = srv.realtime.residents.handlePhoneSendMessage({
      accountId: reg.account.id,
      displayName: reg.account.displayName,
      threadId: grp.id,
      content: '@王老板 过来吃火锅',
    });
    await send3.repliesDone;
    const wangDebug = srv.realtime.residents.getResidentDebug('res_wang_laoban')!;
    expect(wangDebug.pendingCommitment).toBeNull();
    expect(wangDebug.lifeState.overrideLandmarkId).toBeNull();
  });
});
