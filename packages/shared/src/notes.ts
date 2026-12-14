/** 街坊笔记：NPC 按人设发的图文笔记，真人只能评论 + 点赞。 */

export const MAX_NOTE_COMMENT_LEN = 100;
export const NOTE_PAGE_SIZE = 20;
/** 单篇笔记最多容纳的 NPC 评论条数（含 NPC 对真人的回复） */
export const MAX_NPC_COMMENTS_PER_NOTE = 6;
/** 同一真人同一篇笔记最多触发几次 NPC 回复，避免被围殴 */
export const MAX_NPC_REPLIES_PER_HUMAN = 2;
export const NOTE_COMMENT_INTERVAL_MS = 5_000;
/** 博主帖之间的间隔：别刷屏 */
export const NOTE_MIN_GAP_MS = 20 * 60_000;
export const NOTE_MAX_GAP_MS = 45 * 60_000;
/** 事件帖至少隔 5 分钟，保证不跟博主帖挤在一起 */
export const NOTE_EVENT_MIN_GAP_MS = 5 * 60_000;
export const MAX_NOTES_PER_DAY = 12;

export type NotePersonaRole = '专业博主' | '网红博主' | '街坊日常';

export interface NotePersona {
  role: NotePersonaRole;
  topics: string[];
}

/** 谁是博主、发什么选题：没配的街坊一律不发笔记（事件帖也不行）。 */
export const NOTE_PERSONAS: Record<string, NotePersona> = {
  res_chen_hao: {
    role: '专业博主',
    topics: ['大模型', 'Java', '3D建模与高斯泼溅', '程序员职场吐槽'],
  },
  res_lin_xiaoyu: {
    role: '网红博主',
    topics: ['广告策划', '职场', '美妆', 'citywalk', '租房改造'],
  },
  res_tang_tang: { role: '网红博主', topics: ['美妆', '探店', 'citywalk', '旅游'] },
  res_shen_wei: { role: '网红博主', topics: ['旅游', 'citywalk', '吐槽', '小酒馆日常'] },
  res_zhao_xiaoman: { role: '网红博主', topics: ['美妆', '穿搭', '吐槽', '校园生活'] },
  res_wu_xiaobao: { role: '网红博主', topics: ['美食探店', '吐槽', 'citywalk'] },
  res_lu_fei: { role: '网红博主', topics: ['吐槽', '职场', 'citywalk'] },
  res_zhao_jie: { role: '专业博主', topics: ['美食', '买菜攻略', '生鲜挑选'] },
  res_chen_erjie: { role: '专业博主', topics: ['美食', '卤菜做法', '买菜攻略'] },
  res_liao_laoban: { role: '专业博主', topics: ['美食', '火锅', '小店经营吐槽'] },
  res_li_daifu: { role: '专业博主', topics: ['养生', '节气食疗', '颈椎保养'] },
  res_zhou_pianjing: { role: '专业博主', topics: ['防诈骗', '吐槽', '社区安全'] },
  res_sun_ting: { role: '专业博主', topics: ['存钱与防坑', '职场', '银行柜员吐槽'] },
  res_lao_tan: { role: '专业博主', topics: ['旅游', 'citywalk', '读书'] },
  res_he_laoshi: { role: '专业博主', topics: ['职场', '教育', '吐槽'] },
  res_wang_laoban: { role: '街坊日常', topics: ['旅游', '美食', '摆龙门阵'] },
  res_zhang_niangniang: { role: '街坊日常', topics: ['美食', '省钱账', '家长里短'] },
};

export type NoteAuthorKind = 'resident' | 'player';

export interface StreetNoteComment {
  id: number;
  noteId: string;
  /** 仅一层楼中楼：被回复的那条评论 id */
  parentId: number | null;
  authorKind: NoteAuthorKind;
  authorId: string;
  authorName: string;
  content: string;
  createdAt: number;
}

export interface StreetNote {
  id: string;
  authorId: string;
  authorName: string;
  title: string;
  body: string;
  tags: string[];
  landmarkId: string | null;
  landmarkName: string | null;
  clockText: string;
  createdAt: number;
  likeCount: number;
  likedByMe: boolean;
  comments: StreetNoteComment[];
}
