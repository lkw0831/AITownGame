import crypto from 'node:crypto';
import {
  DEFAULT_RESIDENTS,
  MAX_NOTE_COMMENT_LEN,
  MAX_NOTES_PER_DAY,
  MAX_NPC_COMMENTS_PER_NOTE,
  MAX_NPC_REPLIES_PER_HUMAN,
  NOTE_COMMENT_INTERVAL_MS,
  NOTE_EVENT_MIN_GAP_MS,
  NOTE_MAX_GAP_MS,
  NOTE_MIN_GAP_MS,
  NOTE_PERSONAS,
  PUBLIC_GROUP_ID,
  formatTownClock,
  hasResidentPhone,
  type Landmark,
  type PhoneMessage,
  type PhoneThread,
  type ResidentProfile,
  type StreetFeedItem,
  type StreetNote,
  type StreetNoteComment,
  type TownMap,
} from '@aitown/shared';
import type { TownDatabase } from './db.js';
import type { ResidentEngine } from './residentEngine.js';

const NPC_COMMENT_MIN_DELAY_MS = 2 * 60_000;
const NPC_COMMENT_MAX_DELAY_MS = 15 * 60_000;
const NPC_REPLY_MIN_DELAY_MS = 30_000;
const NPC_REPLY_MAX_DELAY_MS = 90_000;
const FILLER_CHECK_INTERVAL_MS = 60_000;
/** 每次补位检查只发一篇，且不是每次都发，免得开局十分钟全员刷屏 */
const FILLER_POST_CHANCE = 0.35;

interface NoteDraft {
  title: string;
  body: string;
  tags: string[];
}

const FILLER_NOTES: NoteDraft[] = [
  {
    title: '{place}这边今天人还不少',
    body: '下午路过{place}，人比平时多不少，吵是吵了点但挺有烟火气的。站边上看了会儿才走。',
    tags: ['街坊日常', '街拍'],
  },
  {
    title: '在{place}歇脚发了会儿呆',
    body: '走累了在{place}边上找了个地方坐下，看街上来来往往的人，啥也没干就觉得挺放松。',
    tags: ['摸鱼', '街坊日常'],
  },
  {
    title: '{place}今天这个光线可以哦',
    body: '傍晚的{place}光打在墙上还挺好看的，随手拍了一张存手机里，改天洗出来贴墙上。',
    tags: ['街拍', '随手拍'],
  },
  {
    title: '又是被{place}治愈的一天',
    body: '本来心里有点烦，绕到{place}转了一圈，闻到熟悉的味道就好多了，日子还是得过嘛。',
    tags: ['街坊日常', '心情'],
  },
  {
    title: '{place}的熟面孔还是那几个',
    body: '在{place}又碰到老熟人，大家还是老样子打个招呼摆两句龙门阵，这种感觉挺踏实的。',
    tags: ['街坊', '街坊日常'],
  },
  {
    title: '给你们看下{place}现在啥样',
    body: '刚在{place}拍了张照，今天收拾得还挺干净，比我上回来的时候齐整多了。',
    tags: ['街拍', '街坊日常'],
  },
];

const FALLBACK_COMMENTS = [
  '写得可以哦！',
  '真的假的？我咋没听说',
  '哈哈哈这也太真实了',
  '下次带我一起嘛',
  '注意身体哦，别太拼了',
  '咱们社区这边就是这样，习惯了就好',
  '看到一半我笑了',
  '同款遭遇，太懂了',
];

function pick<T>(list: T[]): T {
  return list[Math.floor(Math.random() * list.length)];
}

function randomBetween(min: number, max: number): number {
  return min + Math.round(Math.random() * (max - min));
}

export class StreetNotesService {
  private timers = new Set<ReturnType<typeof setTimeout>>();
  private fillerTimer: ReturnType<typeof setInterval> | null = null;
  private humanReplyCounts = new Map<string, number>();
  private lastHumanCommentAt = new Map<string, number>();
  /** 全局限速：下一条笔记最早什么时候能发 */
  private nextNoteAt = 0;

  constructor(
    private db: TownDatabase,
    private engine: ResidentEngine,
    private getMap: () => TownMap,
    private broadcastPhoneMessage: (msg: PhoneMessage, targetAccountIds: string[] | null) => void,
    options?: { disableTimers?: boolean },
  ) {
    if (!options?.disableTimers) {
      this.fillerTimer = setInterval(() => this.maybePostFiller(), FILLER_CHECK_INTERVAL_MS);
    }
  }

  /** 生活导演事件 → 一篇笔记，并往官方大群同步一条带链接的消息。 */
  publishEventNote(item: StreetFeedItem): void {
    this.enqueueNote(() => this.postEventNote(item), NOTE_EVENT_MIN_GAP_MS);
  }

