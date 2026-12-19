import { DIORAMA_HALF_M, DIORAMA_PX_PER_METER } from './dioramaWorld.js';

export type ArcadeVenueId =
  | 'basketball'
  | 'fishing'
  | 'rhythm_plaza'
  | 'rhythm_concert'
  | 'cinema'
  | 'parkour'
  | 'drone'
  | 'kart'
  | 'zombie'
  | 'breakout';
export type ArcadeGameId =
  | 'basketball'
  | 'fishing'
  | 'rhythm'
  | 'cinema'
  | 'parkour'
  | 'drone'
  | 'kart'
  | 'zombie'
  | 'breakout';

/** 10-minute baseline for inverted-time Kart leaderboard scores: score = max(100, BASE - finishTimeMs). */
export const KART_SCORE_BASE_MS = 600_000;

export interface ArcadeVenueSpec {
  id: ArcadeVenueId;
  gameId: ArcadeGameId;
  name: string;
  shortName: string;
  icon: string;
  accentHex: string;
  actionLabel: string;
  statusText: string;
  /** 3D diorama world coordinates (meters). */
  wx: number;
  wz: number;
  /** Trigger distance in meters for pressing E to open the stage. */
  triggerRadiusM: number;
  landmarkId: string;
  /** True once this venue's standalone Dual-Layer Arcade Stage is implemented. */
  available: boolean;
  /** Concise factual summary injected into every NPC's shared community knowledge prefix. */
  npcBrief?: string;
}

