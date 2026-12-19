import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import {
  CHAT_WHISPER_RADIUS_PX,
  DIORAMA_HALF_M,
  DIORAMA_PX_PER_METER,
  DIORAMA_ZOMBIE_PARK,
  PUBLIC_GROUP_ID,
  createDioramaTownMap,
  getArcadeVenue,
  getArcadeVenueMapPos,
  type AccountProfile,
  type ArcadeVenueId,
  type ChatMessage,
  type CinemaMarqueeState,
  type DeliveryOrder,
  type DeliveryReceivedPayload,
  type FamiliarityLabel,
  type Gender,
  type HonorChampionSlot,
  type HonorWorldState,
  type InteractionSlot,
  type KartRoomInvite,
  type LiveStageRadioState,
  type NowShowingMovie,
  type OutfitColorId,
  type PhoneMessage,
  type PhonePlayerContact,
  type PhoneThread,
  type PhoneTypingEvent,
  type PlayerFollowNoticeEvent,
  type PlayerPresenceEvent,
  type PlayerSnapshot,
  type RecordCelebrationEvent,
  type ResidentSnapshot,
  type RomanceLabel,
  type StreetFeedItem,
  type StreetLifeSnapshot,
  type TownClockState,
  type TownMap,
} from '@aitown/shared';
import {
  AUTH_TOKEN_KEY,
  acknowledgeDeliveriesApi,
  createPhoneGroup,
  deletePhoneGroup,
  fetchCinemaNowShowing,
  fetchCurrentAccount,
  fetchPhoneMessages,
  fetchTownMap,
  followPlayerApi,
  knockResidentApi,
  leavePhoneGroup,
  markPhoneThreadRead,
  openPhoneDm,
  openPhonePlayerDm,
  placeDeliveryOrderApi,
  unfollowPlayerApi,
  updateAccountProfile,
  updatePhoneGroup,
} from './api.js';
import { LiveStageAudioEngine } from './audio/liveStageAudio.js';
import { AuthGate } from './components/AuthGate.js';
import { BasketballArcadeOverlay } from './components/arcade/BasketballArcadeOverlay.js';
import { BreakoutOverlay } from './components/arcade/BreakoutOverlay.js';
import { CinemaArcadeModal } from './components/arcade/CinemaArcadeModal.js';
import { DroneArcadeOverlay } from './components/arcade/DroneArcadeOverlay.js';
import { FishingArcadeModal } from './components/arcade/FishingArcadeModal.js';
import { KartArcadeOverlay } from './components/arcade/KartArcadeOverlay.js';
import { ParkourArcadeOverlay } from './components/arcade/ParkourArcadeOverlay.js';
import { RhythmArcadeModal } from './components/arcade/RhythmArcadeModal.js';
import { ZombieDefenseOverlay } from './components/arcade/ZombieDefenseOverlay.js';
import { BulletinBoardModal } from './components/BulletinBoardModal.js';
import { HonorBoardModal } from './components/HonorBoardModal.js';
import { ChatPanel, type ChatTarget, type ChatTargetOption } from './components/ChatPanel.js';
import {
  NotificationLayer,
  playSoftAlertChime,
  type NonIntrusiveAlertItem,
  type SystemNoticeItem,
  type SystemNoticeTone,
} from './components/NotificationLayer.js';
import { ResidentDebugDrawer } from './components/ResidentDebugDrawer.js';
import { Minimap } from './components/Minimap.js';
import { ResidentDirectory, isResidentEventActive } from './components/ResidentDirectory.js';
import { TopBar, type LightingMode } from './components/TopBar.js';
import { TownPhone, type PhoneAppId } from './components/TownPhone.js';
import { FirstPersonHud, ViewModePickerModal } from './components/ViewModeOverlay.js';
import type {
  AvatarState,
  CameraViewMode,
  FirstPersonHudState,
  NearAction,
} from './engine/stageTypes.js';
import { BoutiqueDioramaStage } from './diorama/BoutiqueDioramaStage.js';
import type { DioramaTimeOfDay } from './diorama/dioramaPalette.js';

/** Replace items whose key matches an update and append new ones, preserving order of existing items. */
function mergeById<T>(current: T[], updates: T[], key: (item: T) => string): T[] {
  if (updates.length === 0) return current;
  const byKey = new Map(updates.map((u) => [key(u), u]));
  const merged = current.map((item) => {
    const k = key(item);
    const next = byKey.get(k);
    if (next) byKey.delete(k);
    return next ?? item;
  });
  return byKey.size > 0 ? [...merged, ...byKey.values()] : merged;
}

function isInputFocused(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.tagName === 'INPUT' ||
    target.tagName === 'TEXTAREA' ||
    target.tagName === 'SELECT' ||
    target.isContentEditable
  );
}

const VIEW_MODE_STORAGE_KEY = 'aitown_view_mode';
const DESKTOP_NOTIFY_STORAGE_KEY = 'aitown_desktop_notify';
const ALERT_CHIME_COOLDOWN_MS = 6000;
const SYSTEM_NOTICE_TTL_MS = 4000;
const ALERT_CARD_TTL_MS = 5000;

function sortPhoneContacts(list: PhonePlayerContact[]): PhonePlayerContact[] {
  return [...list].sort((a, b) => {
    const aFollow = a.following ? 1 : 0;
    const bFollow = b.following ? 1 : 0;
    if (aFollow !== bFollow) return bFollow - aFollow;
    if (a.following && b.following) {
      const aOn = a.online ? 1 : 0;
      const bOn = b.online ? 1 : 0;
      if (aOn !== bOn) return bOn - aOn;
    }
    return a.displayName.localeCompare(b.displayName, 'zh-CN');
  });
}

function readSavedViewMode(): CameraViewMode {
  const saved = localStorage.getItem(VIEW_MODE_STORAGE_KEY);
  return saved === 'third_person' ? 'third_person' : 'first_person';
}

