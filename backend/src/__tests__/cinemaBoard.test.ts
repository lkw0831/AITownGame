import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_RESIDENTS, type CinemaMarqueeState } from '@aitown/shared';
import { createTownServer } from '../app.js';
import {
  CinemaNowShowingService,
  normalizeMaoyanPosterUrl,
  parseMaoyanNowShowing,
} from '../cinemaBoard.js';
import { ResidentLlmClient } from '../llmClient.js';

describe('cinema now-showing marquee & poster proxy', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  it('normalizes Maoyan poster URLs and prioritizes movies showing today up to limit', () => {
    expect(normalizeMaoyanPosterUrl('http://p0.pipi.cn/w.h/demo.jpg')).toBe(
      'https://p0.pipi.cn/320.450/demo.jpg',
    );
    expect(normalizeMaoyanPosterUrl('javascript:alert(1)')).toBe('');

    const parsed = parseMaoyanNowShowing(
      {
        movieList: [
          { id: 1, nm: '待映大片', sc: 0, globalReleased: false, showInfo: '下月上映', img: 'https://p0.pipi.cn/w.h/a.jpg' },
          { id: 101, nm: '神探之痕迹', sc: 9.6, star: '张译,秦昊', globalReleased: true, showInfo: '今天220家影院放映', img: 'http://p0.pipi.cn/w.h/101.jpg' },
          { id: 102, nm: '悲惨世界', sc: 9.2, star: '休·杰克曼', globalReleased: true, showInfo: '今天85家影院放映', img: 'https://p0.pipi.cn/w.h/102.jpg' },
          { id: 103, nm: '饥饿游戏：收获日出', sc: 8.8, globalReleased: true, showInfo: '今天110家影院放映', img: 'https://p0.pipi.cn/w.h/103.jpg' },
          { id: 104, nm: '第四部电影', sc: 8.1, globalReleased: true, showInfo: '今天50家影院放映', img: 'https://p0.pipi.cn/w.h/104.jpg' },
        ],
      },
      3,
    );

    expect(parsed).toHaveLength(3);
    expect(parsed.map((p) => p.movie.title)).toEqual([
      '神探之痕迹',
      '悲惨世界',
      '饥饿游戏：收获日出',
    ]);
    expect(parsed[0].movie.posterPath).toBe('/api/cinema/poster/101');
    expect(parsed[0].sourcePosterUrl).toBe('https://p0.pipi.cn/320.450/101.jpg');
  });

  it('fetches live movies, caches proxied poster bytes, and rejects unregistered IDs (SSRF guard)', async () => {
    const fakeJpeg = Buffer.alloc(512, 0xaa);
    let posterFetchCount = 0;
    const updates: CinemaMarqueeState[] = [];

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('movieOnInfoList')) {
        return new Response(
          JSON.stringify({
            movieList: [
              { id: 201, nm: '熊猫奇遇记', sc: 9.4, globalReleased: true, showInfo: '今天放映', img: 'https://p0.pipi.cn/w.h/201.jpg' },
              { id: 202, nm: '蓉城往事', sc: 9.1, globalReleased: true, showInfo: '今天放映', img: 'https://p0.pipi.cn/w.h/202.jpg' },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url === 'https://p0.pipi.cn/320.450/201.jpg') {
        posterFetchCount += 1;
        return new Response(fakeJpeg, {
          status: 200,
          headers: { 'content-type': 'image/jpeg' },
        });
      }
      return new Response('not found', { status: 404 });
    };

    const board = new CinemaNowShowingService({
      disableTimers: true,
      fetchFn: mockFetch,
      onUpdate: (st) => updates.push(st),
    });
    cleanups.push(async () => board.close());

    const state = await board.refresh();
    expect(state.movies.map((m) => m.title)).toEqual(['熊猫奇遇记', '蓉城往事']);
    expect(updates).toHaveLength(1);

    // Known ID proxies & caches
    const first = await board.getPosterImage('201');
    const second = await board.getPosterImage('201');
    expect(first?.contentType).toBe('image/jpeg');
    expect(first?.buf.length).toBe(512);
    expect(second?.buf.length).toBe(512);
    expect(posterFetchCount).toBe(1);

    // Unknown or arbitrary ID is rejected without making any fetch
    expect(await board.getPosterImage('http://127.0.0.1:8080/admin')).toBeNull();
    expect(await board.getPosterImage('999')).toBeNull();
  });

  it('falls back to live web search when Maoyan is unreachable', async () => {
    const board = new CinemaNowShowingService({
      disableTimers: true,
      fetchFn: async () => {
        throw new Error('network down');
      },
      webSearch: async () => [
        {
          title: '成都本周热映：《哪吒之魔童闹海》与《唐探1900》领跑',
          url: 'https://example.com',
          snippet: '此外《射雕英雄传》也在热映中',
        },
      ],
    });
    cleanups.push(async () => board.close());

    const state = await board.refresh();
    expect(state.movies.map((m) => m.title)).toEqual([
      '哪吒之魔童闹海',
      '唐探1900',
      '射雕英雄传',
    ]);
    expect(state.movies[0].posterPath).toBe('');
  });

  it('exposes /api/cinema/now-showing and /api/cinema/poster/:movieId and injects movies into NPC LLM prompts', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aitown-cinema-'));
    cleanups.push(() => fs.rm(tmpDir, { recursive: true, force: true }));

    const fakePng = Buffer.alloc(256, 0x55);
    const board = new CinemaNowShowingService({
      disableTimers: true,
      fetchFn: async (input) => {
        const url = String(input);
        if (url.includes('movieOnInfoList')) {
          return new Response(
            JSON.stringify({
              movieList: [
                { id: 301, nm: '巴蜀夜话', sc: 9.5, globalReleased: true, showInfo: '今天放映', img: 'https://p0.pipi.cn/w.h/301.jpg' },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        return new Response(fakePng, { status: 200, headers: { 'content-type': 'image/png' } });
      },
    });
    await board.refresh();

    const server = await createTownServer({
      dataDir: tmpDir,
      disableResidentTimers: true,
      cinemaBoard: board,
    });
    await new Promise<void>((resolve) => server.httpServer.listen(0, '127.0.0.1', resolve));
    const port = (server.httpServer.address() as AddressInfo).port;
    cleanups.push(() => server.close());

    const listRes = await fetch(`http://127.0.0.1:${port}/api/cinema/now-showing`);
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as CinemaMarqueeState;
    expect(listJson.updatedAt).toBeGreaterThan(0);
    expect(listJson.movies[0]).toMatchObject({ id: '301', title: '巴蜀夜话' });

    const posterRes = await fetch(`http://127.0.0.1:${port}/api/cinema/poster/301`);
    expect(posterRes.status).toBe(200);
    expect(posterRes.headers.get('content-type')).toContain('image/png');
    expect((await posterRes.arrayBuffer()).byteLength).toBe(256);

    const missingRes = await fetch(`http://127.0.0.1:${port}/api/cinema/poster/unknown`);
    expect(missingRes.status).toBe(404);

    // Verify NPC prompt receives the live cinema marquee block
    const origFetch = globalThis.fetch;
    let capturedBody = '';
    globalThis.fetch = (async (_url, init) => {
      capturedBody = String(init?.body ?? '');
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify({ speech: '门口正放《巴蜀夜话》呢！' }) } }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as typeof fetch;
    cleanups.push(async () => {
      globalThis.fetch = origFetch;
    });

    const llm = new ResidentLlmClient({
      baseUrl: 'https://mock-llm.local/v1',
      apiKey: 'test-key',
      model: 'mock-model',
    });
    llm.setCinemaMoviesProvider(() => board.getState().movies);

    const decision = await llm.generateDialogue({
      resident: DEFAULT_RESIDENTS[0],
      retentionDays: 30,
      speakerName: '玩家小李',
      speakerIsHuman: true,
      utterance: '电影院现在放啥电影？',
      clockText: '周五 19:30',
      areaName: '时代天街 · 太平洋电影院门口',
      activityLabel: '闲逛',
      relationship: {
        targetId: 'acc_1',
        targetName: '玩家小李',
        affinity: 20,
        face: 10,
        favors: [],
        romance: 0,
        romanceCommitted: false,
        jealousUntilMs: 0,
        jealousyStrikes: 0,
        romanceNote: null,
        updatedAt: Date.now(),
      },
      memories: [],
      askedBeyondRetention: false,
      recentTurns: [],
    });
    expect(decision.speech).toContain('巴蜀夜话');
    expect(capturedBody).toContain('太平洋电影院门口大屏当前正在热映');
    expect(capturedBody).toContain('《巴蜀夜话》（9.5分）');
  });
});
