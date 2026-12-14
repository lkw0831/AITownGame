import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Heart,
  MapPin,
  MessageCircle,
  RefreshCw,
  Send,
  Trash2,
  ExternalLink,
} from 'lucide-react';
import {
  MAX_NOTE_COMMENT_LEN,
  NOTE_PAGE_SIZE,
  type AccountProfile,
  type StreetNote,
  type StreetNoteComment,
} from '@aitown/shared';
import {
  AUTH_TOKEN_KEY,
  NOTES_LAST_READ_KEY,
  deleteNoteComment,
  fetchCurrentAccount,
  fetchStreetNotes,
  postNoteComment,
  toggleNoteLike,
} from '../api.js';
import { AuthGate } from '../components/AuthGate.js';
import { ensureNoteShots, readNoteShot } from './noteShots.js';

interface NoteFilter {
  authorId?: string;
  landmarkId?: string;
  tag?: string;
}

function NoteCard({
  note,
  selfAccountId,
  onLike,
  onComment,
  onDeleteComment,
}: {
  note: StreetNote;
  selfAccountId: string;
  onLike: (noteId: string) => void;
  onComment: (noteId: string, content: string, parentId: number | null) => Promise<void>;
  onDeleteComment: (noteId: string, commentId: number) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [draft, setDraft] = useState('');
  const [replyTo, setReplyTo] = useState<StreetNoteComment | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const shot = note.landmarkId ? readNoteShot(note.landmarkId) : null;
  const roots = note.comments.filter((c) => c.parentId === null);
  const visibleRoots = expanded ? roots : roots.slice(0, 2);

  const submit = async () => {
    if (!draft.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onComment(note.id, draft, replyTo?.id ?? null);
      setDraft('');
      setReplyTo(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : '评论失败');
    } finally {
      setBusy(false);
    }
  };

  const renderComment = (c: StreetNoteComment, isReply: boolean) => (
    <div key={c.id} className={`flex items-start gap-2 ${isReply ? 'ml-6 mt-1.5' : 'mt-2'}`}>
      <div className="flex-1 text-[13px] leading-relaxed text-slate-200">
        <span className={c.authorKind === 'player' ? 'font-semibold text-sky-300' : 'font-semibold text-amber-300'}>
          {c.authorName}
        </span>
        {isReply && c.parentId !== null && (
          <span className="text-slate-500">
            {' '}
            回复 {note.comments.find((p) => p.id === c.parentId)?.authorName ?? '街坊'}
          </span>
        )}
        <span className="text-slate-400">：</span>
        {c.content}
        <button
          type="button"
          onClick={() => setReplyTo(c)}
          className="ml-2 text-[11px] text-slate-500 hover:text-amber-300"
        >
          回复
        </button>
        {c.authorKind === 'player' && c.authorId === selfAccountId && (
          <button
            type="button"
            onClick={() => onDeleteComment(note.id, c.id)}
            className="ml-2 text-[11px] text-slate-500 hover:text-rose-400"
            title="删除我的评论"
          >
            <Trash2 className="inline h-3 w-3" />
          </button>
        )}
      </div>
    </div>
  );

  return (
    <article className="rounded-2xl border border-slate-800 bg-slate-900/80 p-4 shadow-lg">
      <div className="flex items-center justify-between gap-2">
        <div className="text-sm font-bold text-amber-200">{note.authorName}</div>
        <div className="text-[11px] text-slate-500">{note.clockText}</div>
      </div>

      <h2 className="mt-2 text-base font-bold text-slate-100">{note.title}</h2>
      {shot && (
        <img
          src={shot}
          alt={note.landmarkName ?? note.title}
          className="mt-2 w-full rounded-xl border border-slate-800 object-cover"
        />
      )}
      <p className="mt-2 text-sm leading-relaxed text-slate-200">{note.body}</p>

      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {note.tags.map((tag) => (
          <span key={tag} className="rounded-full bg-amber-500/10 px-2 py-0.5 text-[11px] text-amber-300">
            #{tag}
          </span>
        ))}
        {note.landmarkName && (
          <a
            href={`/?landmark=${encodeURIComponent(note.landmarkId ?? '')}`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 rounded-full bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300 hover:text-amber-300"
            title="去瞅瞅（新标签页打开游戏）"
          >
            <MapPin className="h-3 w-3" />
            {note.landmarkName}
            <ExternalLink className="h-2.5 w-2.5" />
          </a>
        )}
      </div>

      <div className="mt-3 flex items-center gap-4 border-t border-slate-800 pt-2.5">
        <button
          type="button"
          onClick={() => onLike(note.id)}
          className={`inline-flex items-center gap-1 text-xs transition ${
            note.likedByMe ? 'text-rose-400' : 'text-slate-400 hover:text-rose-300'
          }`}
        >
          <Heart className="h-4 w-4" fill={note.likedByMe ? 'currentColor' : 'none'} />
          {note.likeCount}
        </button>
        <span className="inline-flex items-center gap-1 text-xs text-slate-400">
          <MessageCircle className="h-4 w-4" />
          {note.comments.length}
        </span>
      </div>

      <div className="mt-1">
        {visibleRoots.map((c) => (
          <div key={c.id}>
            {renderComment(c, false)}
            {note.comments.filter((r) => r.parentId === c.id).map((r) => renderComment(r, true))}
          </div>
        ))}
        {roots.length > 2 && (
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="mt-2 text-[11px] text-slate-500 hover:text-amber-300"
          >
            {expanded ? '收起评论' : `查看全部 ${note.comments.length} 条评论`}
          </button>
        )}
      </div>

      <div className="mt-3 flex items-center gap-2">
        <input
          value={draft}
          maxLength={MAX_NOTE_COMMENT_LEN}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void submit();
          }}
          placeholder={replyTo ? `回复 ${replyTo.authorName}…` : '说点什么…'}
          className="flex-1 rounded-xl border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs text-slate-100 outline-none focus:border-amber-400"
        />
        {replyTo && (
          <button
            type="button"
            onClick={() => setReplyTo(null)}
            className="text-[11px] text-slate-500 hover:text-slate-300"
          >
            取消回复
          </button>
        )}
        <button
          type="button"
          onClick={() => void submit()}
          disabled={busy || !draft.trim()}
          className="rounded-xl bg-amber-500 px-2.5 py-1.5 text-slate-950 transition hover:bg-amber-400 disabled:opacity-40"
        >
          <Send className="h-3.5 w-3.5" />
        </button>
      </div>
      {error && <div className="mt-1 text-[11px] text-rose-400">{error}</div>}
    </article>
  );
}

