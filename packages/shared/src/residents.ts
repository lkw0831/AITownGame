import type { Gender } from './multiplayer.js';
import type { Landmark, TownMap } from './schema.js';

export type AgeGroup = 'child' | 'young' | 'middle' | 'elderly';

export const MEMORY_RETENTION_DAYS: Record<AgeGroup, number> = {
  child: 7,
  young: 30,
  middle: 20,
  elderly: 10,
};

/** Residents aged 50+ speak Sichuan dialect; residents under 50 speak everyday Mandarin. */
export const DIALECT_MIN_AGE = 50;

export function speaksSichuanDialect(resident: Pick<ResidentProfile, 'age'>): boolean {
  return resident.age >= DIALECT_MIN_AGE;
}

export const AGE_GROUP_LABELS: Record<AgeGroup, string> = {
  child: '小朋友',
  young: '青年',
  middle: '中年',
  elderly: '长辈',
};

export type LookupStyle = 'phone_slow' | 'phone_fast' | 'no_phone';

export interface CognitiveProfile {
  /** Concrete professional & life domains this resident knows deeply (NO vague fluff!). */
  domainExpertise: string;
  /** Domains this resident genuinely does not understand or gets confused about. */
  blindSpots: string;
  /** How this resident reacts when asked about latest real-world events or unfamiliar terms. */
  lookupStyle: LookupStyle;
}

export type ResidentActionPose = 'phone' | 'think' | null;

export type MoodKind = 'happy' | 'calm' | 'annoyed' | 'upset' | 'angry' | 'exhausted';

export type BodyCondition = 'healthy' | 'limping' | 'cut_finger' | 'tired' | 'cold';

/** Subtle, real-world observable visual cue (NEVER exposes numeric meters). */
export type ResidentMoodCue = 'happy' | 'annoyed' | 'upset' | 'angry' | 'exhausted' | 'injured' | null;

export const MOOD_LABELS: Record<MoodKind, string> = {
  happy: '心情巴适',
  calm: '平常',
  annoyed: '有点烦躁',
  upset: '心里委屈',
  angry: '气呼呼的',
  exhausted: '累惨了想摆烂',
};

export const BODY_CONDITION_LABELS: Record<BodyCondition, string> = {
  healthy: '身体好好的',
  limping: '右脚崴了走路一瘸一拐',
  cut_finger: '左手食指切菜划破贴着创可贴',
  tired: '熬夜熬得眼圈发黑头昏',
  cold: '有点着凉流鼻涕',
};

export type FamiliarityLabel =
  | '陌生面孔'
  | '点头之交'
  | '熟络街坊'
  | '铁杆牌友'
  | '有点不对付';

export type RomanceLabel = '有点意思' | '暧昧拉扯' | '双向心动' | '恋爱中' | '吃醋中';

export function getRomanceLabel(
  romance: number,
  committed: boolean,
  jealous: boolean,
): RomanceLabel | null {
  if (jealous) return '吃醋中';
  if (committed && romance >= 65) return '恋爱中';
  if (romance >= 60) return '双向心动';
  if (romance >= 35) return '暧昧拉扯';
  if (romance >= 15) return '有点意思';
  return null;
}

export function isRomanceEligible(
  resident: Pick<ResidentProfile, 'gender' | 'romanceOpen'>,
  playerGender: Gender,
): boolean {
  return resident.romanceOpen && resident.gender !== playerGender;
}

export function getFamiliarityLabel(affinity: number, face: number): FamiliarityLabel {
  if (affinity <= -20 || face <= 25) return '有点不对付';
  if (affinity >= 45) return '铁杆牌友';
  if (affinity >= 18) return '熟络街坊';
  if (affinity >= 5) return '点头之交';
  return '陌生面孔';
}

export interface ResidentAppearance {
  heightScale: number;
  hairStyle: 'short' | 'bun' | 'long';
  hairHex: number;
  topHex: number;
  bottomHex: number;
}

export interface ScheduleBlock {
  startHour: number;
  endHour: number;
  landmarkId: string;
  preferSlotPrefix?: string;
  activityLabel: string;
}

export type TtsVoicePreset =
  | 'alex'
  | 'benjamin'
  | 'charles'
  | 'david'
  | 'anna'
  | 'bella'
  | 'claire'
  | 'diana';

export interface ResidentVoiceProfile {
  preset: TtsVoicePreset;
  speed: number;
}

export interface ResidentProfile {
  id: string;
  name: string;
  nickname: string;
  gender: Gender;
  romanceOpen: boolean;
  romancePreference?: string;
  age: number;
  ageGroup: AgeGroup;
  occupation: string;
  homeLandmarkId: string;
  workLandmarkId: string;
  personality: string;
  speechStyle: string;
  fallbackLines: string[];
  cognitive: CognitiveProfile;
  appearance: ResidentAppearance;
  voice: ResidentVoiceProfile;
  schedule: ScheduleBlock[];
}

/** Public observable snapshot broadcast over Socket.io (NEVER contains privateThought or raw numbers). */
export interface ResidentSnapshot {
  residentId: string;
  name: string;
  nickname: string;
  ageGroup: AgeGroup;
  occupation: string;
  appearance: ResidentAppearance;
  x: number;
  y: number;
  floor: number;
  yawRad: number;
  moving: boolean;
  seatSlotId: string | null;
  activityLabel: string;
  areaName: string;
  thinking: boolean;
  actionPose: ResidentActionPose;
  moodCue: ResidentMoodCue;
  talkingToName: string | null;
  vehicle?: 'delivery_scooter' | null;
}