export const ARCADE_VENUES: readonly ArcadeVenueSpec[] = [
  {
    id: 'basketball',
    gameId: 'basketball',
    name: 'B5 街角篮球场',
    shortName: '街角球场',
    icon: '🏀',
    accentHex: '#f97316',
    actionLabel: '街角球场投篮 / 斗牛',
    statusText: '正在街角球场打球',
    wx: -21,
    wz: -11.5,
    triggerRadiusM: 11,
    landmarkId: 'lm_basketball_court',
    available: true,
    npcBrief: '位于 B5 中心西侧露天篮球场，可打 60 秒投篮赛或街球斗牛挣零花钱。',
  },
  {
    id: 'fishing',
    gameId: 'fishing',
    name: 'B9 滨水栈道钓位',
    shortName: '滨水钓鱼',
    icon: '🎣',
    accentHex: '#0ea5e9',
    actionLabel: '滨水栈道甩竿垂钓',
    statusText: '正在湖畔木栈道钓鱼',
    wx: 94,
    wz: 110,
    triggerRadiusM: 7,
    landmarkId: 'lm_waterfront_park',
    available: true,
    npcBrief: '位于 B9 东南滨水公园木栈桥，可甩竿钓各色鱼类称重冲榜。',
  },
  {
    id: 'rhythm_plaza',
    gameId: 'rhythm',
    name: 'B5 口袋公园·夜市坝坝舞',
    shortName: '夜市坝坝舞',
    icon: '💃',
    accentHex: '#ec4899',
    actionLabel: '蓉城节拍 · 夜市坝坝舞',
    statusText: '正在口袋公园跳坝坝舞',
    wx: -12,
    wz: 14.5,
    triggerRadiusM: 7.5,
    landmarkId: 'lm_plaza_center',
    available: true,
    npcBrief: '位于 B5 中心口袋公园喷泉旁，傍晚和夜晚常有人跳节拍坝坝舞。',
  },
  {
    id: 'rhythm_concert',
    gameId: 'rhythm',
    name: 'B3 音乐厅·蓉城民谣夜',
    shortName: '蓉城民谣夜',
    icon: '🎵',
    accentHex: '#a855f7',
    actionLabel: '蓉城节拍 · 蓉城民谣夜',
    statusText: '正在音乐厅广场弹奏民谣',
    wx: 88,
    wz: -84,
    triggerRadiusM: 7.5,
    landmarkId: 'lm_concert_tavern_bar',
    available: true,
    npcBrief: '位于 B3 蓉城现代音乐厅门前广场，可玩民谣节奏音游演出。',
  },
  {
    id: 'cinema',
    gameId: 'cinema',
    name: 'B2 太平洋 IMAX 影城',
    shortName: 'IMAX影城',
    icon: '🎬',
    accentHex: '#ef4444',
    actionLabel: '太平洋 IMAX 影城 · 免费观影',
    statusText: '正在太平洋 IMAX 影城看电影',
    wx: 28,
    wz: -86.5,
    triggerRadiusM: 8,
    landmarkId: 'lm_mall_2f_cinema',
    available: true,
    npcBrief: '位于 B2 万象汇东侧，零票价免费放映精选高清电影和剧集。',
  },
  {
    id: 'parkour',
    gameId: 'parkour',
    name: 'B5 北大街 · 蓉城街区跑酷',
    shortName: '街区跑酷',
    icon: '🏃',
    accentHex: '#10b981',
    actionLabel: '蓉城街区跑酷 · 3D 实景疾行',
    statusText: '正在社区主干道跑酷',
    wx: 0,
    wz: -43.5,
    triggerRadiusM: 8.5,
    landmarkId: 'lm_plaza_center',
    available: true,
    npcBrief: '位于 B5 北大街入口，可在全社区真实街道和外环道上 3D 实景跑酷吃金币翻越障碍。',
  },
  {
    id: 'drone',
    gameId: 'drone',
    name: 'B5 口袋公园 · 蓉城穿越机坪',
    shortName: '高空穿越机',
    icon: '🛸',
    accentHex: '#06b6d4',
    actionLabel: '蓉城穿越机 · 立体穿环 / 云端狗斗',
    statusText: '正在社区上空飞穿越机',
    wx: -4,
    wz: 24,
    triggerRadiusM: 8.5,
    landmarkId: 'lm_plaza_center',
    available: true,
    npcBrief: '位于 B5 口袋公园起降坪，可操控 FPV 穿越机在社区楼宇高空穿环竞速或云端狗斗。',
  },
  {
    id: 'kart',
    gameId: 'kart',
    name: 'B5 北大街 · 蓉城卡丁车发车区',
    shortName: '蓉城卡丁车',
    icon: '🏎️',
    accentHex: '#f59e0b',
    actionLabel: '蓉城卡丁车 · 街区大风车 / 锦官云霄过山车',
    statusText: '正在飙蓉城卡丁车',
    wx: 20,
    wz: -43.5,
    triggerRadiusM: 8.5,
    landmarkId: 'lm_plaza_center',
    available: true,
    npcBrief: '位于 B5 北大街发车区，可在街区大风车与高空过山车「锦官云霄」两条赛道漂移氮气竞速，支持纪录幽灵车与 2~3 人联机约战。',
  },
  {
    id: 'zombie',
    gameId: 'zombie',
    name: 'B2 商圈 · 远古丧尸园瞭望台',
    shortName: '古园守望',
    icon: '🧟',
    accentHex: '#84cc16',
    actionLabel: '登上瞭望台 · 3D 实景守门打丧尸',
    statusText: '正在丧尸园瞭望台死守古尸潮',
    wx: 4.0,
    wz: -73.0,
    triggerRadiusM: 7.5,
    landmarkId: 'lm_zombie_park',
    available: true,
    npcBrief: '位于 B2 太平洋 IMAX 影城正南、甜心法式蛋糕坊正东的封闭古墓园，高墙铁网内关着 30 只跑不出来的远古丧尸；路过可隔栏敲铁门/扔生肉/火锅底料/鞭炮逗尸，也可登上西侧广场木质瞭望台用弹弓、朝天椒迫击炮、糯米符连弩、火油罐守门打丧尸。',
  },
  {
    id: 'breakout',
    gameId: 'breakout',
    name: 'B9 东南角 · 社畜突围应急点',
    shortName: '社畜突围',
    icon: '🎯',
    accentHex: '#ef4444',
    actionLabel: '社畜突围 · 第一人称实景枪战撤离',
    statusText: '正在玉林街区全城突围撤离',
    wx: 139.0,
    wz: 147.2,
    triggerRadiusM: 10.5,
    landmarkId: 'lm_breakout_start',
    available: true,
    npcBrief: '位于 B9 滨水公园东南角外环路口的战术应急集合点，可开启纯第一人称实景枪战「社畜突围」，限时孤身杀穿街区并乘天府观光电梯登顶写字楼停机坪撤离。',
  },
] as const;

export function getArcadeVenue(id: string): ArcadeVenueSpec | undefined {
  return ARCADE_VENUES.find((v) => v.id === id);
}

