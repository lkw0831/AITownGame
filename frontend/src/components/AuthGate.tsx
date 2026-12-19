import { useEffect, useState, type FormEvent } from 'react';
import {
  GENDER_OPTIONS,
  OUTFIT_COLORS,
  type AccountProfile,
  type Gender,
  type OutfitColorId,
} from '@aitown/shared';
import { fetchAuthConfig, loginAccount, registerAccount } from '../api.js';

interface AuthGateProps {
  kickedReason: string | null;
  onAuthenticated: (token: string, account: AccountProfile) => void;
}

export function AuthGate({ kickedReason, onAuthenticated }: AuthGateProps) {
  const [tab, setTab] = useState<'login' | 'register'>('login');
  const [inviteRequired, setInviteRequired] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [gender, setGender] = useState<Gender | ''>('');
  const [outfitColor, setOutfitColor] = useState<OutfitColorId>('olive');
  const [inviteCode, setInviteCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    void fetchAuthConfig().then((cfg) => setInviteRequired(cfg.inviteRequired));
  }, []);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (tab === 'register') {
      const trimmedName = displayName.trim();
      if (trimmedName.length < 1 || trimmedName.length > 16) {
        setError('请填写街坊花名（1~16 个字符）');
        return;
      }
      if (!gender) {
        setError('请选择性别（男 / 女）');
        return;
      }
    }
    setSubmitting(true);
    try {
      const res =
        tab === 'login'
          ? await loginAccount({ username, password })
          : await registerAccount({
              username,
              password,
              displayName: displayName.trim(),
              gender: gender as Gender,
              outfitColor,
              inviteCode: inviteRequired ? inviteCode.trim() : undefined,
            });
      onAuthenticated(res.token, res.account);
    } catch (err) {
      setError(err instanceof Error ? err.message : '操作失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-md p-4">
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="w-full max-w-sm rounded-2xl bg-slate-900/95 border border-slate-700/80 shadow-2xl p-6 space-y-4 text-slate-100"
      >
        <div className="space-y-1 text-center">
          <h1 className="text-lg font-bold text-amber-200 tracking-wide">成都烟火社区</h1>
          <p className="text-xs text-slate-400">登录街坊账号，走进成都烟火微缩街区</p>
        </div>

        {kickedReason && (
          <div className="px-3 py-2 rounded-lg bg-amber-950/70 border border-amber-600/60 text-amber-200 text-xs">
            {kickedReason}，请重新登录
          </div>
        )}

        <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-800/90 text-xs">
          <button
            type="button"
            onClick={() => {
              setTab('login');
              setError(null);
            }}
            className={`py-1.5 rounded-lg font-medium transition ${
              tab === 'login' ? 'bg-amber-500 text-slate-950' : 'text-slate-300 hover:text-white'
            }`}
          >
            老街坊登录
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('register');
              setError(null);
            }}
            className={`py-1.5 rounded-lg font-medium transition ${
              tab === 'register' ? 'bg-amber-500 text-slate-950' : 'text-slate-300 hover:text-white'
            }`}
          >
            新住户登记
          </button>
        </div>

        <div className="space-y-3 text-xs">
          <label className="block space-y-1">
            <span className="text-slate-300">登录账号</span>
            <input
              required
              minLength={2}
              maxLength={24}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="如 wang_erwa"
              className="w-full px-3 py-2 rounded-lg bg-slate-800 border border-slate-700 focus:border-amber-400 outline-none"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-slate-300">密码</span>
            <input
              required
              type="password"
              minLength={4}
              maxLength={64}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="至少 4 位"
              className="w-full px-3 py-2 rounded-lg bg-slate-800 border border-slate-700 focus:border-amber-400 outline-none"
            />
          </label>

          {tab === 'register' && (
            <>
              <label className="block space-y-1">
                <span className="text-slate-300">街坊花名（必填，头顶显示）</span>
                <input
                  required
                  minLength={1}
                  maxLength={16}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="如：王二娃、茶馆常客（1~16 字）"
                  className="w-full px-3 py-2 rounded-lg bg-slate-800 border border-slate-700 focus:border-amber-400 outline-none"
                />
              </label>

              <div className="space-y-1.5">
                <span className="text-slate-300">性别（必填）</span>
                <div className="grid grid-cols-2 gap-2">
                  {GENDER_OPTIONS.map((g) => (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => setGender(g.id)}
                      className={`py-1.5 rounded-lg border text-xs font-medium transition ${
                        gender === g.id
                          ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                          : 'border-slate-700 bg-slate-800/60 text-slate-300 hover:bg-slate-800'
                      }`}
                    >
                      {g.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <span className="text-slate-300">选择外套色系</span>
                <div className="grid grid-cols-3 gap-1.5">
                  {OUTFIT_COLORS.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setOutfitColor(c.id)}
                      className={`flex items-center gap-1.5 px-2 py-1.5 rounded-lg border text-[11px] transition ${
                        outfitColor === c.id
                          ? 'border-amber-400 bg-slate-800 text-amber-200'
                          : 'border-slate-700 bg-slate-800/50 text-slate-300 hover:bg-slate-800'
                      }`}
                    >
                      <span
                        className="w-3 h-3 rounded-full shrink-0 border border-white/25"
                        style={{ backgroundColor: c.hex }}
                      />
                      <span className="truncate">{c.label.slice(0, 3)}</span>
                    </button>
                  ))}
                </div>
              </div>

              {inviteRequired && (
                <label className="block space-y-1">
                  <span className="text-slate-300">社区邀请码</span>
                  <input
                    required
                    value={inviteCode}
                    onChange={(e) => setInviteCode(e.target.value)}
                    placeholder="向房主获取邀请码"
                    className="w-full px-3 py-2 rounded-lg bg-slate-800 border border-slate-700 focus:border-amber-400 outline-none"
                  />
                </label>
              )}
            </>
          )}
        </div>

        {error && (
          <div className="px-3 py-2 rounded-lg bg-red-950/70 border border-red-700/70 text-red-200 text-xs">
            {error}
          </div>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-bold text-sm transition"
        >
          {submitting ? '正在进社区...' : tab === 'login' ? '走进成都烟火社区' : '登记并进社区'}
        </button>
      </form>
    </div>
  );
}
