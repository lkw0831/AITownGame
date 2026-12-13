import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import {
  CHAT_WHISPER_RADIUS_PX,
  PUBLIC_GROUP_ID,
  createDefaultTownMap,
  type AccountProfile,
  type Building,
  type ChatMessage,
  type CinemaMarqueeState,
  type DeliveryOrder,
  type DeliveryReceivedPayload,
  type FamiliarityLabel,
  type Gender,
  type InteractionSlot,
  type NowShowingMovie,
  type OutfitColorId,
  type PhoneMessage,
  type PhonePlayerContact,
  type PhoneThread,
  type PhoneTypingEvent,
  type PlayerSnapshot,
  type ResidentSnapshot,
  type RomanceLabel,
  type StreetFeedItem,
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
  fetchLlmConfig,
  fetchPhoneMessages,
  fetchTownMap,
  fetchTtsStatus,
  knockResidentApi,
  leavePhoneGroup,
  markPhoneThreadRead,
  openPhoneDm,
  openPhonePlayerDm,
  placeDeliveryOrderApi,
  saveTownMap,
  synthesizeResidentSpeech,
  updateAccountProfile,
  updatePhoneGroup,
  uploadTextureFile,
} from './api.js';
import { AuthGate } from './components/AuthGate.js';
import { BulletinBoardModal } from './components/BulletinBoardModal.js';
import { ChatPanel, type ChatTarget, type ChatTargetOption } from './components/ChatPanel.js';
import { LlmSettingsModal } from './components/LlmSettingsModal.js';
import { Minimap } from './components/Minimap.js';
import { ResidentDirectory, isResidentEventActive } from './components/ResidentDirectory.js';
import { TopBar, type LightingMode } from './components/TopBar.js';
import { TownPhone, type PhoneAppId } from './components/TownPhone.js';
import { EditorSidebar } from './editor/EditorSidebar.js';
import { InspectorPanel } from './editor/InspectorPanel.js';
import {
  createBuildingFromPreset,
  createPropFromPreset,
  type BuildingPresetDef,
  type PropPresetDef,
} from './editor/presets.js';
import { useUndoHistory } from './editor/useUndoHistory.js';
import {
  TownStage,
  type AppMode,
  type AvatarState,
  type EditorTool,
  type NearAction,
  type SelectionTarget,
} from './engine/TownStage.js';
import { GlbTownStage } from './glbScene/GlbTownStage.js';
import { BoutiqueDioramaStage } from './diorama/BoutiqueDioramaStage.js';
import type { DioramaTimeOfDay, DioramaWeather } from './diorama/dioramaPalette.js';

const VOICE_ENABLED_KEY = 'aitown_npc_voice_enabled_v1';

function isInputFocused(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.tagName === 'INPUT' ||
    target.tagName === 'TEXTAREA' ||
    target.tagName === 'SELECT' ||
    target.isContentEditable
  );
}

