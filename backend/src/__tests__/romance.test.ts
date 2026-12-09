import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_RESIDENTS,
  PUBLIC_GROUP_ID,
  createDefaultTownMap,
  isRomanceEligible,
  type PhoneMessage,
  type RomanceLabel,
} from '@aitown/shared';
import { TownDatabase } from '../db.js';
import { ResidentEngine, type RomanceChangeEvent } from '../residentEngine.js';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'aitown-romance-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  vi.restoreAllMocks();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

describe('Real-Human ↔ Single-NPC Romance & Multi-Timing Jealousy', () => {
  it('requires mandatory male/female gender on register and migrates legacy accounts to male', async () => {
    const dir = await makeTempDir();
    // Simulate a legacy town.db without `gender` column containing 2 existing real players
    const legacy = new DatabaseSync(path.join(dir, 'town.db'));
    legacy.exec(`
      CREATE TABLE accounts (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL UNIQUE COLLATE NOCASE,
        password_hash TEXT NOT NULL,
        display_name TEXT NOT NULL,
        outfit_color TEXT NOT NULL DEFAULT 'olive',
        last_x REAL NOT NULL DEFAULT 1998,
        last_y REAL NOT NULL DEFAULT 1649,
        last_floor INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      INSERT INTO accounts VALUES ('acc_1', 'ming', 'a:b', '小明', 'olive', 1998, 1649, 1, 1, 1);
      INSERT INTO accounts VALUES ('acc_2', 'lou', 'a:b', '楼凯炜', 'navy', 1998, 1649, 1, 1, 1);
    `);
    legacy.close();

    const db = new TownDatabase(dir, { authSecret: 'test-secret' });
    expect(db.getAccountById('acc_1')?.gender).toBe('male');
    expect(db.getAccountById('acc_2')?.gender).toBe('male');

    expect(() =>
      db.registerAccount({
        username: 'nogender',
        password: 'password123',
        displayName: '无性别',
        gender: '',
        spawnX: 1998,
        spawnY: 1649,
        spawnFloor: 1,
      }),
    ).toThrow('性别');

    const female = db.registerAccount({
      username: 'xiaomei',
      password: 'password123',
      displayName: '小美',
      gender: 'female',
      spawnX: 1998,
      spawnY: 1649,
      spawnFloor: 1,
    });
    expect(female.gender).toBe('female');

    // Verify single open-romance residents and strict opposite-gender eligibility
    const open = DEFAULT_RESIDENTS.filter((r) => r.romanceOpen).map((r) => r.id).sort();
    expect(open).toEqual([
      'res_chen_hao',
      'res_he_laoshi',
      'res_lin_xiaoyu',
      'res_lu_fei',
      'res_shen_wei',
      'res_sun_ting',
      'res_tang_tang',
      'res_wu_xiaobao',
    ]);
    const xiaoyu = DEFAULT_RESIDENTS.find((r) => r.id === 'res_lin_xiaoyu')!;
    const chen = DEFAULT_RESIDENTS.find((r) => r.id === 'res_chen_hao')!;
    const zhang = DEFAULT_RESIDENTS.find((r) => r.id === 'res_zhang_niangniang')!;
    expect(isRomanceEligible(xiaoyu, 'male')).toBe(true);
    expect(isRomanceEligible(xiaoyu, 'female')).toBe(false);
    expect(isRomanceEligible(chen, 'female')).toBe(true);
    expect(isRomanceEligible(chen, 'male')).toBe(false);
    expect(isRomanceEligible(zhang, 'male')).toBe(false);
    db.close();
  });

  it('supports third-party matchmaking (capped at 25), confession gate (>=75), and private romance isolation', async () => {
    const dir = await makeTempDir();
    const db = new TownDatabase(dir, { authSecret: 'test-secret' });
    const wingman = db.registerAccount({
      username: 'wingman',
      password: 'password123',
      displayName: '红娘老楼',
      gender: 'male',
      spawnX: 1998,
      spawnY: 1649,
      spawnFloor: 1,
    });
    const ming = db.registerAccount({
      username: 'ming',
      password: 'password123',
      displayName: '小明',
      gender: 'male',
      spawnX: 1998,
      spawnY: 1649,
      spawnFloor: 1,
    });

    const romanceEvents: Array<{
      accountId: string;
      residentId: string;
      romance: RomanceLabel | null;
      event?: RomanceChangeEvent;
    }> = [];

    const engine = new ResidentEngine({
      dataDir: dir,
      db,
      initialMap: createDefaultTownMap(),
      phoneTypingDelayMs: 0,
      disableTimers: true,
      hooks: {
        findFreeSlot: () => null,
        acquireSlot: () => null,
        releaseSlot: () => undefined,
        onResidentsDirty: () => undefined,
        onClockTick: () => undefined,
        onResidentSpeak: () => undefined,
        onRomanceChange: (accountId, residentId, romance, event) => {
          romanceEvents.push({ accountId, residentId, romance, event });
        },
      },
    });

    const llm = engine.getLlmClient();
    const spy = vi.spyOn(llm, 'generateDialogue');

    // 1) Wingman chats with Xiaoyu about Ming -> Xiaoyu records matchmaking impression for Ming
    spy.mockResolvedValueOnce({
      speech: '哟，小明真有这么靠谱啊？改天碰到聊聊看。',
      privateNote: '听起来小明人不错',
      memorySummary: '听红娘老楼夸小明靠谱',
      importance: 7,
      affinityDelta: 2,
      faceDelta: 1,
      addFavor: null,
      endConversation: false,
      romanceDelta: 0,
      matchmakeImpression: {
        targetName: '小明',
        romanceDelta: 6,
        note: '听红娘老楼夸他幽默靠谱，有点好奇',
      },
    });

    const xiaoyuSnap = engine.getSnapshots().find((r) => r.residentId === 'res_lin_xiaoyu')!;
    await engine.handleHumanTalk({
      accountId: wingman.id,
      displayName: wingman.displayName,
      residentId: 'res_lin_xiaoyu',
      utterance: '晓雨，我兄弟小明人超靠谱，介绍给你认识下呗！',
      speakerX: xiaoyuSnap.x,
      speakerY: xiaoyuSnap.y,
      speakerFloor: xiaoyuSnap.floor,
    });

    const debugAfterMatch = engine.getResidentDebug('res_lin_xiaoyu')!;
    const mingRel = debugAfterMatch.relationships.find((r) => r.targetId === ming.id);
    expect(mingRel?.romance).toBe(6);
    expect(mingRel?.romanceNote).toContain('好奇');

    // Repeat matchmaking cannot cheese past romance = 25
    for (let i = 0; i < 6; i++) {
      spy.mockResolvedValueOnce({
        speech: '哈哈知道啦，改天约他吃火锅。',
        privateNote: null,
        memorySummary: null,
        importance: 5,
        affinityDelta: 0,
        faceDelta: 0,
        addFavor: null,
        endConversation: false,
        matchmakeImpression: { targetName: '小明', romanceDelta: 6, note: '又被安利了一次' },
      });
      await engine.handleHumanTalk({
        accountId: wingman.id,
        displayName: wingman.displayName,
        residentId: 'res_lin_xiaoyu',
        utterance: '小明真的超棒！',
        speakerX: xiaoyuSnap.x,
        speakerY: xiaoyuSnap.y,
        speakerFloor: xiaoyuSnap.floor,
      });
    }
    const cappedRel = engine
      .getResidentDebug('res_lin_xiaoyu')!
      .relationships.find((r) => r.targetId === ming.id)!;
    expect(cappedRel.romance).toBe(25);
    expect(engine.getRomanceMap(ming.id)['res_lin_xiaoyu']).toBe('有点意思');
    // Private boundary: wingman does NOT see Ming's romance badge
    expect(engine.getRomanceMap(wingman.id)['res_lin_xiaoyu']).toBeUndefined();

    // 2) Early confession at romance = 25 is rejected by engine gate (< 75)
    spy.mockResolvedValueOnce({
      speech: '才刚认识嘛，太快啦',
      privateNote: null,
      memorySummary: null,
      importance: 6,
      affinityDelta: 2,
      faceDelta: 1,
      addFavor: null,
      endConversation: false,
      romanceDelta: 4,
      acceptConfession: true,
    });
    await engine.handleHumanTalk({
      accountId: ming.id,
      displayName: ming.displayName,
      residentId: 'res_lin_xiaoyu',
      utterance: '做我女朋友吧！',
      speakerX: xiaoyuSnap.x,
      speakerY: xiaoyuSnap.y,
      speakerFloor: xiaoyuSnap.floor,
    });
    expect(engine.getRomanceMap(ming.id)['res_lin_xiaoyu']).toBe('有点意思');

    // 3) Advance Ming's romance to >= 75 and confirm confession -> becomes '恋爱中'
    const xiaoyuRuntime = (
      engine as unknown as {
        residents: Map<string, { memory: import('../residentMemory.js').ResidentMemoryStore }>;
      }
    ).residents.get('res_lin_xiaoyu')!;
    xiaoyuRuntime.memory.applyRelationshipDelta({
      targetId: ming.id,
      targetName: ming.displayName,
      romanceDelta: 15,
    });
    xiaoyuRuntime.memory.applyRelationshipDelta({
      targetId: ming.id,
      targetName: ming.displayName,
      romanceDelta: 15,
    });
    xiaoyuRuntime.memory.applyRelationshipDelta({
      targetId: ming.id,
      targetName: ming.displayName,
      romanceDelta: 15,
    });
    xiaoyuRuntime.memory.applyRelationshipDelta({
      targetId: ming.id,
      targetName: ming.displayName,
      romanceDelta: 5,
    });

    spy.mockResolvedValueOnce({
      speech: '好啦好啦，那以后就请多多指教咯！',
      privateNote: '终于等到这句了',
      memorySummary: '答应了小明的表白',
      importance: 10,
      affinityDelta: 6,
      faceDelta: 4,
      addFavor: null,
      endConversation: false,
      romanceDelta: 5,
      acceptConfession: true,
    });
    await engine.handleHumanTalk({
      accountId: ming.id,
      displayName: ming.displayName,
      residentId: 'res_lin_xiaoyu',
      utterance: '晓雨，这段时间跟你在一起很开心，正式做我女朋友吧！',
      speakerX: xiaoyuSnap.x,
      speakerY: xiaoyuSnap.y,
      speakerFloor: xiaoyuSnap.floor,
    });

    expect(engine.getRomanceMap(ming.id)['res_lin_xiaoyu']).toBe('恋爱中');
    expect(
      romanceEvents.some(
        (e) =>
          e.accountId === ming.id &&
          e.residentId === 'res_lin_xiaoyu' &&
          e.romance === '恋爱中' &&
          e.event?.kind === 'confession',
      ),
    ).toBe(true);

    engine.close();
    db.close();
  });

  it('triggers 0-token 3D co-seating date, eyewitness jealousy, and allows sincere apology soothing', async () => {
    const dir = await makeTempDir();
    const db = new TownDatabase(dir, { authSecret: 'test-secret' });
    const ming = db.registerAccount({
      username: 'ming_date',
      password: 'password123',
      displayName: '小明',
      gender: 'male',
      spawnX: 2000,
      spawnY: 1650,
      spawnFloor: 1,
    });

    const phoneMsgs: PhoneMessage[] = [];
    const romanceEvents: Array<{ residentId: string; romance: RomanceLabel | null; kind?: string }> =
      [];

    const engine = new ResidentEngine({
      dataDir: dir,
      db,
      initialMap: createDefaultTownMap(),
      phoneTypingDelayMs: 0,
      coSeatTickMs: 10_000,
      disableTimers: true,
      hooks: {
        findFreeSlot: () => null,
        acquireSlot: () => null,
        releaseSlot: () => undefined,
        onResidentsDirty: () => undefined,
        onClockTick: () => undefined,
        onResidentSpeak: () => undefined,
        onPhoneMessage: (msg) => phoneMsgs.push(msg),
        onRomanceChange: (_acc, residentId, romance, event) => {
          romanceEvents.push({ residentId, romance, kind: event?.kind });
        },
        getPlayerPosition: (id) =>
          id === ming.id
            ? { x: 2000, y: 1650, floor: 1, online: true, seatSlotId: 'hotpot_1f_1' }
            : null,
      },
    });

    const residentsMap = (
      engine as unknown as {
        residents: Map<
          string,
          {
            x: number;
            y: number;
            floor: number;
            seatSlotId: string | null;
            memory: import('../residentMemory.js').ResidentMemoryStore;
          }
        >;
      }
    ).residents;

    const xiaoyu = residentsMap.get('res_lin_xiaoyu')!;
    const sunTing = residentsMap.get('res_sun_ting')!;
    const zhang = residentsMap.get('res_zhang_niangniang')!;

    // Set Xiaoyu seated next to Ming; Sun Ting already at romance=45 (暧昧拉扯); Zhang nearby as gossip witness!
    xiaoyu.x = 2030;
    xiaoyu.y = 1650;
    xiaoyu.floor = 1;
    xiaoyu.seatSlotId = 'hotpot_1f_2';

    // Put Sun Ting far away so ONLY Zhang Niangniang witnesses!
    sunTing.x = 400;
    sunTing.y = 400;
    sunTing.floor = 2;
    for (let i = 0; i < 3; i++) {
      sunTing.memory.applyRelationshipDelta({
        targetId: ming.id,
        targetName: ming.displayName,
        romanceDelta: 15,
      });
    }
    expect(engine.getRomanceMap(ming.id)['res_sun_ting']).toBe('暧昧拉扯');

    zhang.x = 2120;
    zhang.y = 1650;
    zhang.floor = 1;

    engine.setOnlinePlayers([{ accountId: ming.id, displayName: ming.displayName }]);
    const now = Date.now();
    engine.scanCoSeatingDates(now, 15_000);

    // 1) Co-seating gave Xiaoyu +6 romance (0 tokens!)
    const xyRel = engine
      .getResidentDebug('res_lin_xiaoyu')!
      .relationships.find((r) => r.targetId === ming.id);
    expect(xyRel?.romance).toBe(6);

    // 2) Zhang Niangniang witnessed Ming & Xiaoyu -> Sun Ting entered '吃醋中' & sent jealous DM!
    expect(engine.getRomanceMap(ming.id, now)['res_sun_ting']).toBe('吃醋中');
    expect(
      romanceEvents.some((e) => e.residentId === 'res_sun_ting' && e.kind === 'jealous'),
    ).toBe(true);

    // Wait a microtask for async fallback jealous DM to land
    await new Promise((r) => setTimeout(r, 20));
    expect(phoneMsgs.some((m) => m.senderId === 'res_sun_ting')).toBe(true);

    // 3) Sincere apology via DM clears jealousy (`sootheJealousy: true`)
    vi.spyOn(engine.getLlmClient(), 'generateDialogue').mockResolvedValueOnce({
      speech: '哼，这次先信你一回，下不为例啊！',
      bubbles: ['哼，这次先信你一回', '下不为例啊！'],
      privateNote: '态度还行，姑且原谅',
      memorySummary: '小明诚恳道歉哄好了我',
      importance: 8,
      affinityDelta: 3,
      faceDelta: 2,
      addFavor: null,
      endConversation: false,
      romanceDelta: 2,
      sootheJealousy: true,
    });
    const dm = db.ensureDmThread(ming.id, 'res_sun_ting')!;
    await engine.handlePhoneSendMessage({
      threadId: dm.id,
      accountId: ming.id,
      displayName: ming.displayName,
      content: '对不起婷婷，刚就是普通吃顿饭，以后绝对注意分寸！',
    });
    expect(engine.getRomanceMap(ming.id)['res_sun_ting']).not.toBe('吃醋中');
    expect(
      romanceEvents.some((e) => e.residentId === 'res_sun_ting' && e.kind === 'soothed'),
    ).toBe(true);

    // 4) Public group flirt while ambiguous with another NPC triggers real-evidence jealousy
    // Restore Sun Ting back above 35 and clear jealousy cooldown so public flirt triggers cleanly
    sunTing.memory.applyRelationshipDelta({
      targetId: ming.id,
      targetName: ming.displayName,
      romanceDelta: 15,
    });
    sunTing.memory.applyRelationshipDelta({
      targetId: ming.id,
      targetName: ming.displayName,
      romanceDelta: 15,
    });
    (engine as unknown as { jealousyTriggeredAt: Map<string, number> }).jealousyTriggeredAt.clear();

    vi.spyOn(engine.getLlmClient(), 'generateDialogue').mockResolvedValueOnce({
      speech: '哎哟当着大群的面说这个，怪不好意思的～',
      bubbles: ['哎哟当着大群的面说这个', '怪不好意思的～'],
      privateNote: '被夸得有点心动',
      memorySummary: '小明在大群里当众夸我',
      importance: 7,
      affinityDelta: 3,
      faceDelta: 2,
      addFavor: null,
      endConversation: false,
      romanceDelta: 4,
    });
    await engine.handlePhoneSendMessage({
      threadId: PUBLIC_GROUP_ID,
      accountId: ming.id,
      displayName: ming.displayName,
      content: '@晓雨 今晚我请你吃小明重庆老火锅，专门挑你最爱的毛肚！',
    });
    expect(engine.getRomanceMap(ming.id)['res_sun_ting']).toBe('吃醋中');

    engine.close();
    db.close();
  });
});