export function StreetNotesPage() {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem(AUTH_TOKEN_KEY));
  const [account, setAccount] = useState<AccountProfile | null>(null);
  const [notes, setNotes] = useState<StreetNote[]>([]);
  const [filter, setFilter] = useState<NoteFilter>({});
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [, forceRender] = useState(0);
  const notesRef = useRef<StreetNote[]>([]);
  notesRef.current = notes;

  useEffect(() => {
    if (!token) return;
    void fetchCurrentAccount(token).then((acc) => {
      if (acc) setAccount(acc);
      else {
        localStorage.removeItem(AUTH_TOKEN_KEY);
        setToken(null);
      }
    });
  }, [token]);

  const load = useCallback(
    async (mode: 'reset' | 'more' | 'poll') => {
      if (!token) return;
      setLoading(mode !== 'poll');
      try {
        const before =
          mode === 'more' ? notesRef.current[notesRef.current.length - 1]?.createdAt : undefined;
        const batch = await fetchStreetNotes(token, { ...filter, limit: NOTE_PAGE_SIZE, before });
        if (mode === 'more') {
          setNotes((prev) => [...prev, ...batch]);
        } else {
          setNotes((prev) => {
            const byId = new Map(batch.map((n) => [n.id, n]));
            const fresh = batch.filter((n) => !prev.some((p) => p.id === n.id));
            return [...fresh, ...prev.map((n) => byId.get(n.id) ?? n)];
          });
        }
        if (mode !== 'more') setHasMore(batch.length === NOTE_PAGE_SIZE);
        if (mode === 'poll') localStorage.setItem(NOTES_LAST_READ_KEY, String(Date.now()));
        setError(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : '读取失败');
      } finally {
        setLoading(false);
      }
    },
    [token, filter],
  );

  useEffect(() => {
    void load('reset');
  }, [load]);

  // 每 30 秒静默刷新第一页，NPC 的新笔记和评论会自动冒出来
  useEffect(() => {
    if (!token) return;
    const timer = setInterval(() => void load('poll'), 30_000);
    return () => clearInterval(timer);
  }, [token, load]);

  useEffect(() => {
    // index.html 的 body 带着游戏用的 overflow-hidden select-none，笔记页要能滚动和选中文字
    document.body.classList.remove('overflow-hidden', 'select-none');
    localStorage.setItem(NOTES_LAST_READ_KEY, String(Date.now()));
    return () => {
      document.body.classList.add('overflow-hidden', 'select-none');
    };
  }, []);

  useEffect(() => {
    const ids = notes.map((n) => n.landmarkId).filter((v): v is string => Boolean(v));
    if (ids.length === 0) return;
    void ensureNoteShots(ids).then(() => forceRender((v) => v + 1));
  }, [notes]);

  if (!token || !account) {
    return (
      <AuthGate
        kickedReason={null}
        onAuthenticated={(newToken, acc) => {
          localStorage.setItem(AUTH_TOKEN_KEY, newToken);
          setToken(newToken);
          setAccount(acc);
        }}
      />
    );
  }

  const authors = Array.from(new Map(notes.map((n) => [n.authorId, n.authorName])).entries());
  const landmarks = Array.from(
    new Map(notes.filter((n) => n.landmarkId).map((n) => [n.landmarkId!, n.landmarkName!])),
  );
  const tags = Array.from(new Set(notes.flatMap((n) => n.tags)));

  const handleLike = async (noteId: string) => {
    const res = await toggleNoteLike(token, noteId);
    setNotes((prev) =>
      prev.map((n) => (n.id === noteId ? { ...n, likedByMe: res.liked, likeCount: res.likeCount } : n)),
    );
  };

  const handleComment = async (noteId: string, content: string, parentId: number | null) => {
    const comment = await postNoteComment(token, noteId, content, parentId);
    setNotes((prev) =>
      prev.map((n) => (n.id === noteId ? { ...n, comments: [...n.comments, comment] } : n)),
    );
  };

  const handleDeleteComment = async (noteId: string, commentId: number) => {
    await deleteNoteComment(token, noteId, commentId);
    setNotes((prev) =>
      prev.map((n) =>
        n.id === noteId ? { ...n, comments: n.comments.filter((c) => c.id !== commentId) } : n,
      ),
    );
  };

  return (
    <div className="min-h-screen bg-slate-950 px-4 py-6 text-slate-100">
      <div className="mx-auto max-w-2xl space-y-4">
        <header className="flex items-center justify-between">
          <div>
            <h1 className="text-lg font-bold text-amber-200">街坊笔记</h1>
            <p className="text-xs text-slate-400">玉林街坊的图文日常 · 你可以评论和点赞</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void load('reset')}
              className="rounded-xl border border-slate-700 p-2 text-slate-300 hover:text-amber-300"
              title="刷新"
            >
              <RefreshCw className="h-4 w-4" />
            </button>
            <a
              href="/"
              className="rounded-xl border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:text-amber-300"
            >
              回游戏
            </a>
          </div>
        </header>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            onClick={() => setFilter({})}
            className={`rounded-full px-3 py-1 ${
              !filter.authorId && !filter.landmarkId && !filter.tag
                ? 'bg-amber-500 text-slate-950'
                : 'bg-slate-800 text-slate-300'
            }`}
          >
            全部
          </button>
          <select
            value={filter.authorId ?? ''}
            onChange={(e) => setFilter((f) => ({ ...f, authorId: e.target.value || undefined }))}
            className="rounded-full bg-slate-800 px-3 py-1 text-slate-200 outline-none"
          >
            <option value="">按街坊</option>
            {authors.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
          <select
            value={filter.landmarkId ?? ''}
            onChange={(e) => setFilter((f) => ({ ...f, landmarkId: e.target.value || undefined }))}
            className="rounded-full bg-slate-800 px-3 py-1 text-slate-200 outline-none"
          >
            <option value="">按地标</option>
            {landmarks.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
          {tags.map((tag) => (
            <button
              key={tag}
              type="button"
              onClick={() => setFilter((f) => ({ ...f, tag: f.tag === tag ? undefined : tag }))}
              className={`rounded-full px-2.5 py-1 ${
                filter.tag === tag ? 'bg-amber-500 text-slate-950' : 'bg-slate-800 text-amber-300'
              }`}
            >
              #{tag}
            </button>
          ))}
        </div>

        {error && (
          <div className="rounded-xl border border-rose-800 bg-rose-950/60 px-3 py-2 text-xs text-rose-200">
            {error}
          </div>
        )}

        {notes.length === 0 && !loading && (
          <div className="rounded-2xl border border-slate-800 p-8 text-center text-sm text-slate-500">
            街坊们还没发笔记，等他们遇到新鲜事就来了
          </div>
        )}

        {notes.map((note) => (
          <NoteCard
            key={note.id}
            note={note}
            selfAccountId={account.id}
            onLike={(id) => void handleLike(id)}
            onComment={handleComment}
            onDeleteComment={(noteId, commentId) => void handleDeleteComment(noteId, commentId)}
          />
        ))}

        {hasMore && (
          <button
            type="button"
            onClick={() => void load('more')}
            disabled={loading}
            className="w-full rounded-xl border border-slate-800 py-2 text-xs text-slate-400 hover:text-amber-300 disabled:opacity-50"
          >
            {loading ? '加载中…' : '加载更多'}
          </button>
        )}
      </div>
    </div>
  );
}