export function getArcadeVenueMapPos(venue: ArcadeVenueSpec): { x: number; y: number } {
  return {
    x: Math.round((venue.wx + DIORAMA_HALF_M) * DIORAMA_PX_PER_METER),
    y: Math.round((venue.wz + DIORAMA_HALF_M) * DIORAMA_PX_PER_METER),
  };
}

export interface PlayerArcadeActivity {
  venueId: ArcadeVenueId;
  label: string;
  streak?: number;
}

export interface ArcadeLeaderboardEntry {
  rank: number;
  accountId: string;
  displayName: string;
  score: number;
  metricLabel: string;
  earnedCash: number;
  createdAt: number;
}

export interface ArcadeSubmitRequest {
  venueId: ArcadeVenueId;
  modeKey: string;
  score: number;
  metricLabel: string;
  durationSec: number;
  wonRival?: string;
  streak?: number;
  highlightSummary?: string;
  ghostReplay?: KartGhostUploadPayload;
}

export interface ArcadeSubmitResponse {
  ok: boolean;
  earnedCash: number;
  pocketCash: number;
  isNewRecord: boolean;
  personalBest: number;
  leaderboard: ArcadeLeaderboardEntry[];
  highlightBroadcasted?: boolean;
  error?: string;
}

// =============================================================================
// 蓉城卡丁车：双赛道、幽灵车轨迹与 2-3 人轻量联机协议
// =============================================================================

export type KartTrackId = 'pinwheel' | 'coaster';
export type KartModeKey = 'pinwheel_1lap' | 'coaster_1lap';
export const DEFAULT_KART_TRACK_ID: KartTrackId = 'pinwheel';

export function kartModeKeyForTrack(trackId: KartTrackId): KartModeKey {
  return trackId === 'coaster' ? 'coaster_1lap' : 'pinwheel_1lap';
}

export function kartTrackLabel(trackId: KartTrackId): string {
  return trackId === 'coaster' ? '锦官云霄 · 高空过山车' : '蓉城大风车 · 实景街区';
}

export type KartPresetIdShared = 'crimson' | 'bamboo' | 'thunder';
export type KartDriverIdShared = 'shino' | 'male' | 'dark';
export type KartBoostKindShared = 'none' | 'mt1' | 'mt2' | 'mt3' | 'nitro' | 'pad' | 'trick';

/** Compact ghost frame: [timeMs, s*10, lateralD*100, y*100, yaw*1000, pitch*1000, bank*1000, slip*1000] */
export type KartGhostSampleTuple = [number, number, number, number, number, number, number, number];

export interface KartGhostUploadPayload {
  presetId: KartPresetIdShared;
  finishTimeMs: number;
  samples: KartGhostSampleTuple[];
}

export interface KartGhostReplayData {
  modeKey: KartModeKey;
  accountId: string;
  displayName: string;
  presetId: KartPresetIdShared;
  finishTimeMs: number;
  updatedAt: number;
  samples: KartGhostSampleTuple[];
}

export interface KartGhostsResponse {
  ok: boolean;
  personalBest: KartGhostReplayData | null;
  worldRecord: KartGhostReplayData | null;
}

export const KART_MP_MAX_PLAYERS = 3 as const;

export interface KartRoomMember {
  accountId: string;
  displayName: string;
  presetId: KartPresetIdShared;
  driverId: KartDriverIdShared;
  ready: boolean;
  finished: boolean;
  finishTimeMs: number | null;
  place: 1 | 2 | 3 | null;
  dnf: boolean;
}

export interface KartAiStanding {
  id: 'ai_rival';
  name: string;
  presetId: KartPresetIdShared;
  driverId: KartDriverIdShared;
  finished: boolean;
  finishTimeMs: number | null;
}

export interface KartRoomSnapshot {
  roomId: string;
  hostAccountId: string;
  trackId: KartTrackId;
  status: 'lobby' | 'racing' | 'finished';
  maxPlayers: typeof KART_MP_MAX_PLAYERS;
  members: KartRoomMember[];
  /** Authoritative grid order from front (P1) to back (P3); includes 'ai_rival' when 2 humans race. */
  gridOrder: string[];
  /** Server epoch ms when 3-2-1 countdown starts. */
  countdownStartServerMs: number | null;
  /** Server epoch ms at packet emit time for client clock-offset sync. */
  serverNowMs: number;
  aiFiller: KartAiStanding | null;
}