export function App() {
  const containerRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<BoutiqueDioramaStage | null>(null);
  const [dioramaTimeMode, setDioramaTimeMode] = useState<DioramaTimeOfDay | 'auto'>('auto');
  const socketRef = useRef<Socket | null>(null);
  const cinemaMoviesRef = useRef<NowShowingMovie[]>([]);
  const liveAudioRef = useRef<LiveStageAudioEngine | null>(null);
  const liveMusicStateRef = useRef<LiveStageRadioState | null>(null);

  const [townMap, setTownMap] = useState<TownMap>(() => createDioramaTownMap());
  const [loaded, setLoaded] = useState(false);

  // Auth state
  const [authReady, setAuthReady] = useState(false);
  const [token, setToken] = useState<string | null>(() => localStorage.getItem(AUTH_TOKEN_KEY));
  const [account, setAccount] = useState<AccountProfile | null>(null);
  const [kickedReason, setKickedReason] = useState<string | null>(null);

  // Stage & UI state
  const [viewMode, setViewMode] = useState<CameraViewMode>(() => readSavedViewMode());
  const viewModeRef = useRef<CameraViewMode>(viewMode);
  viewModeRef.current = viewMode;
  const [showViewPicker, setShowViewPicker] = useState(false);
  const [fpHud, setFpHud] = useState<FirstPersonHudState>({ headingDeg: 0, pointerLocked: false });
  const [lightingMode, setLightingMode] = useState<LightingMode>('auto');
  const [clock, setClock] = useState<TownClockState | null>(null);
  const [runMode, setRunMode] = useState(false);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(0.25);
  const [liveMusicEnabled, setLiveMusicEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem('aitown.liveMusicEnabled') !== '0';
    } catch {
      return true;
    }
  });
  const [liveMusicState, setLiveMusicState] = useState<LiveStageRadioState | null>(null);
  const [avatar, setAvatar] = useState<AvatarState>(() => {
    const plaza = townMap.landmarks.find((l) => l.id === 'lm_plaza_center');
    return {
      x: plaza?.x ?? DIORAMA_HALF_M * DIORAMA_PX_PER_METER,
      y: plaza?.y ?? DIORAMA_HALF_M * DIORAMA_PX_PER_METER,
      floor: 1,
      facing: 'down',
    };
  });
  const [nearAction, setNearAction] = useState<NearAction>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [remotePlayers, setRemotePlayers] = useState<PlayerSnapshot[]>([]);
  const [residents, setResidents] = useState<ResidentSnapshot[]>([]);
  // Latest merged world state from world:init / world:snapshot / world:delta (kept even while an arcade game freezes the UI)
  const worldRef = useRef<{
    players: PlayerSnapshot[];
    residents: ResidentSnapshot[];
    occupiedSlots: Record<string, string>;
  }>({ players: [], residents: [], occupiedSlots: {} });
  const uiSyncLastAtRef = useRef(0);
  const uiSyncTimerRef = useRef<number | null>(null);
  const [familiarity, setFamiliarity] = useState<Record<string, FamiliarityLabel>>({});
  const [romance, setRomance] = useState<Record<string, RomanceLabel>>({});
  const [showResidents, setShowResidents] = useState(false);
  const [showDebugDrawer, setShowDebugDrawer] = useState(false);
  const [showBulletinBoard, setShowBulletinBoard] = useState(false);
  const [showHonorBoard, setShowHonorBoard] = useState(false);
  const [honorSlots, setHonorSlots] = useState<HonorChampionSlot[]>([]);
  const honorWorldRef = useRef<HonorWorldState | null>(null);
  const streetLifeRef = useRef<StreetLifeSnapshot | null>(null);
  const [celebrationBanner, setCelebrationBanner] = useState<RecordCelebrationEvent | null>(null);
  const celebrationBannerTimerRef = useRef<number | null>(null);
  const [activeArcadeVenue, setActiveArcadeVenue] = useState<ArcadeVenueId | null>(null);
  const activeArcadeRef = useRef<ArcadeVenueId | null>(null);
  activeArcadeRef.current = activeArcadeVenue;
  const [kartInvite, setKartInvite] = useState<KartRoomInvite | null>(null);
  const [autoJoinKartRoomId, setAutoJoinKartRoomId] = useState<string | null>(null);
  const handleConsumeKartAutoJoin = useCallback(() => setAutoJoinKartRoomId(null), []);

  // world:delta keeps merging into worldRef while an arcade game freezes the town UI; re-sync on exit
  useEffect(() => {
    if (activeArcadeVenue) return;
    const w = worldRef.current;
    if (w.players.length === 0 && w.residents.length === 0) return;
    setRemotePlayers(w.players);
    setResidents(w.residents);
    stageRef.current?.syncRemotePlayers(w.players, w.occupiedSlots);
    stageRef.current?.syncResidents(w.residents);
    if (streetLifeRef.current) {
      stageRef.current?.syncStreetLife(streetLifeRef.current);
    }
  }, [activeArcadeVenue]);
  const [indoorRoster, setIndoorRoster] = useState<{
    buildingId: string;
    buildingName: string;
    residents: ResidentSnapshot[];
  } | null>(null);

  // Town Phone (Mini-OS) & Public Street Feed state
  const [showPhone, setShowPhone] = useState(false);
  const [phoneApp, setPhoneApp] = useState<PhoneAppId | 'home'>('wechat');
  const [phoneThreads, setPhoneThreads] = useState<PhoneThread[]>([]);
  const [phoneContacts, setPhoneContacts] = useState<PhonePlayerContact[]>([]);
  const [activePhoneThreadId, setActivePhoneThreadId] = useState<string | null>(null);
  const [phoneMessagesByThread, setPhoneMessagesByThread] = useState<Record<string, PhoneMessage[]>>({});
  const [phoneUnreadByThread, setPhoneUnreadByThread] = useState<Record<string, number>>({});
  const [phoneTypingByThread, setPhoneTypingByThread] = useState<Record<string, PhoneTypingEvent[]>>({});
  const [streetFeed, setStreetFeed] = useState<StreetFeedItem[]>([]);
  const [deliveryOrders, setDeliveryOrders] = useState<DeliveryOrder[]>([]);
  const [deliveryUnreadCount, setDeliveryUnreadCount] = useState(0);
  const showPhoneRef = useRef(false);
  const phoneAppRef = useRef<PhoneAppId | 'home'>('wechat');
  const activePhoneThreadRef = useRef<string | null>(null);
  const loadedPhoneThreadsRef = useRef<Set<string>>(new Set());
  const [chatTarget, setChatTarget] = useState<ChatTarget>({ kind: 'nearby' });
  const [chatFocusSignal, setChatFocusSignal] = useState(0);
  const [sendingTalk, setSendingTalk] = useState(false);
  const [streetUnreadCount, setStreetUnreadCount] = useState(0);
  const [highlightedChatIds, setHighlightedChatIds] = useState<Set<number>>(() => new Set());
  const chatCollapsedRef = useRef(false);
  const chatInputFocusedRef = useRef(false);
  const lastStreetSentRef = useRef<{ at: number; targetId: string | null }>({ at: 0, targetId: null });
  const [systemNotices, setSystemNotices] = useState<SystemNoticeItem[]>([]);
  const noticeSeqRef = useRef(0);
  const noticeTimersRef = useRef<Map<number, number>>(new Map());
  const [alerts, setAlerts] = useState<NonIntrusiveAlertItem[]>([]);
  const alertSeqRef = useRef(0);
  const alertTimersRef = useRef<Map<string, number>>(new Map());
  const lastChimeAtRef = useRef(0);
  const missedInArcadeRef = useRef<{ phone: number; street: number }>({ phone: 0, street: 0 });
  const prevArcadeVenueRef = useRef<ArcadeVenueId | null>(null);
  const [pointerLocked, setPointerLocked] = useState(false);
  const desktopNotifySupported = typeof window !== 'undefined' && 'Notification' in window;
  const [desktopNotifyEnabled, setDesktopNotifyEnabled] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !('Notification' in window)) return false;
    return (
      localStorage.getItem(DESKTOP_NOTIFY_STORAGE_KEY) === '1' &&
      Notification.permission === 'granted'
    );
  });
  const desktopNotifyRef = useRef(desktopNotifyEnabled);
  desktopNotifyRef.current = desktopNotifyEnabled;
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const phoneThreadsRef = useRef<PhoneThread[]>([]);
  phoneThreadsRef.current = phoneThreads;
  const residentsRef = useRef<ResidentSnapshot[]>([]);
  residentsRef.current = residents;
  const baseDocTitleRef = useRef<string>(
    typeof document !== 'undefined' && document.title ? document.title : '成都烟火社区',
  );
  const lastActivityEmitRef = useRef(0);

  const isNight =
    lightingMode === 'night'
      ? true
      : lightingMode === 'day'
        ? false
        : Boolean(clock?.isNightByClock);

  const nearbyTargets = useMemo<ChatTargetOption[]>(() => {
    const items: Array<ChatTargetOption & { dist: number }> = [];
    for (const r of residents) {
      if (r.floor !== avatar.floor) continue;
      const dist = Math.hypot(r.x - avatar.x, r.y - avatar.y);
      if (dist <= CHAT_WHISPER_RADIUS_PX) {
        items.push({
          kind: 'resident',
          id: r.residentId,
          name: r.nickname,
          badge: romance[r.residentId] ?? familiarity[r.residentId] ?? '陌生面孔',
          thinking: r.thinking,
          actionPose: r.actionPose,
          dist,
        });
      }
    }
    for (const p of remotePlayers) {
      if (p.accountId === account?.id || p.floor !== avatar.floor) continue;
      const dist = Math.hypot(p.x - avatar.x, p.y - avatar.y);
      if (dist <= CHAT_WHISPER_RADIUS_PX) {
        items.push({
          kind: 'player',
          id: p.accountId,
          name: p.displayName,
          badge: '玩家',
          dist,
        });
      }
    }
    items.sort((a, b) => a.dist - b.dist);
    return items.map(({ dist: _d, ...rest }) => rest);
  }, [residents, remotePlayers, avatar.floor, avatar.x, avatar.y, familiarity, romance, account?.id]);

  // Reset whisper target back to 'nearby' if the target moves out of range or leaves
  useEffect(() => {
    if (chatTarget.kind === 'nearby' || sendingTalk) return;
    const stillNear = nearbyTargets.some(
      (t) => t.kind === chatTarget.kind && t.id === chatTarget.id,
    );
    if (!stillNear) {
      setChatTarget({ kind: 'nearby' });
    }
  }, [chatTarget, nearbyTargets, sendingTalk]);

  const showToast = useCallback((text: string, tone: SystemNoticeTone = 'info') => {
    const id = ++noticeSeqRef.current;
    setSystemNotices((prev) => {
      const next = [...prev, { id, text, tone }];
      if (next.length > 3) {
        const dropped = next.slice(0, next.length - 3);
        for (const d of dropped) {
          const t = noticeTimersRef.current.get(d.id);
          if (t) {
            window.clearTimeout(t);
            noticeTimersRef.current.delete(d.id);
          }
        }
        return next.slice(-3);
      }
      return next;
    });
    const timer = window.setTimeout(() => {
      noticeTimersRef.current.delete(id);
      setSystemNotices((prev) => prev.filter((item) => item.id !== id));
    }, SYSTEM_NOTICE_TTL_MS);
    noticeTimersRef.current.set(id, timer);
  }, []);

  const dismissAlert = useCallback((mergeKey: string) => {
    const t = alertTimersRef.current.get(mergeKey);
    if (t) {
      window.clearTimeout(t);
      alertTimersRef.current.delete(mergeKey);
    }
    setAlerts((prev) => prev.filter((a) => a.mergeKey !== mergeKey));
  }, []);

  const pushAlert = useCallback(
    (input: Omit<NonIntrusiveAlertItem, 'id' | 'count'>) => {
      const id = ++alertSeqRef.current;
      setAlerts((prev) => {
        const existing = prev.find((a) => a.mergeKey === input.mergeKey);
        if (existing) {
          const updated: NonIntrusiveAlertItem = {
            ...existing,
            ...input,
            id,
            count: existing.count + 1,
          };
          return [...prev.filter((a) => a.mergeKey !== input.mergeKey), updated];
        }
        const next = [...prev, { ...input, id, count: 1 }];
        if (next.length > 2) {
          const dropped = next.slice(0, next.length - 2);
          for (const d of dropped) {
            const oldTimer = alertTimersRef.current.get(d.mergeKey);
            if (oldTimer) {
              window.clearTimeout(oldTimer);
              alertTimersRef.current.delete(d.mergeKey);
            }
          }
          return next.slice(-2);
        }
        return next;
      });
      const prevTimer = alertTimersRef.current.get(input.mergeKey);
      if (prevTimer) window.clearTimeout(prevTimer);
      const timer = window.setTimeout(() => {
        alertTimersRef.current.delete(input.mergeKey);
        setAlerts((prev) => prev.filter((a) => a.mergeKey !== input.mergeKey));
      }, ALERT_CARD_TTL_MS);
      alertTimersRef.current.set(input.mergeKey, timer);

      const venue = activeArcadeRef.current;
      if (venue) {
        if (input.kind === 'street') missedInArcadeRef.current.street += 1;
        else missedInArcadeRef.current.phone += 1;
      }

      // Soft chime with 6s global cooldown; auto-silenced in Rhythm & Cinema venues
      const chimeSilenced =
        mutedRef.current ||
        venue === 'rhythm_plaza' ||
        venue === 'rhythm_concert' ||
        venue === 'cinema';
      const now = Date.now();
      if (!chimeSilenced && now - lastChimeAtRef.current >= ALERT_CHIME_COOLDOWN_MS) {
        lastChimeAtRef.current = now;
        playSoftAlertChime();
      }

      // Background tab title + optional Browser Desktop Notification
      if (typeof document !== 'undefined' && document.hidden) {
        document.title = `【有人找你】${baseDocTitleRef.current}`;
        if (
          desktopNotifyRef.current &&
          'Notification' in window &&
          Notification.permission === 'granted'
        ) {
          try {
            const note = new Notification(`${input.senderName} · ${input.sourceLabel}`, {
              body: input.preview.slice(0, 60),
              tag: input.mergeKey,
            });
            note.onclick = () => {
              window.focus();
              note.close();
            };
          } catch {
            // Ignore OS/browser notification restrictions
          }
        }
      }
    },
    [],
  );

  // Track browser pointer lock universally (First-Person roaming, Drone, Breakout)
  useEffect(() => {
    const onChange = () => setPointerLocked(Boolean(document.pointerLockElement));
    document.addEventListener('pointerlockchange', onChange);
    return () => document.removeEventListener('pointerlockchange', onChange);
  }, []);

  // Show a concise summary toast when returning from an arcade game with missed alerts
  useEffect(() => {
    const prev = prevArcadeVenueRef.current;
    prevArcadeVenueRef.current = activeArcadeVenue;
    if (prev && !activeArcadeVenue) {
      const { phone, street } = missedInArcadeRef.current;
      missedInArcadeRef.current = { phone: 0, street: 0 };
      const parts: string[] = [];
      if (phone > 0) parts.push(`${phone} 条微聊`);
      if (street > 0) parts.push(`${street} 条街面搭话`);
      if (parts.length > 0) {
        showToast(`刚才游戏期间收到 ${parts.join('、')}`, 'info');
      }
    }
  }, [activeArcadeVenue, showToast]);

  // Client activity heartbeat (keeps 5-min Idle Offline accurate during UI/arcade/cinema & wakes immediately on return)
  useEffect(() => {
    if (!account) return;
    const emitActivity = (force = false) => {
      const sock = socketRef.current;
      if (!sock?.connected) return;
      const now = Date.now();
      if (!force && now - lastActivityEmitRef.current < 25_000) return;
      lastActivityEmitRef.current = now;
      sock.emit('player:activity');
    };
    const onUserInput = () => emitActivity(false);
    const onReturn = () => {
      if (!document.hidden) {
        document.title = baseDocTitleRef.current;
        emitActivity(true);
      }
    };
    window.addEventListener('pointerdown', onUserInput, { passive: true });
    window.addEventListener('keydown', onUserInput, { passive: true });
    window.addEventListener('wheel', onUserInput, { passive: true });
    window.addEventListener('touchstart', onUserInput, { passive: true });
    window.addEventListener('focus', onReturn);
    document.addEventListener('visibilitychange', onReturn);
    const cinemaWatchTimer = window.setInterval(() => {
      if (activeArcadeRef.current !== 'cinema') return;
      const video = document.querySelector('video');
      if (video && !video.paused && !video.ended) {
        emitActivity(true);
      }
    }, 30_000);
    return () => {
      window.removeEventListener('pointerdown', onUserInput);
      window.removeEventListener('keydown', onUserInput);
      window.removeEventListener('wheel', onUserInput);
      window.removeEventListener('touchstart', onUserInput);
      window.removeEventListener('focus', onReturn);
      document.removeEventListener('visibilitychange', onReturn);
      window.clearInterval(cinemaWatchTimer);
    };
  }, [account?.id]);

  // Validate saved auth token on boot
  useEffect(() => {
    let active = true;
    const savedToken = localStorage.getItem(AUTH_TOKEN_KEY);
    if (!savedToken) {
      setAuthReady(true);
      return;
    }
    fetchCurrentAccount(savedToken)
      .then((acc) => {
        if (!active) return;
        if (acc) {
          setToken(savedToken);
          setAccount(acc);
        } else {
          localStorage.removeItem(AUTH_TOKEN_KEY);
          setToken(null);
        }
        setAuthReady(true);
      })
      .catch(() => {
        if (active) setAuthReady(true);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    showPhoneRef.current = showPhone;
  }, [showPhone]);
  useEffect(() => {
    phoneAppRef.current = phoneApp;
  }, [phoneApp]);
  useEffect(() => {
    activePhoneThreadRef.current = activePhoneThreadId;
  }, [activePhoneThreadId]);

  const activeEventCount = useMemo(
    () => residents.filter(isResidentEventActive).length,
    [residents],
  );
  const phoneUnreadCount = useMemo(
    () =>
      phoneThreads.reduce((sum, t) => {
        if (t.id === PUBLIC_GROUP_ID) return sum;
        return sum + (phoneUnreadByThread[t.id] ?? 0);
      }, 0),
    [phoneThreads, phoneUnreadByThread],
  );
  const phoneHasPublicUnread = useMemo(
    () => (phoneUnreadByThread[PUBLIC_GROUP_ID] ?? 0) > 0,
    [phoneUnreadByThread],
  );

  // Load persisted town_map.json on boot
  useEffect(() => {
    let active = true;
    fetchCinemaNowShowing()
      .then((st) => {
        if (!active || st.movies.length === 0) return;
        cinemaMoviesRef.current = st.movies;
        stageRef.current?.setCinemaMovies(st.movies);
      })
      .catch(() => {});
    fetchTownMap()
      .then((map) => {
        if (!active) return;
        setTownMap(map);
        setLoaded(true);
      })
      .catch(() => {
        if (!active) return;
        showToast('未能连接后端 /api/map，已加载本地默认成都街区');
        setLoaded(true);
      });
    return () => {
      active = false;
    };
  }, [showToast]);

  // Mount Three.js stage once map is loaded
  useEffect(() => {
    if (!loaded || !containerRef.current) return;
    let disposed = false;

    const stageCallbacks = {
      onAvatarChange: (st: AvatarState) => setAvatar(st),
      onNearActionChange: (act: NearAction) => setNearAction(act),
      onToast: showToast,
      onLocalMove: (mv: {
        x: number;
        y: number;
        floor: number;
        yawRad: number;
        moving: boolean;
        sprinting: boolean;
        elevationM?: number;
        posture?: string;
        teleport?: boolean;
      }) => {
        socketRef.current?.emit('player:move', mv);
      },
      onPortalUse: (portal: { id: string }) => {
        socketRef.current?.emit('player:portal', { portalId: portal.id });
      },
      onSitRequest: (slotId: string) => {
        const sock = socketRef.current;
        if (!sock?.connected) return;
        sock.emit(
          'interact:sit',
          { slotId },
          (res: { ok: boolean; error?: string; slot?: InteractionSlot }) => {
            if (!res.ok || !res.slot) {
              showToast(res.error ?? '暂时无法坐下');
              return;
            }
            stageRef.current?.confirmSeatedSlot(res.slot);
          },
        );
      },
      onStandRequest: () => {
        socketRef.current?.emit('interact:stand');
      },
      onResidentInteract: (resident: ResidentSnapshot) => {
        setChatTarget({ kind: 'resident', id: resident.residentId });
        setChatFocusSignal((n) => n + 1);
      },
      onOpenArcade: (venueId: ArcadeVenueId) => {
        setActiveArcadeVenue(venueId);
        stageRef.current?.setSelfArcadeVenue(venueId);
        socketRef.current?.emit('arcade:enter', { venueId });
      },
      onOpenBulletinBoard: () => {
        setShowBulletinBoard(true);
      },
      onOpenHonorBoard: () => {
        setShowHonorBoard(true);
      },
      onViewModeChange: (mode: CameraViewMode) => {
        setViewMode(mode);
        localStorage.setItem(VIEW_MODE_STORAGE_KEY, mode);
      },
      onFirstPersonHudChange: (hud: FirstPersonHudState) => {
        setFpHud(hud);
      },
      onBuildingRosterClick: (
        buildingId: string,
        buildingName: string,
        list: ResidentSnapshot[],
      ) => {
        setIndoorRoster({ buildingId, buildingName, residents: list });
      },
    };

    BoutiqueDioramaStage.create(containerRef.current, townMap, stageCallbacks).then((stage) => {
      if (disposed) {
        stage.destroy();
        return;
      }
      stageRef.current = stage;
      stage.setViewMode(viewModeRef.current);
      stage.setAudioOptions(muted, volume);
      stage.setNight(isNight);
      if (cinemaMoviesRef.current.length > 0) {
        stage.setCinemaMovies(cinemaMoviesRef.current);
      }
      if (liveMusicStateRef.current) {
        stage.setLiveMusicState(liveMusicStateRef.current);
      }
      if (!liveAudioRef.current) {
        liveAudioRef.current = new LiveStageAudioEngine();
      }
      const audioEngine = liveAudioRef.current;
      stage.setLiveAudioBridge(
        () => audioEngine.getAudioEnergy(),
        (pose) => audioEngine.updateListener(pose),
      );
      if (honorWorldRef.current) {
        stage.hydrateHonorWorld(honorWorldRef.current);
      }
      if (account) {
        stage.setSelfProfile(account.id, account.displayName, account.outfitColor);
        stage.jumpTo(account.lastX, account.lastY, account.lastFloor, false);
      }
    });

    return () => {
      disposed = true;
      stageRef.current?.setLiveAudioBridge(null, null);
      stageRef.current?.destroy();
      stageRef.current = null;
      liveAudioRef.current?.dispose();
      liveAudioRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded]);

  // Connect Socket.io once authenticated and stage is ready
  useEffect(() => {
    if (!token || !account || !loaded) return;

    stageRef.current?.setSelfProfile(account.id, account.displayName, account.outfitColor);

    const sock = io({
      auth: { token },
      transports: ['websocket', 'polling'],
    });
    socketRef.current = sock;

    sock.on(
      'world:init',
      (data: {
        self: PlayerSnapshot;
        players: PlayerSnapshot[];
        residents?: ResidentSnapshot[];
        familiarity?: Record<string, FamiliarityLabel>;
        romance?: Record<string, RomanceLabel>;
        clock?: TownClockState;
        occupiedSlots: Record<string, string>;
        phoneThreads?: PhoneThread[];
        phoneContacts?: PhonePlayerContact[];
        streetFeed?: StreetFeedItem[];
        deliveryOrders?: DeliveryOrder[];
        pendingDeliveries?: DeliveryOrder[];
        cinema?: CinemaMarqueeState;
        music?: LiveStageRadioState;
        honor?: HonorWorldState;
        streetLife?: StreetLifeSnapshot;
      }) => {
        setMessages([]);
        setSendingTalk(false);
        worldRef.current = {
          players: data.players,
          residents: data.residents ?? [],
          occupiedSlots: data.occupiedSlots,
        };
        setRemotePlayers(data.players);
        if (data.clock) setClock(data.clock);
        if (data.familiarity) setFamiliarity(data.familiarity);
        setRomance(data.romance ?? {});
        if (data.phoneThreads) {
          setPhoneThreads(data.phoneThreads);
          const unread: Record<string, number> = {};
          for (const t of data.phoneThreads) {
            if ((t.unreadCount ?? 0) > 0) unread[t.id] = t.unreadCount!;
          }
          setPhoneUnreadByThread(unread);
          loadedPhoneThreadsRef.current.clear();
        }
        if (data.phoneContacts) setPhoneContacts(data.phoneContacts);
        if (data.streetFeed) setStreetFeed(data.streetFeed);
        if (data.deliveryOrders) setDeliveryOrders(data.deliveryOrders);
        if (data.pendingDeliveries) {
          setDeliveryUnreadCount(data.pendingDeliveries.length);
          if (data.pendingDeliveries.length > 0) {
            const first = data.pendingDeliveries[0];
            showToast(
              data.pendingDeliveries.length === 1
                ? `你离线期间收到${first.orderedById === first.recipientId ? '自点' : `${first.orderedByName}送`}的「${first.itemName}」外卖！`
                : `你离线期间收到 ${data.pendingDeliveries.length} 份淘金闪购外卖，点开手机查看！`,
            );
          }
        }
        if (data.cinema?.movies) {
          cinemaMoviesRef.current = data.cinema.movies;
          stageRef.current?.setCinemaMovies(data.cinema.movies);
        }
        if (data.music) {
          liveMusicStateRef.current = data.music;
          setLiveMusicState(data.music);
          stageRef.current?.setLiveMusicState(data.music);
          liveAudioRef.current?.setState(data.music);
        }
        if (data.honor) {
          honorWorldRef.current = data.honor;
          setHonorSlots(data.honor.slots);
          stageRef.current?.hydrateHonorWorld(data.honor);
          const active = data.honor.activeCelebration;
          if (active) {
            const remainMs = active.billboardDurationMs - (data.honor.serverNowMs - active.startedAt);
            if (remainMs > 800) {
              setCelebrationBanner(active);
              if (celebrationBannerTimerRef.current) window.clearTimeout(celebrationBannerTimerRef.current);
              celebrationBannerTimerRef.current = window.setTimeout(() => {
                setCelebrationBanner((cur) => (cur?.id === active.id ? null : cur));
              }, remainMs);
            }
          }
        }
        if (data.residents) {
          setResidents(data.residents);
          stageRef.current?.syncResidents(data.residents);
        }
        stageRef.current?.setSelfProfile(
          data.self.accountId,
          data.self.displayName,
          data.self.outfitColor,
        );
        if (data.streetLife) {
          streetLifeRef.current = data.streetLife;
          stageRef.current?.syncStreetLife(data.streetLife);
        }
        stageRef.current?.jumpTo(data.self.x, data.self.y, data.self.floor, false);
        stageRef.current?.syncRemotePlayers(data.players, data.occupiedSlots);
      },
    );

    sock.on(
      'world:snapshot',
      (data: {
        players: PlayerSnapshot[];
        residents?: ResidentSnapshot[];
        occupiedSlots: Record<string, string>;
      }) => {
        worldRef.current = {
          players: data.players,
          residents: data.residents ?? worldRef.current.residents,
          occupiedSlots: data.occupiedSlots,
        };
        // Freeze background 3D world & NPC updates while inside a full-focus arcade game
        if (activeArcadeRef.current) return;
        setRemotePlayers(data.players);
        stageRef.current?.syncRemotePlayers(data.players, data.occupiedSlots);
        if (data.residents) {
          setResidents(data.residents);
          stageRef.current?.syncResidents(data.residents);
        }
      },
    );

    // 20Hz tick: 3D stage syncs immediately; React UI state throttles pure-position churn to 4Hz (250ms)
    const flushWorldUi = () => {
      if (uiSyncTimerRef.current !== null) {
        window.clearTimeout(uiSyncTimerRef.current);
        uiSyncTimerRef.current = null;
      }
      uiSyncLastAtRef.current = performance.now();
      if (activeArcadeRef.current) return;
      setRemotePlayers(worldRef.current.players);
      setResidents(worldRef.current.residents);
    };

    sock.on(
      'world:delta',
      (data: {
        players: PlayerSnapshot[];
        residents: ResidentSnapshot[];
        occupiedSlots?: Record<string, string>;
      }) => {
        const prevWorld = worldRef.current;
        const players = mergeById(prevWorld.players, data.players, (p) => p.accountId);
        const residentsNext = mergeById(prevWorld.residents, data.residents, (r) => r.residentId);
        const occupiedSlots = data.occupiedSlots ?? prevWorld.occupiedSlots;
        worldRef.current = { players, residents: residentsNext, occupiedSlots };
        if (activeArcadeRef.current) return;

        if (data.players.length > 0 || data.occupiedSlots) {
          stageRef.current?.syncRemotePlayers(players, occupiedSlots);
        }
        if (data.residents.length > 0) {
          stageRef.current?.syncResidents(residentsNext);
        }

        let uiSemanticChanged =
          Boolean(data.occupiedSlots) ||
          players.length !== prevWorld.players.length ||
          residentsNext.length !== prevWorld.residents.length;
        if (!uiSemanticChanged && data.residents.length > 0) {
          const prevResMap = new Map(prevWorld.residents.map((r) => [r.residentId, r]));
          for (const r of data.residents) {
            const p = prevResMap.get(r.residentId);
            if (
              !p ||
              p.activityLabel !== r.activityLabel ||
              p.areaName !== r.areaName ||
              p.indoors !== r.indoors ||
              p.floor !== r.floor ||
              p.talkingToName !== r.talkingToName ||
              p.thinking !== r.thinking ||
              p.moodCue !== r.moodCue ||
              p.seatSlotId !== r.seatSlotId
            ) {
              uiSemanticChanged = true;
              break;
            }
          }
        }
        if (!uiSemanticChanged && data.players.length > 0) {
          const prevPlMap = new Map(prevWorld.players.map((p) => [p.accountId, p]));
          for (const pl of data.players) {
            const prev = prevPlMap.get(pl.accountId);
            if (!prev || prev.floor !== pl.floor || prev.seatSlotId !== pl.seatSlotId || prev.arcade?.venueId !== pl.arcade?.venueId) {
              uiSemanticChanged = true;
              break;
            }
          }
        }

        const nowMs = performance.now();
        if (uiSemanticChanged || nowMs - uiSyncLastAtRef.current >= 250) {
          flushWorldUi();
        } else if (uiSyncTimerRef.current === null) {
          uiSyncTimerRef.current = window.setTimeout(
            flushWorldUi,
            Math.max(16, 250 - (nowMs - uiSyncLastAtRef.current)),
          );
        }
      },
    );

    sock.on('world:street', (snap: StreetLifeSnapshot) => {
      streetLifeRef.current = snap;
      if (!activeArcadeRef.current) {
        stageRef.current?.syncStreetLife(snap);
      }
    });

    sock.on('world:clock', (nextClock: TownClockState) => {
      setClock(nextClock);
    });

    sock.on('cinema:marquee', (state: CinemaMarqueeState) => {
      cinemaMoviesRef.current = state.movies;
      stageRef.current?.setCinemaMovies(state.movies);
    });

    sock.on('music:state', (state: LiveStageRadioState) => {
      liveMusicStateRef.current = state;
      setLiveMusicState(state);
      stageRef.current?.setLiveMusicState(state);
      liveAudioRef.current?.setState(state);
    });

    sock.on('honor:board', (payload: { slots: HonorChampionSlot[] }) => {
      setHonorSlots(payload.slots);
      if (honorWorldRef.current) {
        honorWorldRef.current = { ...honorWorldRef.current, slots: payload.slots };
      }
      stageRef.current?.syncHonorBoard(payload.slots);
    });

    sock.on(
      'honor:celebration',
      (payload: {
        celebration: RecordCelebrationEvent;
        serverNowMs: number;
      }) => {
        if (honorWorldRef.current) {
          honorWorldRef.current = {
            ...honorWorldRef.current,
            activeCelebration: payload.celebration,
            serverNowMs: payload.serverNowMs,
          };
        }
        stageRef.current?.triggerHonorCelebration(
          payload.celebration,
          payload.serverNowMs,
        );
        setCelebrationBanner(payload.celebration);
        if (celebrationBannerTimerRef.current) window.clearTimeout(celebrationBannerTimerRef.current);
        celebrationBannerTimerRef.current = window.setTimeout(() => {
          setCelebrationBanner((cur) => (cur?.id === payload.celebration.id ? null : cur));
        }, payload.celebration.billboardDurationMs);
      },
    );

    sock.on('delivery:order:update', (order: DeliveryOrder) => {
      setDeliveryOrders((prev) => {
        const next = [order, ...prev.filter((o) => o.id !== order.id)];
        next.sort((a, b) => {
          const aAct = a.status === 'delivered' ? 1 : 0;
          const bAct = b.status === 'delivered' ? 1 : 0;
          if (aAct !== bAct) return aAct - bAct;
          return b.createdAt - a.createdAt;
        });
        return next.slice(0, 40);
      });
    });

    sock.on('delivery:received', (payload: DeliveryReceivedPayload) => {
      const o = payload.order;
      const noteHint = o.note ? `（备注：${o.note}）` : '';
      showToast(
        payload.isSelf
          ? `淘金闪购「${o.itemName}」已由骑手阿飞送到你手边！${noteHint}`
          : `${o.orderedByName}给你点了淘金闪购「${o.itemName}」，阿飞已送到！${noteHint}`,
      );
      if (showPhoneRef.current && phoneAppRef.current === 'delivery') {
        void acknowledgeDeliveriesApi(token);
      } else {
        setDeliveryUnreadCount((n) => n + 1);
      }
    });

    sock.on(
      'resident:familiarity',
      (data: { residentId: string; familiarity: FamiliarityLabel }) => {
        setFamiliarity((prev) => ({ ...prev, [data.residentId]: data.familiarity }));
      },
    );

    sock.on(
      'resident:romance',
      (data: {
        residentId: string;
        romance: RomanceLabel | null;
        event?: { kind: 'stage' | 'confession' | 'jealous' | 'soothed'; residentName: string; detail: string };
      }) => {
        setRomance((prev) => {
          const next = { ...prev };
          if (data.romance) next[data.residentId] = data.romance;
          else delete next[data.residentId];
          return next;
        });
        if (data.event?.detail) {
          const prefix =
            data.event.kind === 'confession'
              ? '❤️ '
              : data.event.kind === 'jealous'
                ? '💢 '
                : data.event.kind === 'soothed'
                  ? '🌿 '
                  : '💘 ';
          showToast(`${prefix}${data.event.detail}`);
        }
      },
    );

    sock.on('player:joined', (data: { player?: PlayerSnapshot }) => {
      if (data.player) {
        const joined = data.player;
        worldRef.current.players = [
          ...worldRef.current.players.filter((p) => p.accountId !== joined.accountId),
          joined,
        ];
        setRemotePlayers((prev) => [
          ...prev.filter((p) => p.accountId !== joined.accountId),
          joined,
        ]);
      }
    });

    sock.on('player:left', (data: { accountId: string }) => {
      worldRef.current.players = worldRef.current.players.filter((p) => p.accountId !== data.accountId);
      setRemotePlayers((prev) => prev.filter((p) => p.accountId !== data.accountId));
      stageRef.current?.removeRemotePlayer(data.accountId);
    });

    sock.on('player:presence', (evt: PlayerPresenceEvent) => {
      setPhoneContacts((prev) => {
        const exists = prev.some((c) => c.accountId === evt.accountId);
        if (!exists) return prev;
        return sortPhoneContacts(
          prev.map((c) =>
            c.accountId === evt.accountId && c.following
              ? { ...c, displayName: evt.displayName, online: evt.online }
              : c,
          ),
        );
      });
      showToast(
        evt.online ? `${evt.displayName} 上线了` : `${evt.displayName} 下线了`,
        evt.online ? 'online' : 'offline',
      );
    });

    sock.on('player:followed', (evt: PlayerFollowNoticeEvent) => {
      setPhoneContacts((prev) =>
        prev.map((c) =>
          c.accountId === evt.followerAccountId
            ? { ...c, displayName: evt.followerDisplayName, followedBy: true }
            : c,
        ),
      );
      showToast(`${evt.followerDisplayName} 关注了你`, 'follow');
    });

    sock.on('player:teleported', (data: { x: number; y: number; floor: number }) => {
      stageRef.current?.jumpTo(data.x, data.y, data.floor, false);
    });

    sock.on('chat:message', (msg: ChatMessage) => {
      setMessages((prev) => [...prev.slice(-79), msg]);
      stageRef.current?.showPlayerChatBubble(msg.accountId, msg.content);
      const addressedToSelf =
        msg.accountId !== account.id &&
        (msg.targetId === account.id || Boolean(msg.mentionedAccountIds?.includes(account.id)));
      if (!addressedToSelf) return;

      setHighlightedChatIds((prev) => {
        const next = new Set(prev);
        next.add(msg.id);
        if (next.size > 30) {
          const oldest = next.values().next().value;
          if (oldest !== undefined) next.delete(oldest);
        }
        return next;
      });
      if (chatCollapsedRef.current || activeArcadeRef.current) {
        setStreetUnreadCount((n) => n + 1);
      }
      const recentChat =
        Date.now() - lastStreetSentRef.current.at <= 15_000 &&
        (lastStreetSentRef.current.targetId === null ||
          lastStreetSentRef.current.targetId === msg.accountId);
      const inActiveStreetChat =
        !activeArcadeRef.current &&
        !document.hidden &&
        !showPhoneRef.current &&
        !chatCollapsedRef.current &&
        (chatInputFocusedRef.current || recentChat);
      if (!inActiveStreetChat) {
        const senderIsResident = residentsRef.current.some((r) => r.residentId === msg.accountId);
        pushAlert({
          mergeKey: `street:${msg.accountId}`,
          kind: 'street',
          senderName: msg.displayName,
          sourceLabel: msg.channel === 'whisper' ? '街上小声跟你说' : '街上跟你说话',
          preview: msg.content,
          senderId: msg.accountId,
          senderIsResident,
        });
      }
    });

    sock.on('phone:message', (msg: PhoneMessage) => {
      setPhoneMessagesByThread((prev) => {
        const list = prev[msg.threadId] ?? [];
        if (list.some((m) => m.id === msg.id)) return prev;
        return { ...prev, [msg.threadId]: [...list.slice(-199), msg] };
      });
      setPhoneThreads((prev) => {
        const updated = prev.map((t) =>
          t.id === msg.threadId
            ? {
                ...t,
                updatedAt: msg.createdAt,
                lastMessageAt: msg.createdAt,
                lastMessagePreview: `${msg.senderName}: ${msg.content.slice(0, 40)}`,
              }
            : t,
        );
        return [...updated].sort((a, b) => {
          if (a.id === PUBLIC_GROUP_ID) return -1;
          if (b.id === PUBLIC_GROUP_ID) return 1;
          return (b.lastMessageAt ?? b.updatedAt) - (a.lastMessageAt ?? a.updatedAt);
        });
      });

      const viewingThisThread =
        showPhoneRef.current &&
        phoneAppRef.current === 'wechat' &&
        activePhoneThreadRef.current === msg.threadId &&
        !activeArcadeRef.current &&
        !document.hidden;
      const isOwnEcho = msg.senderKind === 'player' && msg.senderId === account.id;
      if (viewingThisThread) {
        socketRef.current?.emit('phone:read', { threadId: msg.threadId, lastReadMessageId: msg.id });
      } else if (!isOwnEcho) {
        setPhoneUnreadByThread((prev) => ({
          ...prev,
          [msg.threadId]: (prev[msg.threadId] ?? 0) + 1,
        }));
      }

      if (!isOwnEcho && msg.senderKind !== 'system' && !viewingThisThread) {
        const thread = phoneThreadsRef.current.find((t) => t.id === msg.threadId);
        const isDm = thread
          ? thread.kind === 'dm' || thread.kind === 'player_dm'
          : msg.threadId.startsWith('dm:') || msg.threadId.startsWith('pdm:');
        const isMentioned = Boolean(msg.mentionedAccountIds?.includes(account.id));
        if (isDm || isMentioned) {
          pushAlert({
            mergeKey: `phone:${msg.threadId}`,
            kind: isMentioned ? 'phone_mention' : 'phone_dm',
            senderName: msg.senderName,
            sourceLabel: isMentioned
              ? thread
                ? `${thread.title} @了你`
                : '群里 @了你'
              : '微聊私聊',
            preview: msg.content,
            threadId: msg.threadId,
          });
        }
      }
    });

    sock.on('phone:thread:upsert', (thread: PhoneThread) => {
      setPhoneThreads((prev) => {
        const others = prev.filter((t) => t.id !== thread.id);
        const next = [thread, ...others];
        return next.sort((a, b) => {
          if (a.id === PUBLIC_GROUP_ID) return -1;
          if (b.id === PUBLIC_GROUP_ID) return 1;
          return (b.lastMessageAt ?? b.updatedAt) - (a.lastMessageAt ?? a.updatedAt);
        });
      });
      setPhoneUnreadByThread((prev) => ({ ...prev, [thread.id]: thread.unreadCount ?? 0 }));
      loadedPhoneThreadsRef.current.delete(thread.id);
    });

    sock.on(
      'phone:thread:removed',
      (payload: { threadId: string; title: string; reason: 'kicked' | 'disbanded' | 'left' }) => {
        setPhoneThreads((prev) => prev.filter((t) => t.id !== payload.threadId));
        setPhoneMessagesByThread((prev) => {
          const next = { ...prev };
          delete next[payload.threadId];
          return next;
        });
        setPhoneUnreadByThread((prev) => {
          const next = { ...prev };
          delete next[payload.threadId];
          return next;
        });
        setPhoneTypingByThread((prev) => {
          const next = { ...prev };
          delete next[payload.threadId];
          return next;
        });
        loadedPhoneThreadsRef.current.delete(payload.threadId);
        if (activePhoneThreadRef.current === payload.threadId) setActivePhoneThreadId(null);
        if (payload.reason === 'kicked') showToast(`你已被移出群聊「${payload.title}」`);
        else if (payload.reason === 'disbanded') showToast(`群聊「${payload.title}」已被群主解散`);
        else showToast(`你已退出群聊「${payload.title}」`);
      },
    );

    sock.on('phone:typing', (evt: PhoneTypingEvent) => {
      setPhoneTypingByThread((prev) => {
        const cur = prev[evt.threadId] ?? [];
        const filtered = cur.filter((item) => item.residentId !== evt.residentId);
        return {
          ...prev,
          [evt.threadId]: evt.typing ? [...filtered, evt] : filtered,
        };
      });
    });

    sock.on('street:feed', (item: StreetFeedItem) => {
      setStreetFeed((prev) => [item, ...prev.filter((x) => x.id !== item.id)].slice(0, 25));
    });

    sock.on('kart:invite', (invite: KartRoomInvite) => {
      if (!invite || invite.hostAccountId === account.id) return;
      if (activeArcadeRef.current) return;
      setKartInvite(invite);
    });

    sock.on('kart:invite:closed', (payload: { roomId?: string }) => {
      setKartInvite((prev) => (prev && prev.roomId === payload?.roomId ? null : prev));
    });

    sock.on('disconnect', () => {
      setSendingTalk(false);
    });

    sock.on('session:kicked', (data: { reason?: string }) => {
      localStorage.removeItem(AUTH_TOKEN_KEY);
      setToken(null);
      setAccount(null);
      setKickedReason(data.reason ?? '账号已在别处登录');
    });

    return () => {
      if (uiSyncTimerRef.current !== null) {
        window.clearTimeout(uiSyncTimerRef.current);
        uiSyncTimerRef.current = null;
      }
      sock.disconnect();
      socketRef.current = null;
    };
  }, [token, account?.id, loaded, showToast, pushAlert]);

  // Push UI toggle changes into Three.js stage
  useEffect(() => {
    stageRef.current?.setMap(townMap);
  }, [townMap]);

  useEffect(() => {
    stageRef.current?.setLightingLock(lightingMode);
  }, [lightingMode]);

  useEffect(() => {
    stageRef.current?.setAudioOptions(muted, volume);
  }, [muted, volume]);

  useEffect(() => {
    if (!liveAudioRef.current) liveAudioRef.current = new LiveStageAudioEngine();
    const audio = liveAudioRef.current;
    audio.setAuthToken(token ?? '');
    audio.setEnabled(liveMusicEnabled);
    audio.setSuppressed(muted || Boolean(activeArcadeVenue));
    audio.setUserVolume(volume);
    if (liveMusicStateRef.current) audio.setState(liveMusicStateRef.current);
  }, [token, liveMusicEnabled, muted, volume, activeArcadeVenue]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F9') {
        e.preventDefault();
        setShowDebugDrawer((v) => !v);
        return;
      }
      if (isInputFocused(e.target)) return;
      if (activeArcadeRef.current) return;
      if (e.key.toLowerCase() === 'p' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        setShowPhone((v) => {
          const next = !v;
          if (next) setShowResidents(false);
          return next;
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleAuthenticated = (nextToken: string, nextAccount: AccountProfile) => {
    localStorage.setItem(AUTH_TOKEN_KEY, nextToken);
    setToken(nextToken);
    setAccount(nextAccount);
    setKickedReason(null);
    setShowViewPicker(true);
    showToast(`欢迎回到成都烟火社区，${nextAccount.displayName}`);
  };

  const handleConfirmViewMode = useCallback(
    (mode: CameraViewMode) => {
      localStorage.setItem(VIEW_MODE_STORAGE_KEY, mode);
      setViewMode(mode);
      stageRef.current?.setViewMode(mode);
      setShowViewPicker(false);
      showToast(
        mode === 'first_person'
          ? '已进入第一人称漫游 · 拖拽转头 / 双击或按 Tab 锁鼠 / 按 V 切沙盘'
          : '已进入第三人称沙盘视角 · 按 V 可随时切回第一人称',
      );
    },
    [showToast],
  );

  const handleToggleViewMode = useCallback(() => {
    const next: CameraViewMode = viewModeRef.current === 'first_person' ? 'third_person' : 'first_person';
    localStorage.setItem(VIEW_MODE_STORAGE_KEY, next);
    setViewMode(next);
    stageRef.current?.setViewMode(next);
  }, []);

  // Release FPS pointer lock automatically whenever any modal/panel opens so the cursor is never trapped
  useEffect(() => {
    if (
      showViewPicker ||
      showPhone ||
      showResidents ||
      showBulletinBoard ||
      showHonorBoard ||
      showDebugDrawer ||
      Boolean(indoorRoster) ||
      Boolean(activeArcadeVenue)
    ) {
      stageRef.current?.exitFirstPersonPointerLock();
    }
  }, [
    showViewPicker,
    showPhone,
    showResidents,
    showBulletinBoard,
    showHonorBoard,
    showDebugDrawer,
    indoorRoster,
    activeArcadeVenue,
  ]);

  const handleLogout = () => {
    socketRef.current?.emit('player:logout');
    socketRef.current?.disconnect();
    loadedPhoneThreadsRef.current.clear();
    localStorage.removeItem(AUTH_TOKEN_KEY);
    setToken(null);
    setAccount(null);
    setKickedReason(null);
    setMessages([]);
    setStreetUnreadCount(0);
    setHighlightedChatIds(new Set());
    setSystemNotices([]);
    setAlerts([]);
    missedInArcadeRef.current = { phone: 0, street: 0 };
    if (typeof document !== 'undefined') document.title = baseDocTitleRef.current;
    setRemotePlayers([]);
    setFamiliarity({});
    setRomance({});
    setDeliveryOrders([]);
    setDeliveryUnreadCount(0);
    setPhoneThreads([]);
    setPhoneContacts([]);
    setPhoneMessagesByThread({});
    setPhoneUnreadByThread({});
    setPhoneTypingByThread({});
    setActivePhoneThreadId(null);
    setActiveArcadeVenue(null);
    setShowPhone(false);
    setShowResidents(false);
    setShowDebugDrawer(false);
    setShowHonorBoard(false);
    setShowViewPicker(false);
    stageRef.current?.exitFirstPersonPointerLock();
    setCelebrationBanner(null);
    if (celebrationBannerTimerRef.current) {
      window.clearTimeout(celebrationBannerTimerRef.current);
      celebrationBannerTimerRef.current = null;
    }
    setChatTarget({ kind: 'nearby' });
  };

  const handleSelectPhoneThread = useCallback(
    (threadId: string | null) => {
      setActivePhoneThreadId(threadId);
      if (!threadId) return;
      setPhoneUnreadByThread((prev) => {
        if (!prev[threadId]) return prev;
        const next = { ...prev };
        delete next[threadId];
        return next;
      });
      if (token && !loadedPhoneThreadsRef.current.has(threadId)) {
        loadedPhoneThreadsRef.current.add(threadId);
        fetchPhoneMessages(token, threadId)
          .then((msgs) => {
            setPhoneMessagesByThread((prev) => ({ ...prev, [threadId]: msgs }));
          })
          .catch(() => {
            loadedPhoneThreadsRef.current.delete(threadId);
          });
      }
      if (token) void markPhoneThreadRead(token, threadId).catch(() => undefined);
    },
    [token],
  );

  const removePhoneThreadFromUi = useCallback((threadId: string) => {
    setPhoneThreads((prev) => prev.filter((t) => t.id !== threadId));
    setPhoneMessagesByThread((prev) => {
      const next = { ...prev };
      delete next[threadId];
      return next;
    });
    setPhoneUnreadByThread((prev) => {
      const next = { ...prev };
      delete next[threadId];
      return next;
    });
    setPhoneTypingByThread((prev) => {
      const next = { ...prev };
      delete next[threadId];
      return next;
    });
    loadedPhoneThreadsRef.current.delete(threadId);
    if (activePhoneThreadRef.current === threadId) setActivePhoneThreadId(null);
  }, []);

  const activatePhoneThread = useCallback(
    (thread: PhoneThread, messages: PhoneMessage[], hideResidentDirectory = false) => {
      setPhoneThreads((prev) => [thread, ...prev.filter((t) => t.id !== thread.id)]);
      setPhoneMessagesByThread((prev) => ({ ...prev, [thread.id]: messages }));
      loadedPhoneThreadsRef.current.add(thread.id);
      if (hideResidentDirectory) setShowResidents(false);
      setShowPhone(true);
      setPhoneApp('wechat');
      handleSelectPhoneThread(thread.id);
    },
    [handleSelectPhoneThread],
  );

  const handleOpenPhoneDm = useCallback(
    async (residentId: string) => {
      if (!token) return;
      try {
        const { thread, messages: msgs } = await openPhoneDm(token, residentId);
        activatePhoneThread(thread, msgs, true);
      } catch (err) {
        showToast(err instanceof Error ? err.message : '无法打开微聊');
      }
    },
    [token, activatePhoneThread, showToast],
  );

  const handleCreatePhoneGroup = useCallback(
    async (title: string, memberIds: string[], playerMemberIds: string[]) => {
      if (!token) return;
      const { thread, messages: msgs } = await createPhoneGroup(
        token,
        title,
        memberIds,
        playerMemberIds,
      );
      setPhoneThreads((prev) => {
        const pub = prev.find((t) => t.id === PUBLIC_GROUP_ID);
        const others = prev.filter((t) => t.id !== PUBLIC_GROUP_ID && t.id !== thread.id);
        return pub ? [pub, thread, ...others] : [thread, ...others];
      });
      setPhoneMessagesByThread((prev) => ({ ...prev, [thread.id]: msgs }));
      loadedPhoneThreadsRef.current.add(thread.id);
      handleSelectPhoneThread(thread.id);
      showToast(`已创建群聊「${thread.title}」`);
    },
    [token, handleSelectPhoneThread, showToast],
  );

  const handleUpdatePhoneGroup = useCallback(
    async (
      threadId: string,
      patch: { title?: string; memberIds?: string[]; playerMemberIds?: string[] },
    ) => {
      if (!token) return;
      const updated = await updatePhoneGroup(token, threadId, patch);
      setPhoneThreads((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
      showToast(`已更新群聊「${updated.title}」`);
    },
    [token, showToast],
  );

  const handleDeletePhoneGroup = useCallback(
    async (threadId: string) => {
      if (!token) return;
      await deletePhoneGroup(token, threadId);
      removePhoneThreadFromUi(threadId);
      showToast('已解散群聊');
    },
    [token, removePhoneThreadFromUi, showToast],
  );

  const handleLeavePhoneGroup = useCallback(
    async (threadId: string) => {
      if (!token) return;
      await leavePhoneGroup(token, threadId);
      removePhoneThreadFromUi(threadId);
      showToast('已退出群聊');
    },
    [token, removePhoneThreadFromUi, showToast],
  );

  const handleOpenPhonePlayerDm = useCallback(
    async (playerAccountId: string) => {
      if (!token) return;
      try {
        const { thread, messages: msgs } = await openPhonePlayerDm(token, playerAccountId);
        activatePhoneThread(thread, msgs);
      } catch (err) {
        showToast(err instanceof Error ? err.message : '无法发起私聊');
      }
    },
    [token, activatePhoneThread, showToast],
  );

  const handleSendPhoneMessage = useCallback(
    (threadId: string, content: string) => {
      const sock = socketRef.current;
      if (!sock?.connected) {
        showToast('网络未连接，消息发送失败');
        return;
      }
      sock.emit(
        'phone:send',
        { threadId, content },
        (res: { ok: boolean; error?: string }) => {
          if (!res.ok && res.error) showToast(res.error);
        },
      );
    },
    [showToast],
  );

  const handleGoToLandmark = useCallback(
    (landmarkId: string) => {
      const lm = townMap.landmarks.find((l) => l.id === landmarkId);
      if (!lm) return;
      stageRef.current?.walkToTarget(lm.x, lm.y, lm.floor);
      stageRef.current?.focusWorldPoint(lm.x, lm.y);
      showToast(`正寻路前往 ${lm.name} 瞅瞅`);
    },
    [townMap.landmarks, showToast],
  );

  const handleChangeOutfit = async (outfitColor: OutfitColorId) => {
    if (!token || !account) return;
    try {
      const updated = await updateAccountProfile(token, { outfitColor });
      setAccount(updated);
      stageRef.current?.setSelfProfile(updated.id, updated.displayName, updated.outfitColor);
      socketRef.current?.emit('profile:sync', {
        displayName: updated.displayName,
        outfitColor: updated.outfitColor,
      });
    } catch (err) {
      showToast(err instanceof Error ? err.message : '换装失败');
    }
  };

  const handleChangeGender = async (gender: Gender) => {
    if (!token || !account || account.gender === gender) return;
    try {
      const updated = await updateAccountProfile(token, { gender });
      setAccount(updated);
      showToast(`性别已更新为「${gender === 'male' ? '男' : '女'}」`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '更新性别失败');
    }
  };

  const handleSelectChatTarget = useCallback(
    (target: ChatTarget) => {
      setChatTarget(target);
      if (target.kind === 'resident') {
        const r = residents.find((item) => item.residentId === target.id);
        if (r) {
          stageRef.current?.approachPerson(r.x, r.y, r.floor, {
            kind: 'resident',
            id: r.residentId,
          });
        }
      } else if (target.kind === 'player') {
        const p = remotePlayers.find((item) => item.accountId === target.id);
        if (p) {
          stageRef.current?.approachPerson(p.x, p.y, p.floor, {
            kind: 'player',
            id: p.accountId,
          });
        }
      }
    },
    [residents, remotePlayers],
  );

  const handleSendChat = (content: string) => {
    const sock = socketRef.current;
    if (!sock?.connected) return;
    lastStreetSentRef.current = {
      at: Date.now(),
      targetId: chatTarget.kind === 'nearby' ? null : chatTarget.id,
    };
    if (chatTarget.kind === 'resident') {
      const residentId = chatTarget.id;
      setSendingTalk(true);
      sock.timeout(25_000).emit(
        'resident:talk',
        { residentId, content },
        (
          err: Error | null,
          res?: { ok: boolean; error?: string; speech?: string; familiarity?: FamiliarityLabel },
        ) => {
          setSendingTalk(false);
          if (err || !res) {
            showToast('街坊回复超时或连接波动，请重发一次');
            return;
          }
          if (!res.ok) {
            showToast(res.error ?? '暂时没搭上话');
            return;
          }
          if (res.familiarity) {
            setFamiliarity((prev) => ({ ...prev, [residentId]: res.familiarity! }));
          }
        },
      );
      return;
    }
    if (chatTarget.kind === 'player') {
      sock.emit(
        'chat:send',
        { channel: 'whisper', targetId: chatTarget.id, content },
        (res: { ok: boolean; error?: string }) => {
          if (!res.ok && res.error) showToast(res.error);
        },
      );
      return;
    }
    sock.emit(
      'chat:send',
      { channel: 'nearby', content },
      (res: { ok: boolean; error?: string }) => {
        if (!res.ok && res.error) showToast(res.error);
      },
    );
  };

  const handleLocateResident = useCallback(
    (r: ResidentSnapshot) => {
      stageRef.current?.focusWorldPoint(r.x, r.y);
      showToast(`视角已定位至 ${r.nickname}（${r.floor}F · ${r.areaName}）`);
    },
    [showToast],
  );

  const handleWalkToResident = useCallback(
    (r: ResidentSnapshot) => {
      stageRef.current?.walkToTarget(r.x, r.y, r.floor);
      showToast(`正自动寻路去找 ${r.nickname}`);
    },
    [showToast],
  );

  const handleToggleFollow = useCallback(
    async (targetAccountId: string, follow: boolean) => {
      if (!token) return;
      try {
        const contacts = follow
          ? await followPlayerApi(token, targetAccountId)
          : await unfollowPlayerApi(token, targetAccountId);
        setPhoneContacts(contacts);
        const target = contacts.find((c) => c.accountId === targetAccountId);
        if (target) {
          showToast(
            follow ? `已关注 ${target.displayName}，对方上下线将在上方提醒` : `已取消关注 ${target.displayName}`,
            follow ? 'follow' : 'info',
          );
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : '操作失败');
      }
    },
    [token, showToast],
  );

  const handleToggleDesktopNotify = useCallback(async () => {
    if (!desktopNotifySupported) return;
    if (desktopNotifyEnabled) {
      setDesktopNotifyEnabled(false);
      localStorage.setItem(DESKTOP_NOTIFY_STORAGE_KEY, '0');
      showToast('已关闭后台桌面提醒');
      return;
    }
    if (Notification.permission === 'denied') {
      showToast('浏览器已拦截通知权限，请在地址栏设置中允许通知');
      return;
    }
    const perm =
      Notification.permission === 'granted'
        ? 'granted'
        : await Notification.requestPermission();
    if (perm === 'granted') {
      setDesktopNotifyEnabled(true);
      localStorage.setItem(DESKTOP_NOTIFY_STORAGE_KEY, '1');
      showToast('已开启后台桌面提醒（切走标签页时生效）', 'online');
    } else {
      showToast('未获得浏览器通知权限，仅使用页内与标签页标题提醒');
    }
  }, [desktopNotifySupported, desktopNotifyEnabled, showToast]);

  const handleAlertClick = useCallback(
    (item: NonIntrusiveAlertItem) => {
      dismissAlert(item.mergeKey);
      if (item.threadId) {
        setShowResidents(false);
        setShowPhone(true);
        setPhoneApp('wechat');
        handleSelectPhoneThread(item.threadId);
        return;
      }
      if (item.senderId) {
        setStreetUnreadCount(0);
        const targetOpt = nearbyTargets.find((t) => t.id === item.senderId);
        if (targetOpt) {
          setChatTarget({ kind: targetOpt.kind, id: targetOpt.id });
        }
        setChatFocusSignal((n) => n + 1);
      }
    },
    [dismissAlert, handleSelectPhoneThread, nearbyTargets],
  );

  const handleChatCollapsedChange = useCallback((collapsed: boolean) => {
    chatCollapsedRef.current = collapsed;
    if (!collapsed) setStreetUnreadCount(0);
  }, []);

  const handleChatInputFocusChange = useCallback((focused: boolean) => {
    chatInputFocusedRef.current = focused;
  }, []);

  const handleCycleLighting = () => {
    setLightingMode((m) => (m === 'auto' ? 'day' : m === 'day' ? 'night' : 'auto'));
  };

  return (
    <div className="relative w-full h-full overflow-hidden bg-slate-950">
      <div ref={containerRef} className="w-full h-full" />

      {authReady && !account && (
        <AuthGate kickedReason={kickedReason} onAuthenticated={handleAuthenticated} />
      )}

      {authReady && account && showViewPicker && (
        <ViewModePickerModal
          displayName={account.displayName}
          onConfirm={handleConfirmViewMode}
        />
      )}

      {!activeArcadeVenue && (
        <>
      {account && !showViewPicker && viewMode === 'first_person' && (
        <FirstPersonHud
          hud={fpHud}
          hasCelebrationBanner={Boolean(celebrationBanner)}
          onRequestPointerLock={() => stageRef.current?.requestFirstPersonPointerLock()}
        />
      )}
      <TopBar
        townName={townMap.meta.townName}
        lightingMode={lightingMode}
        isNight={isNight}
        clock={clock}
        showResidents={showResidents}
        residentCount={residents.length}
        activeEventCount={activeEventCount}
        showPhone={showPhone}
        phoneUnreadCount={phoneUnreadCount + (phoneHasPublicUnread ? 1 : 0) + deliveryUnreadCount}
        runMode={runMode}
        viewMode={viewMode}
        avatar={avatar}
        account={account}
        muted={muted}
        volume={volume}
        liveMusicEnabled={liveMusicEnabled}
        liveMusicState={liveMusicState}
        desktopNotifySupported={desktopNotifySupported}
        desktopNotifyEnabled={desktopNotifyEnabled}
        onCycleLighting={handleCycleLighting}
        onToggleResidents={() =>
          setShowResidents((v) => {
            const next = !v;
            if (next) setShowPhone(false);
            return next;
          })
        }
        onTogglePhone={() =>
          setShowPhone((v) => {
            const next = !v;
            if (next) setShowResidents(false);
            return next;
          })
        }
        onToggleRunMode={() =>
          setRunMode((prev) => {
            const next = !prev;
            stageRef.current?.setRunMode(next);
            return next;
          })
        }
        onToggleViewMode={handleToggleViewMode}
        onResetCameraYaw={() => stageRef.current?.resetCameraYaw()}
        onToggleMute={() => setMuted((m) => !m)}
        onToggleLiveMusic={() =>
          setLiveMusicEnabled((prev) => {
            const next = !prev;
            try {
              localStorage.setItem('aitown.liveMusicEnabled', next ? '1' : '0');
            } catch {
              // ignore storage quota errors
            }
            return next;
          })
        }
        onToggleDesktopNotify={() => void handleToggleDesktopNotify()}
        onVolumeChange={(v) => setVolume(v)}
        onChangeOutfit={(c) => void handleChangeOutfit(c)}
        onChangeGender={(g) => void handleChangeGender(g)}
        onLogout={handleLogout}
      />

      {showResidents && (
        <ResidentDirectory
          residents={residents}
          familiarity={familiarity}
          romance={romance}
          onClose={() => setShowResidents(false)}
          onLocate={handleLocateResident}
          onWalkTo={handleWalkToResident}
          onTalk={(r) => {
            if (
              r.floor === avatar.floor &&
              Math.hypot(r.x - avatar.x, r.y - avatar.y) <= CHAT_WHISPER_RADIUS_PX
            ) {
              setChatTarget({ kind: 'resident', id: r.residentId });
              setChatFocusSignal((n) => n + 1);
              stageRef.current?.approachPerson(r.x, r.y, r.floor, {
                kind: 'resident',
                id: r.residentId,
              });
            } else {
              stageRef.current?.approachPerson(r.x, r.y, r.floor, {
                kind: 'resident',
                id: r.residentId,
                autoSelectOnArrive: true,
              });
              showToast(`离 ${r.nickname} 有点远，先走过去`);
            }
          }}
          onOpenDm={(r) => void handleOpenPhoneDm(r.residentId)}
        />
      )}

      {account && (
        <TownPhone
          open={showPhone}
          clock={clock}
          selfAccountId={account.id}
          residents={residents}
          familiarity={familiarity}
          romance={romance}
          threads={phoneThreads}
          activeApp={phoneApp}
          activeThreadId={activePhoneThreadId}
          messagesByThread={phoneMessagesByThread}
          unreadByThread={phoneUnreadByThread}
          typingByThread={phoneTypingByThread}
          onClose={() => setShowPhone(false)}
          onSelectApp={(app) => setPhoneApp(app)}
          onSelectThread={handleSelectPhoneThread}
          onSendMessage={handleSendPhoneMessage}
          onOpenDm={(rid) => void handleOpenPhoneDm(rid)}
          onOpenPlayerDm={(pid) => void handleOpenPhonePlayerDm(pid)}
          onToggleFollow={handleToggleFollow}
          onCreateGroup={handleCreatePhoneGroup}
          onUpdateGroup={handleUpdatePhoneGroup}
          onDeleteGroup={handleDeletePhoneGroup}
          onLeaveGroup={handleLeavePhoneGroup}
          contacts={phoneContacts}
          onGoToLandmark={handleGoToLandmark}
          onLocateResident={handleLocateResident}
          onWalkToResident={handleWalkToResident}
          onTalkResident={(r) => {
            stageRef.current?.approachPerson(r.x, r.y, r.floor, {
              kind: 'resident',
              id: r.residentId,
              autoSelectOnArrive: true,
            });
            showToast(`正走去和 ${r.nickname} 当面搭话`);
          }}
          deliveryOrders={deliveryOrders}
          deliveryUnreadCount={deliveryUnreadCount}
          onPlaceDeliveryOrder={async (payload) => {
            if (!token) throw new Error('请先登录');
            const order = await placeDeliveryOrderApi(token, payload);
            setDeliveryOrders((prev) => [order, ...prev.filter((o) => o.id !== order.id)].slice(0, 40));
          }}
          onAcknowledgeDeliveries={() => {
            setDeliveryUnreadCount(0);
            if (token) void acknowledgeDeliveriesApi(token);
          }}
        />
      )}

      {showBulletinBoard && (
        <BulletinBoardModal
          items={streetFeed}
          onClose={() => setShowBulletinBoard(false)}
          onGoToLandmark={handleGoToLandmark}
        />
      )}

      {showHonorBoard && (
        <HonorBoardModal
          token={token}
          selfAccountId={account?.id ?? null}
          initialSlots={honorSlots}
          onClose={() => setShowHonorBoard(false)}
          onFlyToBillboard={() => stageRef.current?.flyToHonorCelebration()}
          onGoToVenue={(venueId) => {
            const venue = getArcadeVenue(venueId);
            if (!venue) return;
            const pos = getArcadeVenueMapPos(venue);
            stageRef.current?.walkToTarget(pos.x, pos.y, 1);
            showToast(`正在前往 ${venue.icon} ${venue.name}`);
          }}
        />
      )}

      {celebrationBanner && (
        <div className="absolute top-14 left-1/2 -translate-x-1/2 z-30 max-w-[92vw] flex items-center gap-2.5 px-4 py-2 rounded-full bg-gradient-to-r from-red-950/95 via-amber-900/95 to-red-950/95 border border-amber-300/70 shadow-2xl text-amber-100 backdrop-blur-md">
          <span className="text-sm shrink-0">🎊</span>
          <span className="text-xs font-bold truncate">
            全城喜报：<span className="text-yellow-300">{celebrationBanner.displayName}</span> 刷新「
            {celebrationBanner.icon} {celebrationBanner.shortTitle}」历史纪录（
            <span className="text-yellow-200">{celebrationBanner.metricLabel}</span>）！
          </span>
          <button
            type="button"
            onClick={() => stageRef.current?.flyToHonorCelebration()}
            className="shrink-0 px-2.5 py-1 rounded-full bg-amber-400 hover:bg-amber-300 text-slate-950 text-[11px] font-extrabold transition"
          >
            👀 飞镜看大屏礼花
          </button>
          <button
            type="button"
            onClick={() => setShowHonorBoard(true)}
            className="shrink-0 px-2 py-1 rounded-full bg-slate-900/70 hover:bg-slate-800 border border-amber-300/40 text-amber-200 text-[11px] font-semibold transition"
          >
            🏆 总榜
          </button>
          <button
            type="button"
            onClick={() => setCelebrationBanner(null)}
            className="shrink-0 text-amber-200/80 hover:text-white text-xs px-1"
            aria-label="关闭喜报"
          >
            ✕
          </button>
        </div>
      )}

      {account && (
        <ChatPanel
          messages={messages}
          selfAccountId={account.id}
          nearbyTargets={nearbyTargets}
          selectedTarget={chatTarget}
          sending={sendingTalk}
          focusSignal={chatFocusSignal}
          unreadCount={streetUnreadCount}
          highlightedIds={highlightedChatIds}
          onCollapsedChange={handleChatCollapsedChange}
          onInputFocusChange={handleChatInputFocusChange}
          onSelectTarget={handleSelectChatTarget}
          onSend={handleSendChat}
        />
      )}

      <div className="absolute left-3 bottom-3 bg-slate-900/82 backdrop-blur-md border border-slate-700/80 rounded-xl px-3 py-1.5 text-[11px] text-slate-300 z-20">
        <span className="text-amber-300 font-semibold">WASD / Shift / Space</span> 跑跳 ·{' '}
        <span className="text-amber-200 font-semibold">Ctrl/C</span> 蹲伏滑铲 ·{' '}
        <span className="text-sky-300 font-semibold">点地/空椅/街坊</span> 寻路搭话 ·{' '}
        <span className="text-sky-300 font-semibold">Shift+左键</span> 360°旋转 ·{' '}
        <span className="text-amber-200 font-semibold">E</span> 互动 ·{' '}
        <span className="text-emerald-200 font-semibold">P</span> 手机 ·{' '}
        <span className="text-sky-200 font-semibold">Enter</span> 聊天
      </div>

      {(() => {
        if (activeArcadeVenue) return null;
        const wx = -DIORAMA_HALF_M + avatar.x / DIORAMA_PX_PER_METER;
        const wz = -DIORAMA_HALF_M + avatar.y / DIORAMA_PX_PER_METER;
        const nearGate =
          wx >= DIORAMA_ZOMBIE_PARK.minX - 6 &&
          wx <= DIORAMA_ZOMBIE_PARK.maxX + 6 &&
          wz >= DIORAMA_ZOMBIE_PARK.minZ - 5 &&
          wz <= DIORAMA_ZOMBIE_PARK.maxZ + 8.5;
        if (!nearGate) return null;
        return (
          <div className="absolute bottom-24 left-1/2 -translate-x-1/2 z-30 flex items-center gap-1.5 rounded-full bg-slate-950/90 backdrop-blur-md border border-lime-500/50 px-3 py-1.5 shadow-2xl text-xs text-slate-100">
            <span className="text-[11px] font-bold text-lime-300 mr-1">🧟 隔栏逗尸</span>
            {(
              [
                ['clang', '🔔 敲铁门'],
                ['meat', '🥩 扔生肉'],
                ['hotpot', '🌶️ 扔火锅底料'],
                ['cracker', '🧨 丢鞭炮'],
              ] as const
            ).map(([kind, label]) => (
              <button
                key={kind}
                type="button"
                onClick={() => {
                  const msg = stageRef.current?.triggerZombieTease(kind);
                  if (msg) showToast(msg);
                }}
                className="px-2.5 py-1 rounded-full bg-slate-800/90 hover:bg-lime-900/80 border border-slate-700 hover:border-lime-400/60 text-[11px] font-semibold transition"
              >
                {label}
              </button>
            ))}
          </div>
        );
      })()}

      {nearAction && !activeArcadeVenue && (
        <button
          type="button"
          onClick={() => stageRef.current?.triggerNearAction()}
          className={`absolute bottom-14 left-1/2 -translate-x-1/2 px-4 py-2 rounded-full border text-white text-xs font-semibold shadow-2xl z-30 transition ${
            nearAction.kind === 'stand'
              ? 'bg-amber-600/95 hover:bg-amber-500 border-amber-300'
              : nearAction.kind === 'lift'
                ? 'bg-gradient-to-r from-cyan-600 to-sky-500 hover:from-cyan-500 hover:to-sky-400 border-cyan-200'
                : nearAction.kind === 'arcade'
                ? 'bg-gradient-to-r from-orange-600 to-amber-500 hover:from-orange-500 hover:to-amber-400 border-amber-200'
                : nearAction.kind === 'honor'
                  ? 'bg-gradient-to-r from-amber-600 to-yellow-500 hover:from-amber-500 hover:to-yellow-400 border-yellow-200 text-slate-950'
                  : nearAction.kind === 'resident'
                  ? 'bg-amber-600/95 hover:bg-amber-500 border-amber-300'
                  : nearAction.kind === 'slot'
                    ? 'bg-emerald-600/95 hover:bg-emerald-500 border-emerald-300'
                    : 'bg-sky-600/95 hover:bg-sky-500 border-sky-300'
          }`}
        >
          按 <kbd className="px-1.5 py-0.5 mx-1 rounded bg-slate-900/70">E</kbd> {nearAction.label}
        </button>
      )}

      <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1.5 rounded-full bg-slate-900/85 backdrop-blur-md border border-slate-700/80 px-2.5 py-1 text-[11px] text-slate-200 shadow-xl">
        {(
          [
            ['auto', '实时'],
            ['dawn', '清晨'],
            ['day', '午后'],
            ['dusk', '黄昏'],
            ['night', '夜晚'],
          ] as Array<[DioramaTimeOfDay | 'auto', string]>
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => {
              setDioramaTimeMode(id);
              if (id === 'auto') setLightingMode('auto');
              stageRef.current?.setDioramaTime(id);
            }}
            className={`px-2 py-0.5 rounded-full transition ${
              dioramaTimeMode === id
                ? 'bg-amber-400 text-slate-950 font-semibold'
                : 'hover:bg-slate-800 text-slate-300'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <Minimap
        map={townMap}
        avatar={avatar}
        onJump={(x, y, fl) => stageRef.current?.jumpTo(x, y, fl ?? 1)}
      />
        </>
      )}

      {showDebugDrawer && (
        <ResidentDebugDrawer
          residents={residents}
          initialResidentId={residents[0]?.residentId ?? null}
          onClose={() => setShowDebugDrawer(false)}
        />
      )}

      {activeArcadeVenue && token && account && (() => {
        const atmoTime =
          stageRef.current?.getActiveTimeOfDay() ??
          (dioramaTimeMode === 'auto' ? 'day' : dioramaTimeMode);
        const commonProps = {
          token,
          pocketCash: account.pocketCash ?? 0,
          timeOfDay: atmoTime,
          onPocketCashChange: (nextCash: number) => {
            setAccount((prev) => (prev ? { ...prev, pocketCash: nextCash } : prev));
          },
          onActivityUpdate: (label: string, streak?: number) => {
            socketRef.current?.emit('arcade:update', { label, streak });
          },
          onToast: showToast,
          onClose: () => {
            setActiveArcadeVenue(null);
            stageRef.current?.setSelfArcadeVenue(null);
            socketRef.current?.emit('arcade:leave');
          },
        };
        if (activeArcadeVenue === 'basketball') {
          return (
            <BasketballArcadeOverlay
              token={token}
              displayName={account.displayName}
              pocketCash={commonProps.pocketCash}
              stage={stageRef.current}
              onPocketCashChange={commonProps.onPocketCashChange}
              onActivityUpdate={commonProps.onActivityUpdate}
              onToast={showToast}
              onClose={commonProps.onClose}
            />
          );
        }
        if (activeArcadeVenue === 'fishing') {
          return <FishingArcadeModal {...commonProps} displayName={account.displayName} />;
        }
        if (activeArcadeVenue === 'cinema') {
          return (
            <CinemaArcadeModal
              token={token}
              onActivityUpdate={(label) => socketRef.current?.emit('arcade:update', { label })}
              onToast={showToast}
              onClose={commonProps.onClose}
            />
          );
        }
        if (activeArcadeVenue === 'parkour') {
          return (
            <ParkourArcadeOverlay
              token={token}
              stage={stageRef.current}
              onPocketCashChange={commonProps.onPocketCashChange}
              onActivityUpdate={commonProps.onActivityUpdate}
              onToast={showToast}
              onClose={commonProps.onClose}
            />
          );
        }
        if (activeArcadeVenue === 'drone') {
          return (
            <DroneArcadeOverlay
              token={token}
              stage={stageRef.current}
              onPocketCashChange={commonProps.onPocketCashChange}
              onActivityUpdate={commonProps.onActivityUpdate}
              onToast={showToast}
              onClose={commonProps.onClose}
            />
          );
        }
        if (activeArcadeVenue === 'kart') {
          return (
            <KartArcadeOverlay
              token={token}
              accountId={account.id}
              socket={socketRef.current}
              stage={stageRef.current}
              autoJoinRoomId={autoJoinKartRoomId}
              onAutoJoinConsumed={handleConsumeKartAutoJoin}
              onPocketCashChange={commonProps.onPocketCashChange}
              onActivityUpdate={commonProps.onActivityUpdate}
              onToast={showToast}
              onClose={() => {
                setAutoJoinKartRoomId(null);
                commonProps.onClose();
              }}
            />
          );
        }
        if (activeArcadeVenue === 'zombie') {
          return (
            <ZombieDefenseOverlay
              token={token}
              stage={stageRef.current}
              onPocketCashChange={commonProps.onPocketCashChange}
              onActivityUpdate={commonProps.onActivityUpdate}
              onToast={showToast}
              onClose={commonProps.onClose}
            />
          );
        }
        if (activeArcadeVenue === 'breakout') {
          return (
            <BreakoutOverlay
              token={token}
              stage={stageRef.current}
              onPocketCashChange={commonProps.onPocketCashChange}
              onActivityUpdate={commonProps.onActivityUpdate}
              onToast={showToast}
              onClose={commonProps.onClose}
            />
          );
        }
        return <RhythmArcadeModal {...commonProps} venueId={activeArcadeVenue} />;
      })()}

      {indoorRoster && (
        <div className="absolute top-20 left-1/2 -translate-x-1/2 w-80 bg-slate-900/95 backdrop-blur-md border border-amber-400/60 rounded-2xl shadow-2xl p-4 z-40 text-slate-100">
          <div className="flex items-center justify-between mb-3">
            <div className="font-semibold text-sm text-amber-300">
              🏠 {indoorRoster.buildingName}（屋内 {indoorRoster.residents.length} 人）
            </div>
            <button
              type="button"
              onClick={() => setIndoorRoster(null)}
              className="text-xs text-slate-400 hover:text-white px-1.5 py-0.5 rounded bg-slate-800"
            >
              关闭
            </button>
          </div>
          <div className="space-y-2 max-h-64 overflow-y-auto">
            {indoorRoster.residents.map((r) => (
              <div
                key={r.residentId}
                className="flex items-center justify-between gap-2 bg-slate-800/80 border border-slate-700/70 rounded-xl px-3 py-2"
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-100 truncate">
                    {r.nickname} · <span className="text-slate-400 font-normal">{r.occupation}</span>
                  </div>
                  <div className="text-[11px] text-amber-200/80 truncate">{r.activityLabel}</div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={async () => {
                      if (!token) return;
                      const res = await knockResidentApi(token, r.residentId);
                      if (res.ok) {
                        showToast(res.message ?? `已敲门叫出${r.nickname}`);
                        setIndoorRoster(null);
                      } else {
                        showToast(res.error ?? '敲门失败');
                      }
                    }}
                    className="px-2 py-1 rounded-lg bg-amber-600 hover:bg-amber-500 text-[11px] font-semibold text-white"
                  >
                    敲门叫出
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIndoorRoster(null);
                      void handleOpenPhoneDm(r.residentId);
                    }}
                    className="px-2 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-[11px] font-semibold text-white"
                  >
                    发微聊
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {kartInvite && !activeArcadeVenue && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 backdrop-blur-sm p-4">
          <div className="w-[min(92vw,380px)] rounded-3xl bg-slate-900/95 border border-emerald-400/55 shadow-2xl p-5 text-slate-100 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-amber-400 to-rose-500 flex items-center justify-center text-2xl shadow-lg shrink-0">
                🏎️
              </div>
              <div className="min-w-0">
                <div className="text-xs font-bold text-emerald-300 tracking-wide">
                  街坊卡丁车联机约战 · {kartInvite.memberCount}/{kartInvite.maxPlayers} 人
                </div>
                <h3 className="text-base font-black text-white mt-0.5 truncate">
                  {kartInvite.hostName} 喊你来飙车！
                </h3>
                <p className="text-xs text-slate-300 mt-1 leading-relaxed">
                  正在「{kartInvite.trackId === 'coaster' ? '锦官云霄 · 高空过山车' : '蓉城大风车 · 实景街区'}」开启真人联机发车格（2–3 人同场漂移，不足 3 人自动补 AI）。
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setKartInvite(null)}
                className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold transition"
              >
                稍后再说
              </button>
              <button
                type="button"
                onClick={() => {
                  const roomId = kartInvite.roomId;
                  setKartInvite(null);
                  setAutoJoinKartRoomId(roomId);
                  setActiveArcadeVenue('kart');
                  stageRef.current?.setSelfArcadeVenue('kart');
                  socketRef.current?.emit('arcade:enter', { venueId: 'kart' });
                }}
                className="flex-1 py-2.5 rounded-xl bg-gradient-to-r from-emerald-400 via-teal-400 to-cyan-400 hover:from-emerald-300 hover:to-cyan-300 text-slate-950 font-black text-xs shadow-lg shadow-emerald-500/25 transition"
              >
                🚀 立即参战
              </button>
            </div>
          </div>
        </div>
      )}

      <NotificationLayer
        systemNotices={systemNotices}
        alerts={alerts}
        passive={Boolean(activeArcadeVenue || pointerLocked)}
        onAlertClick={handleAlertClick}
        onDismissAlert={dismissAlert}
      />
    </div>
  );
}