  private async postEventNote(item: StreetFeedItem): Promise<void> {
    const resident = DEFAULT_RESIDENTS.find((r) => r.id === item.authorId);
    if (!resident || !NOTE_PERSONAS[resident.id]) return;
    const generated = await this.engine.getLlmClient().generateStreetNote({
      resident,
      eventSummary: item.content,
      landmarkName: item.landmarkName,
      clockText: item.clockText,
    });
    const draft = generated ?? {
      title: item.content.slice(0, 16),
      body: item.content,
      tags: ['街坊日常'],
    };
    const note = this.saveNote(resident, draft, item.landmarkId, item.landmarkName, item.clockText);
    if (!note) return;

    const msg = this.db.savePhoneMessage({
      threadId: PUBLIC_GROUP_ID,
      senderKind: 'resident',
      senderId: resident.id,
      senderName: resident.nickname,
      content: `我刚发了篇街坊笔记「${note.title}」，快来瞅瞅：/notes#${note.id}`,
      landmarkId: note.landmarkId,
    });
    this.broadcastPhoneMessage(msg, null);
    this.scheduleNpcComments(note);
  }

  addHumanComment(params: {
    noteId: string;
    accountId: string;
    displayName: string;
    content: string;
    parentId: number | null;
  }): { ok: boolean; error?: string; comment?: StreetNoteComment } {
    const trimmed = params.content.trim().slice(0, MAX_NOTE_COMMENT_LEN);
    if (!trimmed) return { ok: false, error: '说点什么再发吧' };
    const now = Date.now();
    if (now - (this.lastHumanCommentAt.get(params.accountId) ?? 0) < NOTE_COMMENT_INTERVAL_MS) {
      return { ok: false, error: '发得太快咯，歇口气再发' };
    }
    const note = this.db.getStreetNote(params.noteId, params.accountId);
    if (!note) return { ok: false, error: '笔记不存在' };
    let parentId: number | null = null;
    if (params.parentId !== null) {
      const parent = note.comments.find((c) => c.id === params.parentId);
      if (!parent) return { ok: false, error: '要回复的评论不见了' };
      parentId = parent.id;
    }

    this.lastHumanCommentAt.set(params.accountId, now);
    this.engine.markHumanActivity();
    const comment = this.db.addStreetNoteComment({
      noteId: note.id,
      parentId,
      authorKind: 'player',
      authorId: params.accountId,
      authorName: params.displayName,
      content: trimmed,
    });
    this.scheduleHumanReply(note, comment);
    return { ok: true, comment };
  }

  dispose(): void {
    if (this.fillerTimer) clearInterval(this.fillerTimer);
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
  }

  private saveNote(
    resident: ResidentProfile,
    draft: NoteDraft,
    landmarkId: string | null,
    landmarkName: string | null,
    clockText: string,
  ): StreetNote | null {
    const now = Date.now();
    const clock = this.engine.getClockState(now);
    if (this.db.countStreetNotesOnDay(clock.day) >= MAX_NOTES_PER_DAY) return null;
    const id = `note_${crypto.randomBytes(6).toString('hex')}`;
    this.db.insertStreetNote({
      id,
      authorId: resident.id,
      authorName: resident.nickname,
      title: draft.title,
      body: draft.body,
      tags: draft.tags,
      landmarkId,
      landmarkName,
      clockText: clockText || formatTownClock(clock),
      townDay: clock.day,
      createdAt: now,
    });
    return this.db.getStreetNote(id, '');
  }

  /** 发帖后挑 0~3 个街坊，隔几分钟各来评一条（复用微聊那套挑人逻辑）。 */
  private scheduleNpcComments(note: StreetNote): void {
    const pseudoThread: PhoneThread = {
      id: '',
      kind: 'public_group',
      title: '',
      ownerAccountId: null,
      memberIds: DEFAULT_RESIDENTS.filter(
        (r) => hasResidentPhone(r) && r.id !== note.authorId,
      ).map((r) => r.id),
      playerMemberIds: [],
      createdAt: 0,
      updatedAt: 0,
    };
    const { responderIds } = this.engine.selectPhoneResponders(
      pseudoThread,
      `${note.title} ${note.body}`,
      [],
    );
    responderIds
      .filter((id) => id !== note.authorId)
      .slice(0, 3)
      .forEach((id, idx) => {
        this.later(randomBetween(NPC_COMMENT_MIN_DELAY_MS, NPC_COMMENT_MAX_DELAY_MS) + idx * 90_000, () => {
          void this.runNpcComment(note.id, id, null, null);
        });
      });
  }