export interface KartTelemetryPacket {
  racerId: string;
  x: number;
  y: number;
  z: number;
  hopY: number;
  moveYaw: number;
  pitch: number;
  bankAngle: number;
  slipAngle: number;
  speed: number;
  steerVisual: number;
  wheelSpin: number;
  drifting: boolean;
  driftDir: -1 | 0 | 1;
  driftTier: 0 | 1 | 2 | 3;
  boostKind: KartBoostKindShared;
  drafting: boolean;
  onCurb: boolean;
  airborne: boolean;
  ghost: boolean;
  progressS: number;
  lateralD: number;
  finished: boolean;
  finishTimeMs: number;
}

export interface KartRoomInvite {
  roomId: string;
  hostAccountId: string;
  hostName: string;
  trackId: KartTrackId;
  memberCount: number;
  maxPlayers: typeof KART_MP_MAX_PLAYERS;
  createdAt: number;
}

// =============================================================================
// 社区荣耀巨幕 & 破纪录庆典（11 个核心硬核榜位 + 延迟同步全服庆典协议）
// =============================================================================

export type HonorSlotId =
  | 'basketball_shootout'
  | 'basketball_duel_hard'
  | 'fishing_weight'
  | 'rhythm_plaza_hard'
  | 'rhythm_concert_hard'
  | 'parkour_loop'
  | 'drone_ring_rush'
  | 'drone_dogfight'
  | 'kart_pinwheel'
  | 'kart_coaster'
  | 'zombie_siege'
  | 'breakout_extract';

export interface HonorBoardSlotSpec {
  id: HonorSlotId;
  venueId: ArcadeVenueId;
  gameId: ArcadeGameId;
  modeKeys: readonly string[];
  title: string;
  shortTitle: string;
  venueName: string;
  icon: string;
  accentHex: string;
  minRecordScore: number;
}

export const HONOR_BILLBOARD_DURATION_MS = 45_000;
export const HONOR_FIREWORKS_DURATION_MS = 30_000;
export const HONOR_PENDING_TTL_MS = 5 * 60_000;