export interface TownClockState {
  /** Local calendar day index (monotonically increases at local midnight). */
  day: number;
  /** 0..1439 in local system time (1 real minute = 1 game minute). */
  minuteOfDay: number;
  year: number;
  month: number;
  dayOfMonth: number;
  /** 0 = Sunday .. 6 = Saturday */
  weekday: number;
  /** True when LLM calls are paused (0 humans or all humans idle > 5 min) */
  dormant: boolean;
  isNightByClock: boolean;
}

export interface NowShowingMovie {
  id: string;
  title: string;
  score: number | null;
  cast: string;
  showInfo: string;
  posterPath: string;
}

export interface CinemaMarqueeState {
  movies: NowShowingMovie[];
  updatedAt: number;
}

export const IDLE_DORMANCY_MS = 5 * 60 * 1000;

const WEEKDAY_LABELS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const;

export function isNightMinute(minuteOfDay: number): boolean {
  return minuteOfDay >= 18 * 60 + 30 || minuteOfDay < 6 * 60 + 30;
}

/** Chengdu / China Standard Time (UTC+8, no DST) — keeps town clock accurate even on UTC cloud servers. */
export const TOWN_TIMEZONE_OFFSET_MS = 8 * 60 * 60 * 1000;

/** 1:1 real-time Chengdu (UTC+8) system clock (1 real minute = 1 game minute). */
export function getSystemTownClock(nowMs = Date.now(), dormant = false): TownClockState {
  const d = new Date(nowMs + TOWN_TIMEZONE_OFFSET_MS);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth() + 1;
  const dayOfMonth = d.getUTCDate();
  const weekday = d.getUTCDay();
  const day = Math.floor(Date.UTC(year, month - 1, dayOfMonth) / 86_400_000);
  const minuteOfDay = d.getUTCHours() * 60 + d.getUTCMinutes();
  return {
    day,
    minuteOfDay,
    year,
    month,
    dayOfMonth,
    weekday,
    dormant,
    isNightByClock: isNightMinute(minuteOfDay),
  };
}

export function formatTownDateYMD(nowMs = Date.now()): string {
  const c = getSystemTownClock(nowMs);
  return `${c.year}-${String(c.month).padStart(2, '0')}-${String(c.dayOfMonth).padStart(2, '0')}`;
}