  private scheduleHumanReply(note: StreetNote, comment: StreetNoteComment): void {
    const key = `${note.id}:${comment.authorId}`;
    const used = this.humanReplyCounts.get(key) ?? 0;
    if (used >= MAX_NPC_REPLIES_PER_HUMAN) return;
    const parent = comment.parentId
      ? note.comments.find((c) => c.id === comment.parentId)
      : undefined;
    const responderId = parent?.authorKind === 'resident' ? parent.authorId : note.authorId;
    this.humanReplyCounts.set(key, used + 1);
    this.later(randomBetween(NPC_REPLY_MIN_DELAY_MS, NPC_REPLY_MAX_DELAY_MS), () => {
      void this.runNpcComment(
        note.id,
        responderId,
        { authorName: comment.authorName, content: comment.content },
        comment.id,
      );
    });
  }

  private async runNpcComment(
    noteId: string,
    residentId: string,
    replyTo: { authorName: string; content: string } | null,
    parentId: number | null,
  ): Promise<void> {
    if (this.engine.isDormant()) return;
    const note = this.db.getStreetNote(noteId, '');
    const resident = DEFAULT_RESIDENTS.find((r) => r.id === residentId);
    if (!note || !resident || !hasResidentPhone(resident)) return;
    if (this.db.countStreetNoteComments(noteId, 'resident') >= MAX_NPC_COMMENTS_PER_NOTE) return;

    const generated = await this.engine.getLlmClient().generateStreetNoteComment({
      resident,
      noteAuthorName: note.authorName,
      noteTitle: note.title,
      noteBody: note.body,
      replyTo,
      clockText: formatTownClock(this.engine.getClockState()),
    });
    this.db.addStreetNoteComment({
      noteId,
      parentId,
      authorKind: 'resident',
      authorId: resident.id,
      authorName: resident.nickname,
      content: (generated ?? pick(FALLBACK_COMMENTS)).slice(0, MAX_NOTE_COMMENT_LEN),
    });
  }

  /** 博主帖：每个街坊每天最多一篇，按人设挑选题让 LLM 写干货，不同步大群。 */
  private maybePostFiller(): void {
    if (this.engine.isDormant() || Math.random() > FILLER_POST_CHANCE) return;
    const clock = this.engine.getClockState();
    const candidates = DEFAULT_RESIDENTS.filter(
      (r) =>
        hasResidentPhone(r) &&
        NOTE_PERSONAS[r.id] &&
        this.db.countStreetNotesByAuthorOnDay(r.id, clock.day) === 0,
    );
    if (candidates.length === 0) return;
    const resident = pick(candidates);
    const persona = NOTE_PERSONAS[resident.id];
    const topic = pick(persona.topics);
    const snap = this.engine.getSnapshots().find((s) => s.residentId === resident.id);
    const landmark = this.nearestLandmark(snap?.x, snap?.y, snap?.floor);
    this.enqueueNote(
      () => this.postTopicNote(resident, persona.role, topic, landmark),
      randomBetween(NOTE_MIN_GAP_MS, NOTE_MAX_GAP_MS),
    );
  }

  private async postTopicNote(
    resident: ResidentProfile,
    role: string,
    topic: string,
    landmark: Landmark | null,
  ): Promise<void> {
    if (this.engine.isDormant()) return;
    const clockText = formatTownClock(this.engine.getClockState());
    const generated = await this.engine.getLlmClient().generateStreetNote({
      resident,
      clockText,
      landmarkName: landmark?.name ?? null,
      persona: { role, topic },
    });
    const place = landmark?.name ?? '社区';
    const tpl = pick(FILLER_NOTES);
    const draft = generated ?? {
      title: tpl.title.replaceAll('{place}', place),
      body: tpl.body.replaceAll('{place}', place),
      tags: [topic],
    };
    const note = this.saveNote(resident, draft, landmark?.id ?? null, landmark?.name ?? null, clockText);
    if (note) this.scheduleNpcComments(note);
  }

  /** 全局限速：两条笔记之间至少隔 gapMs；排太久（超过 30 分钟）的直接放弃，不憋大招。 */
  private enqueueNote(post: () => Promise<void>, gapMs: number): void {
    const now = Date.now();
    const wait = this.nextNoteAt - now;
    if (wait > 30 * 60_000) return;
    const fireAt = Math.max(now, this.nextNoteAt);
    this.nextNoteAt = fireAt + gapMs;
    if (fireAt === now) void post();
    else this.later(fireAt - now, () => void post());
  }

  private nearestLandmark(x?: number, y?: number, floor?: number): Landmark | null {
    if (x === undefined || y === undefined) return null;
    let best: Landmark | null = null;
    let bestDist = Infinity;
    for (const lm of this.getMap().landmarks) {
      if (floor !== undefined && lm.floor !== floor) continue;
      const d = Math.hypot(lm.x - x, lm.y - y);
      if (d < bestDist) {
        best = lm;
        bestDist = d;
      }
    }
    return best;
  }

  private later(delayMs: number, fn: () => void): void {
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      fn();
    }, delayMs);
    this.timers.add(timer);
  }
}