export function App() {
  const containerRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<TownStage | GlbTownStage | BoutiqueDioramaStage | null>(null);
  const [dioramaTimeMode, setDioramaTimeMode] = useState<DioramaTimeOfDay | 'auto'>('auto');
  const [dioramaWeather, setDioramaWeather] = useState<DioramaWeather>('clear');
  const socketRef = useRef<Socket | null>(null);
  const cinemaMoviesRef = useRef<NowShowingMovie[]>([]);

  const history = useUndoHistory<TownMap>(() => createDefaultTownMap());
  const [loaded, setLoaded] = useState(false);

  // Auth state
  const [authReady, setAuthReady] = useState(false);
  const [token, setToken] = useState<string | null>(() => localStorage.getItem(AUTH_TOKEN_KEY));
  const [account, setAccount] = useState<AccountProfile | null>(null);
  const [kickedReason, setKickedReason] = useState<string | null>(null);

  // Stage & UI state
  const [mode, setMode] = useState<AppMode>('explore');
  const [tool, setTool] = useState<EditorTool>('select');
  const [editorFloor, setEditorFloor] = useState(1);
  const [draftCount, setDraftCount] = useState(0);
  const [lightingMode, setLightingMode] = useState<LightingMode>('auto');
  const [clock, setClock] = useState<TownClockState | null>(null);
  const [cutawayAll, setCutawayAll] = useState(false);
  const [runMode, setRunMode] = useState(false);
  const [muted, setMuted] = useState(false);
  const [voiceEnabled, setVoiceEnabled] = useState<boolean>(
    () => localStorage.getItem(VOICE_ENABLED_KEY) !== 'false',
  );
  const [volume, setVolume] = useState(0.25);
  const [showGhost, setShowGhost] = useState(true);
  const [ghostSide, setGhostSide] = useState<'left' | 'right'>('right');
  const [selection, setSelection] = useState<SelectionTarget>(null);
  const [avatar, setAvatar] = useState<AvatarState>(() => {
    const plaza = history.present.landmarks.find((l) => l.id === 'lm_plaza_center');
    return {
      x: plaza?.x ?? 10800,
      y: plaza?.y ?? 4500,
      floor: 1,
      facing: 'down',
    };
  });
  const [nearAction, setNearAction] = useState<NearAction>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [remotePlayers, setRemotePlayers] = useState<PlayerSnapshot[]>([]);
  const [residents, setResidents] = useState<ResidentSnapshot[]>([]);
  const [familiarity, setFamiliarity] = useState<Record<string, FamiliarityLabel>>({});
  const [romance, setRomance] = useState<Record<string, RomanceLabel>>({});
  const [showResidents, setShowResidents] = useState(false);
  const [showLlmSettings, setShowLlmSettings] = useState(false);
  const [showBulletinBoard, setShowBulletinBoard] = useState(false);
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
  const [llmEnabled, setLlmEnabled] = useState(false);
  const [ttsReady, setTtsReady] = useState(false);
  const [chatTarget, setChatTarget] = useState<ChatTarget>({ kind: 'nearby' });
  const [chatFocusSignal, setChatFocusSignal] = useState(0);
  const ttsReadyRef = useRef(false);
  const mutedRef = useRef(false);
  const voiceEnabledRef = useRef(voiceEnabled);
  const volumeRef = useRef(0.25);
  const avatarRef = useRef<AvatarState>(avatar);
  const residentsRef = useRef<ResidentSnapshot[]>([]);
  const activeVoiceAudioRef = useRef<HTMLAudioElement | null>(null);
  const [sendingTalk, setSendingTalk] = useState(false);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<number | null>(null);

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

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 2600);
  }, []);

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
    ttsReadyRef.current = ttsReady;
  }, [ttsReady]);
  useEffect(() => {
    mutedRef.current = muted;
    if (muted) activeVoiceAudioRef.current?.pause();
  }, [muted]);
  useEffect(() => {
    voiceEnabledRef.current = voiceEnabled;
    localStorage.setItem(VOICE_ENABLED_KEY, String(voiceEnabled));
    if (!voiceEnabled) {
      activeVoiceAudioRef.current?.pause();
      activeVoiceAudioRef.current = null;
    }
  }, [voiceEnabled]);
  useEffect(() => {
    volumeRef.current = volume;
  }, [volume]);
  useEffect(() => {
    avatarRef.current = avatar;
  }, [avatar]);
  useEffect(() => {
    residentsRef.current = residents;
  }, [residents]);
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

  const playSpatialResidentSpeech = useCallback(
    async (residentId: string, content: string, authToken: string, isWhisper: boolean) => {
      if (!voiceEnabledRef.current || !ttsReadyRef.current || mutedRef.current || !content.trim()) {
        return;
      }
      const res = residentsRef.current.find((r) => r.residentId === residentId);
      let distanceGain = 1;
      if (!isWhisper) {
        if (!res || res.floor !== avatarRef.current.floor) return;
        const dist = Math.hypot(res.x - avatarRef.current.x, res.y - avatarRef.current.y);
        if (dist > 480) return;
        distanceGain = Math.max(0.28, 1 - dist / 520);
      }
      try {
        const blob = await synthesizeResidentSpeech(authToken, residentId, content);
        if (!blob || mutedRef.current || !voiceEnabledRef.current) return;
        const url = URL.createObjectURL(blob);
        activeVoiceAudioRef.current?.pause();
        const audio = new Audio(url);
        // Spoken voice stays clearly audible relative to quiet ambient volume
        audio.volume = Math.min(1, Math.max(0.18, volumeRef.current * 2.4) * distanceGain);
        activeVoiceAudioRef.current = audio;
        audio.onended = () => URL.revokeObjectURL(url);
        audio.onerror = () => URL.revokeObjectURL(url);
        void audio.play().catch(() => URL.revokeObjectURL(url));
      } catch {
        // Silent fallback to text bubble
      }
    },
    [],
  );

  // Load persisted town_map.json & initial LLM/TTS status on boot
  useEffect(() => {
    let active = true;
    fetchLlmConfig()
      .then((cfg) => {
        if (active) setLlmEnabled(cfg.enabled);
      })
      .catch(() => {});
    fetchTtsStatus()
      .then((st) => {
        if (active) setTtsReady(st.ready);
      })
      .catch(() => {});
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
        history.reset(map);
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
  }, [history.reset, showToast]);

  // Mount Three.js stage once map is loaded
  useEffect(() => {
    if (!loaded || !containerRef.current) return;
    let disposed = false;

    const stageCallbacks = {
      onAvatarChange: (st: AvatarState) => setAvatar(st),
      onNearActionChange: (act: NearAction) => setNearAction(act),
      onSelect: (sel: SelectionTarget) => setSelection(sel),
      onMapCommit: (nextMap: TownMap) => history.commit(nextMap),
      onToast: showToast,
      onDraftCountChange: (c: number) => setDraftCount(c),
      onLocalMove: (mv: {
        x: number;
        y: number;
        floor: number;
        yawRad: number;
        moving: boolean;
        sprinting: boolean;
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
      onOpenBulletinBoard: () => {
        setShowBulletinBoard(true);
      },
      onBuildingRosterClick: (
        buildingId: string,
        buildingName: string,
        list: ResidentSnapshot[],
      ) => {
        setIndoorRoster({ buildingId, buildingName, residents: list });
      },
    };

    const createStage: Promise<TownStage | GlbTownStage | BoutiqueDioramaStage> =
      history.present.meta.sceneMode === 'diorama'
        ? BoutiqueDioramaStage.create(containerRef.current, history.present, stageCallbacks)
        : history.present.meta.sceneMode === 'glb'
          ? GlbTownStage.create(containerRef.current, history.present, stageCallbacks)
          : TownStage.create(containerRef.current, history.present, stageCallbacks);

    createStage.then((stage) => {
      if (disposed) {
        stage.destroy();
        return;
      }
      stageRef.current = stage;
      stage.setAudioOptions(muted, volume);
      stage.setNight(isNight);
      if (cinemaMoviesRef.current.length > 0) {
        stage.setCinemaMovies(cinemaMoviesRef.current);
      }
      if (account) {
        stage.setSelfProfile(account.id, account.displayName, account.outfitColor);
        stage.jumpTo(account.lastX, account.lastY, account.lastFloor, false);
      }
    });

    return () => {
      disposed = true;
      stageRef.current?.destroy();
      stageRef.current = null;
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
      }) => {
        setMessages([]);
        setSendingTalk(false);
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
        if (data.residents) {
          setResidents(data.residents);
          stageRef.current?.syncResidents(data.residents);
        }
        stageRef.current?.setSelfProfile(
          data.self.accountId,
          data.self.displayName,
          data.self.outfitColor,
        );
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
        setRemotePlayers(data.players);
        stageRef.current?.syncRemotePlayers(data.players, data.occupiedSlots);
        if (data.residents) {
          setResidents(data.residents);
          stageRef.current?.syncResidents(data.residents);
        }
      },
    );

    sock.on('world:clock', (nextClock: TownClockState) => {
      setClock(nextClock);
    });

    sock.on('cinema:marquee', (state: CinemaMarqueeState) => {
      cinemaMoviesRef.current = state.movies;
      stageRef.current?.setCinemaMovies(state.movies);
    });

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
        setRemotePlayers((prev) => [
          ...prev.filter((p) => p.accountId !== joined.accountId),
          joined,
        ]);
        showToast(`${joined.displayName} 走进了玉林社区`);
      }
    });

    sock.on('player:left', (data: { accountId: string }) => {
      setRemotePlayers((prev) => prev.filter((p) => p.accountId !== data.accountId));
      stageRef.current?.removeRemotePlayer(data.accountId);
    });

    sock.on('player:teleported', (data: { x: number; y: number; floor: number }) => {
      stageRef.current?.jumpTo(data.x, data.y, data.floor, false);
    });

    sock.on('chat:message', (msg: ChatMessage) => {
      setMessages((prev) => [...prev.slice(-79), msg]);
      stageRef.current?.showPlayerChatBubble(msg.accountId, msg.content);
      if (msg.accountId.startsWith('res_')) {
        void playSpatialResidentSpeech(
          msg.accountId,
          msg.content,
          token,
          msg.channel === 'whisper',
        );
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
        activePhoneThreadRef.current === msg.threadId;
      const isOwnEcho = msg.senderKind === 'player' && msg.senderId === account.id;
      if (viewingThisThread) {
        socketRef.current?.emit('phone:read', { threadId: msg.threadId, lastReadMessageId: msg.id });
      } else if (!isOwnEcho) {
        setPhoneUnreadByThread((prev) => ({
          ...prev,
          [msg.threadId]: (prev[msg.threadId] ?? 0) + 1,
        }));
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
      sock.disconnect();
      socketRef.current = null;
    };
  }, [token, account?.id, loaded, showToast]);

  // Push UI toggle changes into Three.js stage
  useEffect(() => {
    stageRef.current?.setMap(history.present, true);
  }, [history.present]);

  useEffect(() => {
    stageRef.current?.setMode(mode);
    if (mode === 'explore') setSelection(null);
    if (mode === 'editor') {
      setShowResidents(false);
      setShowPhone(false);
    }
  }, [mode]);

  useEffect(() => {
    stageRef.current?.setEditorTool(tool);
  }, [tool]);

  useEffect(() => {
    stageRef.current?.setEditorFloor(editorFloor);
  }, [editorFloor]);

  useEffect(() => {
    stageRef.current?.setSelection(selection);
  }, [selection]);

  useEffect(() => {
    const stage = stageRef.current;
    if (stage instanceof BoutiqueDioramaStage) {
      stage.setLightingLock(lightingMode);
    } else {
      stage?.setNight(isNight);
    }
  }, [isNight, lightingMode]);

  useEffect(() => {
    stageRef.current?.setCutawayAll(cutawayAll);
  }, [cutawayAll]);

  useEffect(() => {
    stageRef.current?.setAudioOptions(muted, volume);
  }, [muted, volume]);

  useEffect(() => {
    stageRef.current?.setGhostOptions(showGhost, ghostSide);
  }, [showGhost, ghostSide]);

  useEffect(() => {
    if (!history.dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [history.dirty]);

  const handleSave = useCallback(async () => {
    setSaving(true);
    try {
      const saved = await saveTownMap(history.present);
      history.markSaved(saved);
      showToast('已保存至 /data/town_map.json（已自动备份 .bak）');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  }, [history, showToast]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isInputFocused(e.target)) return;
      if (mode === 'explore' && e.key.toLowerCase() === 'p' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        setShowPhone((v) => {
          const next = !v;
          if (next) setShowResidents(false);
          return next;
        });
        return;
      }
      if (mode !== 'editor') return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) history.redo();
        else history.undo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        history.redo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void handleSave();
      } else if (e.key.toLowerCase() === 'r' && selection?.kind === 'prop') {
        e.preventDefault();
        const delta = e.shiftKey ? -45 : 45;
        history.commit({
          ...history.present,
          props: history.present.props.map((p) =>
            p.id === selection.id
              ? { ...p, rotationDeg: (((p.rotationDeg ?? 0) + delta) % 360 + 360) % 360 }
              : p,
          ),
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mode, history, handleSave, selection]);

  const handleAuthenticated = (nextToken: string, nextAccount: AccountProfile) => {
    localStorage.setItem(AUTH_TOKEN_KEY, nextToken);
    setToken(nextToken);
    setAccount(nextAccount);
    setKickedReason(null);
    showToast(`欢迎回到成都·玉林社区，${nextAccount.displayName}`);
  };

  const handleLogout = () => {
    socketRef.current?.disconnect();
    localStorage.removeItem(AUTH_TOKEN_KEY);
    setToken(null);
    setAccount(null);
    setMessages([]);
    setRemotePlayers([]);
    setPhoneThreads([]);
    setPhoneContacts([]);
    setPhoneMessagesByThread({});
    setPhoneUnreadByThread({});
    setPhoneTypingByThread({});
    setActivePhoneThreadId(null);
    setShowPhone(false);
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
      const lm = history.present.landmarks.find((l) => l.id === landmarkId);
      if (!lm) return;
      stageRef.current?.walkToTarget(lm.x, lm.y, lm.floor);
      stageRef.current?.focusWorldPoint(lm.x, lm.y);
      showToast(`正寻路前往 ${lm.name} 瞅瞅`);
    },
    [history.present.landmarks, showToast],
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

  const handleCycleLighting = () => {
    setLightingMode((m) => (m === 'auto' ? 'day' : m === 'day' ? 'night' : 'auto'));
  };

  const handleSpawnBuilding = (def: BuildingPresetDef) => {
    const b = createBuildingFromPreset(def, avatar.x, avatar.y);
    history.commit({ ...history.present, buildings: [...history.present.buildings, b] });
    setSelection({ kind: 'building', id: b.id });
    setTool('select');
    showToast(`已添加建筑：${b.name}`);
  };

  const handleSpawnProp = (def: PropPresetDef) => {
    const p = createPropFromPreset(def, avatar.x + 40, avatar.y + 40, editorFloor);
    history.commit({ ...history.present, props: [...history.present.props, p] });
    setSelection({ kind: 'prop', id: p.id });
    setTool('select');
    showToast(`已添加物件：${p.name}`);
  };

  const handleUploadCustomProp = async (file: File) => {
    try {
      const url = await uploadTextureFile(file);
      const p = createPropFromPreset(
        { preset: 'custom', name: file.name.replace(/\.[^.]+$/, ''), group: '自定义', width: 120, height: 120 },
        avatar.x,
        avatar.y,
        editorFloor,
        url,
      );
      history.commit({ ...history.present, props: [...history.present.props, p] });
      setSelection({ kind: 'prop', id: p.id });
      setTool('select');
      showToast('自定义贴图物件已上传并放置');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '上传失败');
    }
  };

  const handleUploadBuildingTexture = async (
    buildingId: string,
    slot: keyof Building['textures'],
    file: File,
  ) => {
    try {
      const url = await uploadTextureFile(file);
      history.commit({
        ...history.present,
        buildings: history.present.buildings.map((b) =>
          b.id === buildingId ? { ...b, textures: { ...b.textures, [slot]: url } } : b,
        ),
      });
      showToast(`已热替换建筑贴图槽位：${slot}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '贴图上传失败');
    }
  };

  const handleUploadPropTexture = async (propId: string, file: File) => {
    try {
      const url = await uploadTextureFile(file);
      history.commit({
        ...history.present,
        props: history.present.props.map((p) => (p.id === propId ? { ...p, texture: url } : p)),
      });
      showToast('已热替换物件贴图');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '贴图上传失败');
    }
  };

  return (
    <div className="relative w-full h-full overflow-hidden bg-slate-950">
      <div ref={containerRef} className="w-full h-full" />

      {authReady && !account && (
        <AuthGate kickedReason={kickedReason} onAuthenticated={handleAuthenticated} />
      )}

      <TopBar
        townName={history.present.meta.townName}
        mode={mode}
        lightingMode={lightingMode}
        isNight={isNight}
        clock={clock}
        showResidents={showResidents}
        residentCount={residents.length}
        activeEventCount={activeEventCount}
        showPhone={showPhone}
        phoneUnreadCount={phoneUnreadCount + (phoneHasPublicUnread ? 1 : 0) + deliveryUnreadCount}
        llmEnabled={llmEnabled}
        cutawayAll={cutawayAll}
        runMode={runMode}
        avatar={avatar}
        account={account}
        muted={muted}
        voiceEnabled={voiceEnabled}
        volume={volume}
        dirty={history.dirty}
        saving={saving}
        canUndo={history.canUndo}
        canRedo={history.canRedo}
        onToggleMode={() => {
          if (history.present.meta.sceneMode === 'glb' || history.present.meta.sceneMode === 'diorama') {
            showToast('300m 微缩沙盘社区已内置完整街区与寻路，无需手动摆建筑');
            return;
          }
          setMode((m) => (m === 'explore' ? 'editor' : 'explore'));
        }}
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
        onOpenLlmSettings={() => setShowLlmSettings(true)}
        onToggleCutawayAll={() => setCutawayAll((c) => !c)}
        onToggleRunMode={() =>
          setRunMode((prev) => {
            const next = !prev;
            stageRef.current?.setRunMode(next);
            return next;
          })
        }
        onResetCameraYaw={() => stageRef.current?.resetCameraYaw()}
        onToggleMute={() => setMuted((m) => !m)}
        onToggleVoice={() => setVoiceEnabled((v) => !v)}
        onVolumeChange={(v) => setVolume(v)}
        onChangeOutfit={(c) => void handleChangeOutfit(c)}
        onChangeGender={(g) => void handleChangeGender(g)}
        onLogout={handleLogout}
        onUndo={history.undo}
        onRedo={history.redo}
        onSave={() => void handleSave()}
      />

      {mode === 'editor' && (
        <>
          <EditorSidebar
            tool={tool}
            editorFloor={editorFloor}
            draftVertexCount={draftCount}
            showGhost={showGhost}
            ghostSide={ghostSide}
            onToolChange={setTool}
            onFloorChange={setEditorFloor}
            onFinishPolygon={() => stageRef.current?.finishDraftPolygon()}
            onCancelPolygon={() => stageRef.current?.cancelDraftPolygon()}
            onToggleGhost={() => setShowGhost((g) => !g)}
            onFlipGhostSide={() => setGhostSide((s) => (s === 'right' ? 'left' : 'right'))}
            onSpawnBuilding={handleSpawnBuilding}
            onSpawnProp={handleSpawnProp}
            onUploadCustomProp={(f) => void handleUploadCustomProp(f)}
          />
          <InspectorPanel
            map={history.present}
            selection={selection}
            onCommitMap={history.commit}
            onClearSelection={() => setSelection(null)}
            onUploadBuildingTexture={(id, slot, f) =>
              void handleUploadBuildingTexture(id, slot, f)
            }
            onUploadPropTexture={(id, f) => void handleUploadPropTexture(id, f)}
          />
        </>
      )}

      {mode === 'explore' && showResidents && (
        <ResidentDirectory
          residents={residents}
          familiarity={familiarity}
          romance={romance}
          onClose={() => setShowResidents(false)}
          onLocate={(r) => {
            stageRef.current?.focusWorldPoint(r.x, r.y);
            showToast(`视角已定位至 ${r.nickname}（${r.floor}F · ${r.areaName}）`);
          }}
          onWalkTo={(r) => {
            stageRef.current?.walkToTarget(r.x, r.y, r.floor);
            showToast(`正自动寻路去找 ${r.nickname}`);
          }}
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

      {mode === 'explore' && account && (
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
          onCreateGroup={handleCreatePhoneGroup}
          onUpdateGroup={handleUpdatePhoneGroup}
          onDeleteGroup={handleDeletePhoneGroup}
          onLeaveGroup={handleLeavePhoneGroup}
          contacts={phoneContacts}
          onGoToLandmark={handleGoToLandmark}
          onLocateResident={(r) => {
            stageRef.current?.focusWorldPoint(r.x, r.y);
            showToast(`视角已定位至 ${r.nickname}（${r.floor}F · ${r.areaName}）`);
          }}
          onWalkToResident={(r) => {
            stageRef.current?.walkToTarget(r.x, r.y, r.floor);
            showToast(`正自动寻路去找 ${r.nickname}`);
          }}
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

      {mode === 'explore' && account && (
        <ChatPanel
          messages={messages}
          selfAccountId={account.id}
          nearbyTargets={nearbyTargets}
          selectedTarget={chatTarget}
          sending={sendingTalk}
          focusSignal={chatFocusSignal}
          onSelectTarget={handleSelectChatTarget}
          onSend={handleSendChat}
        />
      )}

      {mode === 'explore' && (
        <div className="absolute left-3 bottom-3 bg-slate-900/82 backdrop-blur-md border border-slate-700/80 rounded-xl px-3 py-1.5 text-[11px] text-slate-300 z-20">
          <span className="text-amber-300 font-semibold">WASD</span> 走动 ·{' '}
          <span className="text-sky-300 font-semibold">点地/空椅/街坊</span> 寻路搭话 ·{' '}
          <span className="text-emerald-300 font-semibold">左键拖屏</span> 平移 ·{' '}
          <span className="text-sky-300 font-semibold">Shift+左键</span> 360°旋转 ·{' '}
          <span className="text-amber-200 font-semibold">E</span> 互动/切楼层 ·{' '}
          <span className="text-emerald-200 font-semibold">P</span> 手机 ·{' '}
          <span className="text-sky-200 font-semibold">Enter</span> 聊天
        </div>
      )}

      {mode === 'explore' && nearAction && (
        <button
          type="button"
          onClick={() => stageRef.current?.triggerNearAction()}
          className={`absolute bottom-14 left-1/2 -translate-x-1/2 px-4 py-2 rounded-full border text-white text-xs font-semibold shadow-2xl z-30 transition ${
            nearAction.kind === 'stand'
              ? 'bg-amber-600/95 hover:bg-amber-500 border-amber-300'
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

      {history.present.meta.sceneMode === 'diorama' && mode === 'explore' && (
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
                if (stageRef.current instanceof BoutiqueDioramaStage) {
                  stageRef.current.setDioramaTime(id);
                }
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
          <span className="h-3 w-px bg-slate-700 mx-0.5" />
          {(
            [
              ['clear', '晴'],
              ['puddles', '雨后'],
              ['rain', '细雨'],
            ] as Array<[DioramaWeather, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setDioramaWeather(id);
                if (stageRef.current instanceof BoutiqueDioramaStage) {
                  stageRef.current.setDioramaWeather(id);
                }
              }}
              className={`px-2 py-0.5 rounded-full transition ${
                dioramaWeather === id
                  ? 'bg-emerald-400 text-slate-950 font-semibold'
                  : 'hover:bg-slate-800 text-slate-300'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      <Minimap
        map={history.present}
        avatar={avatar}
        onJump={(x, y, fl) => stageRef.current?.jumpTo(x, y, fl ?? 1)}
      />

      {showLlmSettings && (
        <LlmSettingsModal
          onClose={() => setShowLlmSettings(false)}
          onLlmSaved={(cfg) => {
            setLlmEnabled(cfg.enabled);
            showToast(
              cfg.enabled
                ? `已切换大模型为 ${cfg.model}（实时生效）`
                : '已保存配置（当前未完整配置，使用本地川渝兜底台词）',
            );
          }}
          onTtsSaved={(cfg) => {
            setTtsReady(cfg.ready);
            showToast(
              cfg.ready
                ? `四川话语音已启用（${cfg.model}）`
                : '四川话语音已关闭或未填写 Key（仅文字气泡）',
            );
          }}
        />
      )}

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

      {toast && (
        <div className="absolute top-16 left-1/2 -translate-x-1/2 px-4 py-1.5 rounded-full bg-slate-900/95 border border-sky-500/70 text-sky-100 text-xs shadow-2xl z-40 pointer-events-none">
          {toast}
        </div>
      )}
    </div>
  );
}