export const HONOR_BOARD_SLOTS: readonly HonorBoardSlotSpec[] = [
  {
    id: 'basketball_shootout',
    venueId: 'basketball',
    gameId: 'basketball',
    modeKeys: ['shootout_60s'],
    title: '街角球场 · 60秒投篮王',
    shortTitle: '60秒投篮王',
    venueName: 'B5 街角篮球场',
    icon: '🏀',
    accentHex: '#f97316',
    minRecordScore: 12,
  },
  {
    id: 'basketball_duel_hard',
    venueId: 'basketball',
    gameId: 'basketball',
    modeKeys: ['duel_hard'],
    title: '街角球场 · 困难斗牛王',
    shortTitle: '困难斗牛王',
    venueName: 'B5 街角篮球场',
    icon: '🔥',
    accentHex: '#fb923c',
    minRecordScore: 12,
  },
  {
    id: 'fishing_weight',
    venueId: 'fishing',
    gameId: 'fishing',
    modeKeys: ['catch_weight'],
    title: '滨水钓鱼 · 巨物鱼王',
    shortTitle: '滨水巨物鱼王',
    venueName: 'B9 滨水栈道钓位',
    icon: '🎣',
    accentHex: '#0ea5e9',
    minRecordScore: 1500,
  },
  {
    id: 'rhythm_plaza_hard',
    venueId: 'rhythm_plaza',
    gameId: 'rhythm',
    modeKeys: ['plaza_disco_hard', 'plaza_swing_hard', 'plaza_suona_hard'],
    title: '夜市坝坝舞 · 困难舞王',
    shortTitle: '夜市困难舞王',
    venueName: 'B5 口袋公园',
    icon: '💃',
    accentHex: '#ec4899',
    minRecordScore: 500_000,
  },
  {
    id: 'rhythm_concert_hard',
    venueId: 'rhythm_concert',
    gameId: 'rhythm',
    modeKeys: ['concert_breeze_hard', 'concert_rain_piano_hard', 'concert_starlight_hard'],
    title: '蓉城民谣夜 · 困难琴王',
    shortTitle: '民谣困难琴王',
    venueName: 'B3 音乐厅广场',
    icon: '🎵',
    accentHex: '#a855f7',
    minRecordScore: 500_000,
  },
  {
    id: 'parkour_loop',
    venueId: 'parkour',
    gameId: 'parkour',
    modeKeys: ['endless_loop'],
    title: '街区跑酷 · 疾行榜首',
    shortTitle: '街区跑酷榜首',
    venueName: 'B5 北大街跑酷',
    icon: '🏃',
    accentHex: '#10b981',
    minRecordScore: 1500,
  },
  {
    id: 'drone_ring_rush',
    venueId: 'drone',
    gameId: 'drone',
    modeKeys: ['ring_rush'],
    title: '高空穿越机 · 穿环竞速王',
    shortTitle: '穿环竞速王',
    venueName: 'B5 穿越机坪',
    icon: '🛸',
    accentHex: '#06b6d4',
    minRecordScore: 1500,
  },
  {
    id: 'drone_dogfight',
    venueId: 'drone',
    gameId: 'drone',
    modeKeys: ['dogfight'],
    title: '高空穿越机 · 云端狗斗王',
    shortTitle: '云端狗斗王',
    venueName: 'B5 穿越机坪',
    icon: '⚡',
    accentHex: '#38bdf8',
    minRecordScore: 1500,
  },
  {
    id: 'kart_pinwheel',
    venueId: 'kart',
    gameId: 'kart',
    modeKeys: ['pinwheel_1lap'],
    title: '蓉城卡丁车 · 大风车最速',
    shortTitle: '大风车最速',
    venueName: 'B5 北大街发车区',
    icon: '🏎️',
    accentHex: '#f59e0b',
    minRecordScore: 450_000,
  },
  {
    id: 'kart_coaster',
    venueId: 'kart',
    gameId: 'kart',
    modeKeys: ['coaster_1lap'],
    title: '蓉城卡丁车 · 锦官云霄最速',
    shortTitle: '锦官云霄最速',
    venueName: 'B5 北大街发车区',
    icon: '🎢',
    accentHex: '#eab308',
    minRecordScore: 450_000,
  },
  {
    id: 'zombie_siege',
    venueId: 'zombie',
    gameId: 'zombie',
    modeKeys: ['watchtower_siege'],
    title: '古园守望 · 护园战神',
    shortTitle: '古园护园战神',
    venueName: 'B2 远古丧尸园',
    icon: '🧟',
    accentHex: '#84cc16',
    minRecordScore: 1500,
  },
  {
    id: 'breakout_extract',
    venueId: 'breakout',
    gameId: 'breakout',
    modeKeys: ['helipad_extract'],
    title: '社畜突围 · 极限撤离王',
    shortTitle: '社畜突围王',
    venueName: 'B9 东南角应急点',
    icon: '🎯',
    accentHex: '#ef4444',
    minRecordScore: 1500,
  },
] as const;

export function matchHonorBoardSlot(gameId: ArcadeGameId, modeKey: string): HonorBoardSlotSpec | undefined {
  return HONOR_BOARD_SLOTS.find((s) => s.gameId === gameId && s.modeKeys.includes(modeKey));
}

export interface HonorChampionSlot {
  slotId: HonorSlotId;
  champion: ArcadeLeaderboardEntry | null;
  top3: ArcadeLeaderboardEntry[];
}

export interface HonorPersonalBestEntry {
  score: number;
  metricLabel: string;
}

export interface RecordCelebrationEvent {
  id: string;
  slotId: HonorSlotId;
  venueId: ArcadeVenueId;
  gameId: ArcadeGameId;
  slotTitle: string;
  shortTitle: string;
  icon: string;
  accentHex: string;
  accountId: string;
  displayName: string;
  score: number;
  metricLabel: string;
  prevRecordScore: number;
  prevChampionName: string | null;
  startedAt: number;
  billboardDurationMs: number;
  fireworksDurationMs: number;
}

export interface HonorWorldState {
  slots: HonorChampionSlot[];
  activeCelebration: RecordCelebrationEvent | null;
  serverNowMs: number;
}

export interface HonorBoardResponse {
  ok: boolean;
  slots: HonorChampionSlot[];
  personalBests: Partial<Record<HonorSlotId, HonorPersonalBestEntry>>;
}
