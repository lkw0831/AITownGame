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
  | 'mecha';
export type ArcadeGameId = 'basketball' | 'fishing' | 'rhythm' | 'cinema' | 'parkour' | 'drone' | 'kart' | 'zombie' | 'mecha';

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
    actionLabel: '蓉城卡丁车 · 全城大风车极速赛',
    statusText: '正在社区主干道飙卡丁车',
    wx: 20,
    wz: -43.5,
    triggerRadiusM: 8.5,
    landmarkId: 'lm_plaza_center',
    available: true,
    npcBrief: '位于 B5 北大街发车区，可在社区全城街道漂移氮气飙卡丁车，还支持 2~3 人联机约战。',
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
    wx: 34.5,
    wz: -60.5,
    triggerRadiusM: 7.5,
    landmarkId: 'lm_zombie_park',
    available: true,
    npcBrief: '位于 B2 太平洋 IMAX 影城正南、甜心法式蛋糕坊正东的封闭古墓园，高墙铁网内关着 30 只跑不出来的远古丧尸；路过可隔栏敲铁门/扔生肉/火锅底料/鞭炮逗尸，也可登上东南角木质瞭望台用弹弓、朝天椒迫击炮、糯米符连弩、火油罐守门打丧尸。',
  },
  {
    id: 'mecha',
    gameId: 'mecha',
    name: 'B1 川电04号 · 秘密巨型机甲井',
    shortName: '巨型机甲',
    icon: '🤖',
    accentHex: '#dc2626',
    actionLabel: '进入地下整备井 · 启动 13 米猎人巨型机甲',
    statusText: '正在驾驶 13 米猎人巨型机甲守卫全城',
    wx: -76,
    wz: -63.5,
    triggerRadiusM: 8.5,
    landmarkId: 'lm_mecha_silo',
    available: true,
    npcBrief: '位于 B1 天府科创写字楼东南角广场、表面伪装成「川电 04 号老式变电站」的秘密地下整备井，井下常驻一台 13 米高环太平洋风格重装猎人巨型机甲；平时可隔栅试亮驾驶舱舷窗、放蒸汽、鸣警报，任意一名街坊进入独占驾驶舱后，全社区都会实时看到它液压开盖缓缓升过楼顶、踩着主干道用导弹、烈焰铁拳和胸口热能炮迎战天降陨石与玄铁炎龙。',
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
// 蓉城卡丁车 2-3 人轻量联机协议
// =============================================================================

export type KartPresetIdShared = 'crimson' | 'bamboo' | 'thunder';
export type KartDriverIdShared = 'shino' | 'male' | 'dark';
export type KartBoostKindShared = 'none' | 'mt1' | 'mt2' | 'mt3' | 'nitro' | 'pad';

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
  z: number;
  hopY: number;
  moveYaw: number;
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
  memberCount: number;
  maxPlayers: typeof KART_MP_MAX_PLAYERS;
  createdAt: number;
}

// =============================================================================
// B1 秘密地下整备井 · 川剧红脸巨型机甲 全服共享实景同步协议 (ADR 0023)
// =============================================================================

export type MechaWorldPhase = 'idle' | 'rising' | 'fighting' | 'victory' | 'defeat' | 'descending';

export type MechaEnemyKind = 'meteor' | 'bird' | 'kaiju' | 'boss';

export interface MechaEnemySyncItem {
  id: number;
  kind: MechaEnemyKind;
  x: number;
  y: number;
  z: number;
  yaw: number;
  hpRatio: number;
  hitFlash: boolean;
}

export interface MechaShockwaveEvent {
  seq: number;
  x: number;
  z: number;
  radius: number;
  power: number;
  kind: 'stomp' | 'punch' | 'meteor' | 'fire';
}

export interface MechaWorldSnapshot {
  phase: MechaWorldPhase;
  pilotAccountId: string | null;
  pilotName: string | null;
  /** 0 = closed hatch, 1 = fully opened hydraulic hatch */
  hatchOpen: number;
  /** World pose of the 13m Crimson Opera Mecha */
  x: number;
  y: number;
  z: number;
  yaw: number;
  aimYaw: number;
  walkCycle: number;
  moving: boolean;
  dashing: boolean;
  punchTimer: number;
  fireBreathActive: boolean;
  fireTargetX: number;
  fireTargetY: number;
  fireTargetZ: number;
  wave: number;
  cityIntegrity: number;
  mechaHpRatio: number;
  score: number;
  bossHpRatio: number;
  enemies: MechaEnemySyncItem[];
  /** Latest shockwave emitted since previous snapshot (consumed once per seq on spectators) */
  shockwave: MechaShockwaveEvent | null;
  serverNowMs: number;
}