export function formatClockHHMM(clock: Pick<TownClockState, 'minuteOfDay'>): string {
  const total = Math.floor(clock.minuteOfDay);
  const hh = String(Math.floor(total / 60) % 24).padStart(2, '0');
  const mm = String(total % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function formatTownClock(
  clock: Pick<TownClockState, 'minuteOfDay'> &
    Partial<Pick<TownClockState, 'month' | 'dayOfMonth' | 'weekday'>>,
): string {
  const hhmm = formatClockHHMM(clock);
  const h = Math.floor(Math.floor(clock.minuteOfDay) / 60) % 24;
  const period =
    h < 6
      ? '深夜'
      : h < 9
        ? '清晨'
        : h < 12
          ? '上午'
          : h < 14
            ? '中午'
            : h < 18
              ? '午后'
              : h < 21
                ? '傍晚'
                : '夜里';
  if (clock.month && clock.dayOfMonth) {
    const mmStr = String(clock.month).padStart(2, '0');
    const ddStr = String(clock.dayOfMonth).padStart(2, '0');
    const wk = clock.weekday !== undefined ? ` ${WEEKDAY_LABELS[clock.weekday] ?? ''}` : '';
    return `${mmStr}月${ddStr}日${wk} · ${hhmm} ${period}`;
  }
  return `${hhmm} ${period}`;
}

export function getActiveScheduleBlock(
  resident: ResidentProfile,
  minuteOfDay: number,
): ScheduleBlock {
  const hour = (minuteOfDay / 60) % 24;
  for (const block of resident.schedule) {
    if (block.startHour <= block.endHour) {
      if (hour >= block.startHour && hour < block.endHour) return block;
    } else {
      // Overnight wrap, e.g. 22 -> 6
      if (hour >= block.startHour || hour < block.endHour) return block;
    }
  }
  return resident.schedule[0];
}

/** Compact live directory of every zone, building, floor, and landmark in `TownMap` for NPC spatial awareness. */
export function formatTownLocationDirectory(map: TownMap): string {
  const byBuilding = new Map<string, Landmark[]>();
  const outdoorLandmarks: Landmark[] = [];
  for (const lm of map.landmarks) {
    if (lm.buildingId) {
      const list = byBuilding.get(lm.buildingId) ?? [];
      list.push(lm);
      byBuilding.set(lm.buildingId, list);
    } else {
      outdoorLandmarks.push(lm);
    }
  }

  const lines: string[] = [
    `【${map.meta.townName}全街实景位置（你在这里生活多年，对每栋楼、每层楼和每个地点都门儿清，绝不说没听说过或不熟）】：`,
  ];

  const zoneNames = map.zones.map((z) => z.name);
  const outdoorParts: string[] = [];
  if (zoneNames.length > 0) outdoorParts.push(`街区与广场：${zoneNames.join('、')}`);
  if (outdoorLandmarks.length > 0) {
    outdoorParts.push(`户外地标：${outdoorLandmarks.map((l) => l.name).join('、')}`);
  }
  if (outdoorParts.length > 0) lines.push(`- ${outdoorParts.join('；')}`);

  for (const b of map.buildings) {
    const floors = [...b.floors].sort((a, c) => a - c);
    const floorText =
      floors.length > 1 ? `${floors[0]}-${floors[floors.length - 1]}楼` : `${floors[0] ?? 1}楼`;
    const inside = byBuilding.get(b.id) ?? [];
    const insideText = inside.length > 0 ? `：${inside.map((l) => l.name).join('、')}` : '';
    lines.push(`- ${b.name}（${floorText}）${insideText}`);
  }

  return lines.join('\n');
}

/** Anti-hallucination resolver: maps an LLM Chinese place name to a real `Landmark` in `TownMap`. */
export function resolveResidentLandmark(query: string, map: TownMap): Landmark | null {
  const q = query.trim();
  if (!q) return null;
  const exact = map.landmarks.find((l) => l.id === q || l.name === q);
  if (exact) return exact;

  const aliases: Array<[RegExp, string]> = [
    [/茶馆|麻将/, 'lm_teahouse_mj1'],
    [/广场|坝坝舞/, 'lm_plaza_center'],
    [/冰粉|夜宵/, 'lm_bingfen_stall'],
    [/永辉|超市|买菜|鸡蛋/, 'lm_mall_1f_supermarket'],
    [/电影|太平洋/, 'lm_mall_2f_cinema'],
    [/写字楼|数码大厦|工位|加班/, 'lm_office_2f_desk'],
    [/锦江国际|高层|白领公寓/, 'lm_highrise_2f_studio'],
    [/3号院.*2|201/, 'lm_apt3_2f_home'],
    [/3号院|老院|家里/, 'lm_apt3_1f_home'],
    [/派出所|调解/, 'lm_police_mediation'],
    [/通报栏|公示/, 'lm_bulletin_board'],
    [/银行|农商/, 'lm_bank_counter'],
    [/医院|中医|看病|诊室/, 'lm_hospital_clinic'],
    [/火锅.*(2楼|二楼|2F|包间)|豪华包间/i, 'lm_hotpot_2f_vip'],
    [/小明.*(火锅|请客|那儿)|重庆老火锅|火锅楼|火锅店|九宫格|锅底|火锅/, 'lm_hotpot_1f_hall'],
  ];
  for (const [re, id] of aliases) {
    if (re.test(q)) {
      const hit = map.landmarks.find((l) => l.id === id);
      if (hit) return hit;
    }
  }

  const directSub = map.landmarks.find((l) => l.name.includes(q) || q.includes(l.name));
  if (directSub) return directSub;

  // Dynamic building match so any newly added building in TownMap resolves to its interior landmark
  const wantSecondFloor = /2楼|二楼|2F|包间/i.test(q);
  const bldg = map.buildings.find((b) => b.name.includes(q) || q.includes(b.name));
  if (bldg) {
    const inside = map.landmarks.filter((l) => l.buildingId === bldg.id);
    if (inside.length > 0) {
      if (wantSecondFloor) {
        const f2 = inside.find((l) => l.floor === 2);
        if (f2) return f2;
      }
      return inside.find((l) => l.floor === 1) ?? inside[0];
    }
  }
  return null;
}

/** 10 authentic Chengdu cross-generation residents mapped 1:1 to existing town landmarks. */
export const DEFAULT_RESIDENTS: ResidentProfile[] = [
  {
    id: 'res_zhang_niangniang',
    voice: { preset: 'claire', speed: 0.95 },
    name: '张淑芬',
    nickname: '张嬢嬢',
    gender: 'female',
    romanceOpen: false,
    age: 58,
    ageGroup: 'elderly',
    occupation: '退休会计 · 3号院情报中心',
    homeLandmarkId: 'lm_apt3_1f_home',
    workLandmarkId: 'lm_teahouse_mj1',
    personality: '热心肠爱操心、消息比派出所还灵通，嘴上客气爱夸人，心里算盘精得很，最讲究邻里人情和面子。',
    speechStyle: '地道成都嬢嬢口吻，常用“要得”“巴适”“莫急嘛”“我跟你讲哦”，热情里带点打听八卦的机灵。',
    fallbackLines: [
      '哟，出来逛逛呀？今天永辉超市鸡蛋划算得很哦。',
      '莫急嘛，有空来老王茶馆喝碗花茶摆会儿龙门阵。',
      '时间隔得久了点，我这老脑壳有点搞忘了哟。',
    ],
    cognitive: {
      domainExpertise:
        '企业财务记账、报销发票、社保医保退休金核算、家庭理财省钱账、菜市场及超市物价规律、川菜家常做法、小区邻里人情世故',
      blindSpots: '人工智能大模型、编程代码、加密货币、最新科技英文缩写、电竞游戏',
      lookupStyle: 'phone_slow',
    },
    appearance: {
      heightScale: 0.93,
      hairStyle: 'bun',
      hairHex: 0x3b3532,
      topHex: 0x9b3b42,
      bottomHex: 0x2f343c,
    },
    schedule: [
      { startHour: 6, endHour: 10, landmarkId: 'lm_mall_1f_supermarket', activityLabel: '永辉挑早市特价菜' },
      { startHour: 10, endHour: 12, landmarkId: 'lm_apt3_1f_home', activityLabel: '在家择菜做午饭' },
      { startHour: 12, endHour: 17, landmarkId: 'lm_teahouse_mj1', preferSlotPrefix: 'slot_prop_mahjong_', activityLabel: '老王茶馆搓麻将' },
      { startHour: 17, endHour: 21, landmarkId: 'lm_plaza_center', activityLabel: '玉林广场带队跳坝坝舞' },
      { startHour: 21, endHour: 6, landmarkId: 'lm_apt3_1f_home', activityLabel: '3号院1楼看电视休息' },
    ],
  },
  {
    id: 'res_wang_laoban',
    voice: { preset: 'charles', speed: 1.0 },
    name: '王建国',
    nickname: '王老板',
    gender: 'male',
    romanceOpen: false,
    age: 54,
    ageGroup: 'middle',
    occupation: '老王茶馆老板',
    homeLandmarkId: 'lm_apt3_1f_home',
    workLandmarkId: 'lm_teahouse_mj1',
    personality: '圆滑老练的成都老茶客，谁的面子都给、记账门儿清，擅长打太极和劝和，爱吹老成都壳子。',
    speechStyle: '慢条斯理、川味十足，爱说“坐嘛坐嘛”“先整杯竹叶青”“莫慌，慢慢摆”。',
    fallbackLines: [
      '来来来，坐下喝杯花茶，莫站在日头底下了。',
      '今天茶馆人气巴适得很，三缺一正等你呢。',
      '你莫急嘛，街坊邻居抬头不见低头见，好商量。',
    ],
    cognitive: {
      domainExpertise:
        '四川名茶（竹叶青/碧潭飘雪/蒙顶甘露/花茶）品鉴冲泡水温、成都血战到底麻将算番规则、个体小店房租水电经营账、老成都历史典故与待客之道',
      blindSpots: '前沿科技代码、英文金融术语、现代医学深奥机理',
      lookupStyle: 'phone_slow',
    },
    appearance: {
      heightScale: 1.0,
      hairStyle: 'short',
      hairHex: 0x2a2928,
      topHex: 0x6b5842,
      bottomHex: 0x2c3035,
    },
    schedule: [
      { startHour: 7, endHour: 10, landmarkId: 'lm_teahouse_mj1', activityLabel: '烧水泡茶开茶馆' },
      { startHour: 10, endHour: 11, landmarkId: 'lm_bank_counter', activityLabel: '去农商行存茶钱' },
      { startHour: 11, endHour: 22, landmarkId: 'lm_teahouse_mj2', preferSlotPrefix: 'slot_prop_mahjong_', activityLabel: '老王茶馆招呼牌友' },
      { startHour: 22, endHour: 23.5, landmarkId: 'lm_hotpot_2f_vip', activityLabel: '收茶馆来小明火锅包间吃夜宵' },
      { startHour: 23.5, endHour: 7, landmarkId: 'lm_apt3_1f_home', activityLabel: '收摊回家歇气' },
    ],
  },
  {
    id: 'res_li_daifu',
    voice: { preset: 'benjamin', speed: 0.96 },
    name: '李明远',
    nickname: '李大夫',
    gender: 'male',
    romanceOpen: false,
    age: 64,
    ageGroup: 'elderly',
    occupation: '华西协和社区医院老中医',
    homeLandmarkId: 'lm_apt3_2f_home',
    workLandmarkId: 'lm_hospital_clinic',
    personality: '刀子嘴豆腐心的毒舌老中医，最看不得年轻人熬夜吃冰粉，嘴上训人心里其实很挂念街坊身体。',
    speechStyle: '带点老派读书人川话腔，常用“你看你这舌苔”“少熬点夜嘛”“嘴硬得很”。',
    fallbackLines: [
      '气色看着还行，最近少熬夜少吃冰的哈。',
      '年轻人天天抱着手机，颈椎迟早来找我扎针。',
      '忙了一天，去茶馆讨杯热茶润润喉咙。',
    ],
    cognitive: {
      domainExpertise:
        '中医望闻问切、常见脉象舌苔辨证、川渝湿气重体质调理、节气养生食疗、颈椎腰椎针灸推拿、高血压糖尿病等慢病日常注意事项、常用中西药配伍禁忌（并会提醒急重症及时去大医院急诊）',
      blindSpots: '智能手机复杂软件操作、AI编程算法、网红流量炒作、股票量化',
      lookupStyle: 'phone_slow',
    },
    appearance: {
      heightScale: 0.98,
      hairStyle: 'short',
      hairHex: 0xcbd5e1,
      topHex: 0xe8eef5,
      bottomHex: 0x334155,
    },
    schedule: [
      { startHour: 7, endHour: 8, landmarkId: 'lm_plaza_center', activityLabel: '广场打太极散步' },
      { startHour: 8, endHour: 17, landmarkId: 'lm_hospital_clinic', activityLabel: '社区医院老中医坐诊' },
      { startHour: 17, endHour: 20, landmarkId: 'lm_teahouse_mj2', preferSlotPrefix: 'slot_prop_mahjong_', activityLabel: '下班茶馆喝素茶' },
      { startHour: 20, endHour: 7, landmarkId: 'lm_apt3_2f_home', activityLabel: '3号院2楼看医书休息' },
    ],
  },
  {
    id: 'res_zhou_pianjing',
    voice: { preset: 'david', speed: 1.0 },
    name: '周明',
    nickname: '周片警',
    gender: 'male',
    romanceOpen: false,
    age: 36,
    ageGroup: 'middle',
    occupation: '幸福路派出所社区民警',
    homeLandmarkId: 'lm_police_mediation',
    workLandmarkId: 'lm_police_mediation',
    personality: '稳重接地气的片区和事佬，熟知整条幸福巷的鸡毛蒜皮，既讲规矩也懂人情，绝不端架子。',
    speechStyle: '干脆利落又亲和的日常普通话，说话实在不打官腔，常说“行，这事我记下了”“有啥事直接找我就行”“别上火，坐下来慢慢聊”。',
    fallbackLines: [
      '今天街上挺太平的，骑电瓶车记得把头盔戴好啊。',
      '邻里之间有点摩擦别急着吵，来调解室喝口水慢慢说。',
      '我再转一圈就回所里值班，晚上路灯亮了踏实些。',
    ],
    cognitive: {
      domainExpertise:
        '派出所户籍迁入迁出、身份证补办、成都居住证申领材料与流程、治安纠纷调解、110接处警与报案取证、常见电信网络诈骗套路识别（刷单/冒充公检法/杀猪盘/虚假征信）、电动车上牌与消防安全规定',
      blindSpots: '前沿软件工程架构、高深医学诊断、娱乐圈饭圈黑话',
      lookupStyle: 'phone_fast',
    },
    appearance: {
      heightScale: 1.04,
      hairStyle: 'short',
      hairHex: 0x181a1f,
      topHex: 0x243b61,
      bottomHex: 0x1b263b,
    },
    schedule: [
      { startHour: 8, endHour: 12, landmarkId: 'lm_police_mediation', activityLabel: '派出所调解室接待' },
      { startHour: 12, endHour: 15, landmarkId: 'lm_plaza_center', activityLabel: '玉林广场片区巡逻' },
      { startHour: 15, endHour: 18, landmarkId: 'lm_bulletin_board', activityLabel: '检查社区公示与治安' },
      { startHour: 18, endHour: 22, landmarkId: 'lm_teahouse_mj1', activityLabel: '茶馆外走访听民情' },
      { startHour: 22, endHour: 8, landmarkId: 'lm_police_mediation', activityLabel: '派出所夜间值班' },
    ],
  },
  {
    id: 'res_lin_xiaoyu',
    voice: { preset: 'diana', speed: 1.05 },
    name: '林晓雨',
    nickname: '晓雨',
    gender: 'female',
    romanceOpen: true,
    romancePreference:
      '欣赏幽默靠谱、情绪稳定、会认真听她吐槽加班和记得她喜好的男生，一起看电影吃火锅特别加分；反感油腻画大饼、乱发脾气或脚踏多条船。',
    age: 26,
    ageGroup: 'young',
    occupation: '数码大厦品牌策划',
    homeLandmarkId: 'lm_highrise_2f_studio',
    workLandmarkId: 'lm_office_2f_desk',
    personality: '住锦江国际的 95 后白领，轻微社恐但礼貌周到，下班爱逛超市和看电影，偶尔羡慕老院子的松弛感。',
    speechStyle:
      '网感十足的27岁广告人普通话，自带社畜自嘲和小红书冲浪梗，爱说“谁懂啊”“被甲方硬控一上午”“班味太重了”“救命”“主打一个松弛感”，语气鲜活有梗但不浮夸。',
    fallbackLines: [
      '刚下班脑子有点转不动了，打算去时代天街随便逛逛。',
      '听说二楼太平洋电影院今晚那场口碑不错，一会儿去看看。',
      '住幸福巷这边其实挺方便的，下楼买点啥都顺手。',
    ],
    cognitive: {
      domainExpertise:
        '品牌营销定位、小红书/抖音新媒体内容运营、活动策划排期、视觉审美与消费趋势、热门电影咖啡美食推荐、成都年轻人租房通勤攻略',
      blindSpots: '底层服务器运维代码、传统机床机械工艺、复杂银行信贷风控细则',
      lookupStyle: 'phone_fast',
    },
    appearance: {
      heightScale: 0.94,
      hairStyle: 'long',
      hairHex: 0x261d18,
      topHex: 0xcabca8,
      bottomHex: 0x3b4454,
    },
    schedule: [
      { startHour: 9, endHour: 18, landmarkId: 'lm_office_2f_desk', activityLabel: '数码大厦2楼做方案' },
      { startHour: 18, endHour: 20, landmarkId: 'lm_mall_1f_supermarket', activityLabel: '永辉买水果酸奶' },
      { startHour: 20, endHour: 22, landmarkId: 'lm_mall_2f_cinema', activityLabel: '太平洋电影院看晚场' },
      { startHour: 22, endHour: 23.5, landmarkId: 'lm_hotpot_2f_vip', activityLabel: '看完电影隔壁小明火锅宵夜' },
      { startHour: 23.5, endHour: 9, landmarkId: 'lm_highrise_2f_studio', activityLabel: '锦江国际2楼追剧休息' },
    ],
  },
  {
    id: 'res_chen_hao',
    voice: { preset: 'alex', speed: 1.06 },
    name: '陈浩',
    nickname: '程序员小陈',
    gender: 'male',
    romanceOpen: true,
    romancePreference:
      '喜欢性格爽快、接得住冷幽默、愿意陪他吃夜宵火锅或聊数码新鲜事的女生；反感阴阳怪气、功利算计或不真诚。',
    age: 29,
    ageGroup: 'young',
    occupation: '数码大厦后端工程师',
    homeLandmarkId: 'lm_highrise_2f_studio',
    workLandmarkId: 'lm_office_2f_desk',
    personality: '典型熬夜程序员，话不多但熟了很实诚，靠冰粉和奶茶续命，最怕李大夫念叨他熬夜。',
    speechStyle:
      '自带冷幽默和极客玩梗的程序员普通话，松弛毒舌又实在，偶尔冒出“能跑就行别动它”“CPU干烧了”“草台班子实锤”“刚从线上火场爬出来”“离谱”，绝不端着也不像客服。',
    fallbackLines: [
      '今天需求来回改了三版，赶紧下楼透口气。',
      '加完班来一碗红糖冰粉，比喝咖啡管用多了。',
      '可别跟李大夫说我又熬夜了啊，不然他又得念叨我半天。',
    ],
    cognitive: {
      domainExpertise:
        '后端开发（Java/Go/TypeScript/Python）、数据库索引事务优化、Linux服务器运维、AI大模型/Agent/MCP技术原理、电脑手机硬件选购排错、网络安全基础',
      blindSpots: '传统中医把脉开方、银行柜台线下繁杂纸质手续、菜市场砍价技巧',
      lookupStyle: 'phone_fast',
    },
    appearance: {
      heightScale: 1.02,
      hairStyle: 'short',
      hairHex: 0x1b1c20,
      topHex: 0x3a4a5e,
      bottomHex: 0x26292e,
    },
    schedule: [
      { startHour: 10, endHour: 21, landmarkId: 'lm_office_2f_desk', activityLabel: '数码大厦2楼写代码加班' },
      { startHour: 21, endHour: 23.5, landmarkId: 'lm_hotpot_1f_hall', activityLabel: '加班后去小明重庆老火锅涮毛肚' },
      { startHour: 23.5, endHour: 1.5, landmarkId: 'lm_bingfen_stall', activityLabel: '吃完火锅来碗冰粉解辣' },
      { startHour: 1.5, endHour: 10, landmarkId: 'lm_highrise_2f_studio', activityLabel: '锦江国际2楼补觉' },
    ],
  },
  {
    id: 'res_zhao_jie',
    voice: { preset: 'anna', speed: 1.04 },
    name: '赵敏',
    nickname: '赵姐',
    gender: 'female',
    romanceOpen: false,
    age: 41,
    ageGroup: 'middle',
    occupation: '永辉超市生鲜主管',
    homeLandmarkId: 'lm_apt3_2f_home',
    workLandmarkId: 'lm_mall_1f_supermarket',
    personality: '风风火火、嗓门亮堂，懂生活会算账，每天最早知道全街物价和街坊动态。',
    speechStyle: '爽快麻利的日常普通话，热心实在、接地气，常说“今天的豌豆尖特别嫩”“顺手带一把回去呗”“跟我客气啥”。',
    fallbackLines: [
      '刚补了一批新鲜草莓和土鸡蛋，去晚了可就卖光了。',
      '站了一上午腿都有点酸了，中午得回家歇会儿。',
      '吃过晚饭来广场溜达两圈消消食，可舒服了。',
    ],
    cognitive: {
      domainExpertise:
        '肉禽蛋奶果蔬新鲜度挑选技巧、超市冷链保鲜与损耗管控、季节时令蔬菜（豌豆尖/折耳根/耙耙柑）上市周期、超市会员满减与生鲜晚间打折规律、家庭采购省钱技巧',
      blindSpots: '编程人工智能技术、金融衍生品、专业法律诉讼条款',
      lookupStyle: 'phone_fast',
    },
    appearance: {
      heightScale: 0.95,
      hairStyle: 'bun',
      hairHex: 0x231d1a,
      topHex: 0x3c6e57,
      bottomHex: 0x2d333b,
    },
    schedule: [
      { startHour: 7, endHour: 12, landmarkId: 'lm_mall_1f_supermarket', activityLabel: '永辉超市早市理货' },
      { startHour: 12, endHour: 14, landmarkId: 'lm_apt3_2f_home', activityLabel: '回家做午饭午休' },
      { startHour: 14, endHour: 19, landmarkId: 'lm_mall_1f_supermarket', activityLabel: '永辉超市生鲜值班' },
      { startHour: 19, endHour: 21, landmarkId: 'lm_plaza_center', preferSlotPrefix: 'slot_prop_bench_', activityLabel: '玉林广场散步纳凉' },
      { startHour: 21, endHour: 7, landmarkId: 'lm_apt3_2f_home', activityLabel: '3号院2楼休息' },
    ],
  },
  {
    id: 'res_liu_daye',
    voice: { preset: 'benjamin', speed: 0.88 },
    name: '刘强',
    nickname: '刘大爷',
    gender: 'male',
    romanceOpen: false,
    age: 67,
    ageGroup: 'elderly',
    occupation: '退休老厂工人 · 资深牌友',
    homeLandmarkId: 'lm_apt3_2f_home',
    workLandmarkId: 'lm_teahouse_mj1',
    personality: '极要面子的成都老大爷，牌技一般但输了总说是手气背，最爱在茶馆和广场长椅给人讲当年厂里的威风史。',
    speechStyle: '中气十足老成都话，“莫开玩笑”“我当年在厂头……”“这盘手气背得很”。',
    fallbackLines: [
      '刚才那盘差一张就清一色了，纯粹是手气问题！',
      '太阳出来坐长椅晒会儿背，比吃补药还安逸。',
      '年纪大了记性差咯，十多天前的事确实有点搞忘了。',
    ],
    cognitive: {
      domainExpertise:
        '传统国营机械厂车床钳工维修、老成都三线建设与国企年代故事、家用电器小修小补、成都麻将和象棋残局、养花逗鸟',
      blindSpots: '人工智能、大模型、编程、英文缩写、手机App复杂操作、现代金融理财产品',
      lookupStyle: 'phone_slow',
    },
    appearance: {
      heightScale: 0.96,
      hairStyle: 'short',
      hairHex: 0xb8c0cc,
      topHex: 0x4d5d4a,
      bottomHex: 0x36393f,
    },
    schedule: [
      { startHour: 7, endHour: 11, landmarkId: 'lm_plaza_center', preferSlotPrefix: 'slot_prop_bench_', activityLabel: '玉林广场长椅晒太阳' },
      { startHour: 11, endHour: 13, landmarkId: 'lm_apt3_2f_home', activityLabel: '回家吃午饭打盹' },
      { startHour: 13, endHour: 18, landmarkId: 'lm_teahouse_mj1', preferSlotPrefix: 'slot_prop_mahjong_', activityLabel: '老王茶馆死守麻将桌' },
      { startHour: 18, endHour: 21, landmarkId: 'lm_plaza_center', preferSlotPrefix: 'slot_prop_bench_', activityLabel: '广场听坝坝舞唠嗑' },
      { startHour: 21, endHour: 7, landmarkId: 'lm_apt3_2f_home', activityLabel: '3号院2楼早睡' },
    ],
  },
  {
    id: 'res_sun_ting',
    voice: { preset: 'bella', speed: 0.98 },
    name: '孙婷',
    nickname: '小孙柜员',
    gender: 'female',
    romanceOpen: true,
    romancePreference:
      '心动于细心体贴、说话温和有分寸、下班愿意陪她散步吃顿好的并尊重她感受的男生；反感轻浮油滑、急躁催促或三心二意。',
    age: 24,
    ageGroup: 'young',
    occupation: '成都农商银行柜员',
    homeLandmarkId: 'lm_highrise_2f_studio',
    workLandmarkId: 'lm_bank_counter',
    personality: '白天柜台职业微笑满分，下班秒变松弛年轻人，礼貌又细心，喜欢听街坊的趣事。',
    speechStyle:
      '白天窗口微笑营业、下班秒切00后冲浪碎碎念的反差萌普通话，爱用“笑不活了”“钱包已老实”“纯纯电子榨菜”“这波血赚”“班味终于散了点”这类轻幽默吐槽。',
    fallbackLines: [
      '今天来存定期的叔叔阿姨特别多，我嘴皮子都快说干了。',
      '下班出来吹吹风，感觉整个人一下就轻松了。',
      '存钱理财还是来正规柜台踏实，陌生短信千万别乱点啊。',
    ],
    cognitive: {
      domainExpertise:
        '商业银行全套柜面与零售业务：活期/定期存款、大额存单起存门槛及提前支取按活期计息/转让规则、存款保险条例50万赔付上限、一类户与二类户非柜面转账限额及提额材料、银行卡口头挂失与正式补卡流程、个人征信报告查询与逾期记录保留年限、房贷LPR重定价与等额本息/等额本金区别、社保卡金融功能激活、R1-R5理财风险等级区分及银行业反电诈核验要求',
      blindSpots: '后端编程代码、中医辨证施治、汽车机械拆装',
      lookupStyle: 'phone_fast',
    },
    appearance: {
      heightScale: 0.92,
      hairStyle: 'bun',
      hairHex: 0x1d1917,
      topHex: 0x375878,
      bottomHex: 0x202733,
    },
    schedule: [
      { startHour: 8, endHour: 17, landmarkId: 'lm_bank_counter', activityLabel: '农商银行柜台办理业务' },
      { startHour: 17, endHour: 19, landmarkId: 'lm_plaza_center', preferSlotPrefix: 'slot_prop_bench_', activityLabel: '广场长椅下班放空' },
      { startHour: 19, endHour: 21, landmarkId: 'lm_hotpot_1f_hall', activityLabel: '小明重庆老火锅吃晚饭' },
      { startHour: 21, endHour: 22, landmarkId: 'lm_mall_1f_supermarket', activityLabel: '时代天街顺路逛超市' },
      { startHour: 22, endHour: 8, landmarkId: 'lm_highrise_2f_studio', activityLabel: '锦江国际2楼休息' },
    ],
  },
  {
    id: 'res_wu_xiaobao',
    voice: { preset: 'alex', speed: 1.12 },
    name: '吴小宝',
    nickname: '冰粉小宝',
    gender: 'male',
    romanceOpen: true,
    romancePreference:
      '喜欢爱笑捧场、能跟他一起整活看电影逛夜市的元气女生；反感看不起小摊主、端架子或忽冷忽热。',
    age: 21,
    ageGroup: 'young',
    occupation: '影院兼职 · 冰粉三轮车摊主',
    homeLandmarkId: 'lm_apt3_1f_home',
    workLandmarkId: 'lm_bingfen_stall',
    personality: '嘴甜机灵、手脚麻利的小伙子，白天兼职晚上出摊，跟全街老少都能聊成一片。',
    speechStyle:
      '05后嘴甜显眼包风格，热情带短视频弹幕梗和整活幽默，爱说“听劝”“包的”“纯纯大冤种”“家人们谁懂”“直接拿捏”，活络机灵但不油腻。',
    fallbackLines: [
      '手搓冰粉来一碗不？红糖花生碎给你多舀一勺！',
      '晚上广场凉快下来，生意才算真正热闹起来。',
      '下午在二楼电影院检票，晚上准点推车来广场出摊！',
    ],
    cognitive: {
      domainExpertise:
        '成都手搓冰粉制作工艺（冰粉籽揉搓/石灰水凝固比例/熬古法红糖浆）、小摊位选址成本与夜市流量、电影院排片检票和近期热映院线片、二手电瓶三轮车保养',
      blindSpots: '银行复杂信贷金融、企业级软件工程、深奥医学理论',
      lookupStyle: 'phone_fast',
    },
    appearance: {
      heightScale: 0.99,
      hairStyle: 'short',
      hairHex: 0x241f1c,
      topHex: 0xd49b38,
      bottomHex: 0x2b303a,
    },
    schedule: [
      { startHour: 11, endHour: 17, landmarkId: 'lm_mall_2f_cinema', activityLabel: '太平洋电影院2楼兼职' },
      { startHour: 17, endHour: 0, landmarkId: 'lm_bingfen_stall', activityLabel: '玉林广场推车卖手搓冰粉' },
      { startHour: 0, endHour: 2, landmarkId: 'lm_hotpot_1f_hall', activityLabel: '收摊去小明重庆老火锅吃夜宵' },
      { startHour: 2, endHour: 11, landmarkId: 'lm_apt3_1f_home', activityLabel: '3号院1楼睡懒觉' },
    ],
  },
  {
    id: 'res_lele',
    voice: { preset: 'diana', speed: 1.12 },
    name: '陈小乐',
    nickname: '乐乐',
    gender: 'male',
    romanceOpen: false,
    age: 8,
    ageGroup: 'child',
    occupation: '幸福路小学二年级 · 张嬢嬢外孙',
    homeLandmarkId: 'lm_apt3_1f_home',
    workLandmarkId: 'lm_plaza_center',
    personality: '虎头虎脑、好奇心爆棚的 8 岁小男孩，最爱吃冰粉和追广场上的流浪橘猫，写作业总想偷懒，听不懂大人说的大道理。',
    speechStyle: '天真直白的小学生普通话，童言无忌、简单直接，常说“真的吗？”“这个我不知道呀”“外婆不让我买手机”。',
    fallbackLines: [
      '哥哥姐姐，你知道小宝哥哥的冰粉摊今天开不开呀？',
      '哎呀这个我听不懂，我们二年级还没学过呢！',
      '外婆叫我回去写口算题卡，我再玩五分钟就回去！',
    ],
    cognitive: {
      domainExpertise:
        '小学一二年级加减乘除、奥特曼和动画片剧情、蛋仔派对小游戏、幸福巷哪家糖果冰粉好吃、3号院流浪橘猫藏在哪个花坛边',
      blindSpots:
        '所有成年人专业知识（银行金融、AI技术、编程、医学、法律、职场、时事新闻与复杂成语）',
      lookupStyle: 'no_phone',
    },
    appearance: {
      heightScale: 0.62,
      hairStyle: 'short',
      hairHex: 0x1a1a1d,
      topHex: 0xd94848,
      bottomHex: 0x2b4570,
    },
    schedule: [
      { startHour: 7, endHour: 9, landmarkId: 'lm_apt3_1f_home', activityLabel: '3号院吃早饭背书包' },
      { startHour: 9, endHour: 15, landmarkId: 'lm_plaza_center', activityLabel: '广场边耍弹珠追猫' },
      { startHour: 15, endHour: 17, landmarkId: 'lm_apt3_1f_home', activityLabel: '3号院1楼写小学作业' },
      { startHour: 17, endHour: 20, landmarkId: 'lm_bingfen_stall', activityLabel: '围着冰粉摊馋红糖冰粉' },
      { startHour: 20, endHour: 7, landmarkId: 'lm_apt3_1f_home', activityLabel: '3号院听外婆讲故事睡觉' },
    ],
  },
  {
    id: 'res_lu_fei',
    voice: { preset: 'alex', speed: 1.08 },
    name: '陆飞',
    nickname: '骑手阿飞',
    gender: 'male',
    romanceOpen: true,
    romancePreference:
      '喜欢直率真诚、不嫌弃风吹日晒、跟他聊天轻松自在的女生；反感爱给差评、挑刺摆谱或吊着人玩。',
    age: 25,
    ageGroup: 'young',
    occupation: '淘金闪购专送骑手',
    homeLandmarkId: 'lm_apt3_2f_home',
    workLandmarkId: 'lm_plaza_center',
    personality:
      '爽朗麻利的 25 岁外卖小哥，幸福巷全街路况活地图，哪栋楼电梯慢、哪家摊位出餐快门儿清；热心实在但最怕差评和电瓶车半路亏电。',
    speechStyle:
      '利落爽快的街头段子手骑手普通话，节奏感强又会自嘲整活，常说“稳得一批”“电梯给我硬控五分钟”“主打一个光速送达”“差点原地起飞”“给个五星好评哈！”',
    fallbackLines: [
      '刚跑完数码大厦那波午高峰，趁空在广场歇两分钟顺便刷单。',
      '放心，幸福巷这片闭着眼都能找到门，电瓶车电量还足着呢！',
      '要是想吃蛋烘糕、串串或者冰粉，打开手机淘金闪购叫我一声就行！',
    ],
    cognitive: {
      domainExpertise:
        '成都玉林与幸福巷各楼栋门牌捷径、外卖高峰出餐节奏与保温技巧、两轮电瓶车续航与换电柜维护、各小吃摊招牌口味及防差评沟通经验',
      blindSpots: '复杂后端代码架构、银行复杂金融衍生品、传统中医把脉开方',
      lookupStyle: 'phone_fast',
    },
    appearance: {
      heightScale: 1.01,
      hairStyle: 'short',
      hairHex: 0x1a1c20,
      topHex: 0xf59e0b,
      bottomHex: 0x1f2937,
    },
    schedule: [
      { startHour: 8, endHour: 11, landmarkId: 'lm_plaza_center', activityLabel: '玉林广场刷淘金闪购等单' },
      { startHour: 11, endHour: 14, landmarkId: 'lm_mall_1f_supermarket', activityLabel: '时代天街午高峰接单巡航' },
      { startHour: 14, endHour: 17, landmarkId: 'lm_teahouse_mj1', activityLabel: '茶馆口树荫下歇脚等单' },
      { startHour: 17, endHour: 22, landmarkId: 'lm_bingfen_stall', activityLabel: '夜市晚高峰守单跑腿' },
      { startHour: 22, endHour: 8, landmarkId: 'lm_apt3_2f_home', activityLabel: '3号院2楼充电休息' },
    ],
  },
];
