import { useCallback, useEffect, useState } from 'react';
import { Activity, Brain, RefreshCw, X } from 'lucide-react';
import type { ResidentSnapshot } from '@aitown/shared';
import { fetchResidentDebug, type ResidentDebugDump } from '../api.js';

interface ResidentDebugDrawerProps {
  residents: ResidentSnapshot[];
  initialResidentId?: string | null;
  onClose: () => void;
}

/**
 * Developer-only read-only F9 inspector drawer backed by existing `GET /api/residents/:id/debug`.
 * Displays live perception frame, ActionRunner slot, cache hit rate, budget usage, and decision_logs.
 */
export function ResidentDebugDrawer({
  residents,
  initialResidentId,
  onClose,
}: ResidentDebugDrawerProps) {
  const [selectedId, setSelectedId] = useState<string>(
    () => initialResidentId ?? residents[0]?.residentId ?? 'res_aunt_zhang',
  );
  const [data, setData] = useState<ResidentDebugDump | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!selectedId) return;
    setLoading(true);
    setError(null);
    try {
      const dump = await fetchResidentDebug(selectedId);
      setData(dump);
    } catch (err) {
      setError(err instanceof Error ? err.message : '读取调试信息失败');
    } finally {
      setLoading(false);
    }
  }, [selectedId]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => {
      void load();
    }, 3000);
    return () => window.clearInterval(timer);
  }, [load]);

  const stats = data?.cacheStats;

  return (
    <div className="fixed top-14 right-3 bottom-3 w-[430px] max-w-[calc(100vw-24px)] z-50 bg-slate-950/95 backdrop-blur-md border border-slate-700/90 rounded-2xl shadow-2xl flex flex-col text-slate-100 text-[11px] overflow-hidden">
      <div className="px-3.5 py-2.5 border-b border-slate-800 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-bold text-xs text-sky-300">
          <Brain className="w-4 h-4" />
          <span>街坊思维透视（F9 只读）</span>
        </div>
        <div className="flex items-center gap-1.5">
          <select
            value={selectedId}
            onChange={(e) => setSelectedId(e.target.value)}
            className="bg-slate-900 border border-slate-700 rounded-lg px-2 py-1 text-[11px] text-slate-100 outline-none focus:border-sky-400"
          >
            {residents.map((r) => (
              <option key={r.residentId} value={r.residentId}>
                {r.nickname}（{r.areaName}）
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => void load()}
            className="p-1 rounded hover:bg-slate-800 text-slate-300"
            title="立即刷新"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-sky-300' : ''}`} />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-white"
            title="关闭 (F9)"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {error && (
          <div className="p-2.5 rounded-xl bg-rose-950/60 border border-rose-700/70 text-rose-200">
            {error}
          </div>
        )}

        {stats && (
          <div className="p-2.5 rounded-xl bg-slate-900/90 border border-slate-800 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-sky-300 flex items-center gap-1">
                <Activity className="w-3.5 h-3.5" />
                <span>全局 Prompt Cache 与双档统计</span>
              </span>
              <span className="font-mono text-emerald-300 font-bold">
                命中率 {stats.hitRate}% · 均耗时 {stats.avgLatencyMs}ms
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1.5 font-mono text-[10px] text-slate-300">
              <div className="px-2 py-1 rounded bg-slate-800/70">
                行为 flash：{stats.byTier.routine.calls}次 · 命中 {stats.byTier.routine.hitRate}%
              </div>
              <div className="px-2 py-1 rounded bg-slate-800/70">
                对话模型：{stats.byTier.chat.calls}次 · 命中 {stats.byTier.chat.hitRate}%
              </div>
              <div className="px-2 py-1 rounded bg-slate-800/70">
                总输入/命中：{stats.promptTokens}/{stats.cacheHitTokens}
              </div>
              <div className="px-2 py-1 rounded bg-slate-800/70">
                思考/输出：{stats.thinkingTokens}/{stats.completionTokens}
              </div>
            </div>
          </div>
        )}

        {data?.activeState && (
          <div className="p-2.5 rounded-xl bg-slate-900/90 border border-slate-800 space-y-1">
            <div className="font-semibold text-amber-300">
              实时状态 · {data.profile.nickname}（{data.profile.occupation}）
            </div>
            <div className="text-slate-300">
              位置：{data.activeState.areaName} ｜ 活动：{data.activeState.activityLabel} ｜ 动作槽：
              <span className="text-sky-300 font-mono">
                {data.activeState.actionSlot ?? (data.activeState.moving ? '移动中' : '空闲')}
              </span>
            </div>
            <div className="text-slate-400">
              姿态：{data.activeState.actionPose ?? 'normal'} ｜ 心情：{data.lifeState?.mood ?? 'calm'} ｜ 座位：
              {data.activeState.seatSlotId ?? '无'}
              {data.activeState.talkingWithName ? ` ｜ 正对话：${data.activeState.talkingWithName}` : ''}
              {data.activeState.followingPlayerName ? ` ｜ 正跟随：${data.activeState.followingPlayerName}` : ''}
            </div>
            {data.budget && (
              <div className="text-slate-400 font-mono text-[10px]">
                自主预算：本街坊 {data.budget.autonomousHourCalls}/{data.budget.autonomousHourLimit}/小时 ｜ 全镇{' '}
                {data.budget.globalAutonomousMinuteCalls}/{data.budget.globalAutonomousMinuteLimit}/分钟
              </div>
            )}
            {data.activeState.lastActions && data.activeState.lastActions.length > 0 && (
              <div className="text-slate-400 text-[10px] pt-0.5">
                最近动作回喂：{data.activeState.lastActions.join(' → ')}
              </div>
            )}
          </div>
        )}

        {data?.lifeSummary?.summary && (
          <div className="p-2.5 rounded-xl bg-slate-900/90 border border-slate-800 space-y-1">
            <div className="font-semibold text-emerald-300">生活主线快照（~200字）</div>
            <p className="text-slate-300 leading-relaxed whitespace-pre-wrap">{data.lifeSummary.summary}</p>
          </div>
        )}

        {data?.perceptionPreview && (
          <div className="p-2.5 rounded-xl bg-slate-900/90 border border-slate-800 space-y-1">
            <div className="font-semibold text-indigo-300">此刻感知帧</div>
            <pre className="text-[10px] text-slate-300 whitespace-pre-wrap font-mono leading-relaxed">
              {data.perceptionPreview}
            </pre>
          </div>
        )}

        <div className="space-y-1.5">
          <div className="font-semibold text-slate-200">
            最近思考回合日志（{data?.decisionLogs?.length ?? 0} 条）
          </div>
          {!data?.decisionLogs || data.decisionLogs.length === 0 ? (
            <div className="p-2.5 rounded-xl bg-slate-900/60 border border-slate-800 text-slate-500">
              暂无决策日志（和该街坊互动或等自主思考触发后显示）
            </div>
          ) : (
            data.decisionLogs.slice(0, 15).map((log) => (
              <div
                key={log.id}
                className="p-2 rounded-xl bg-slate-900/90 border border-slate-800 space-y-1"
              >
                <div className="flex items-center justify-between gap-1 font-mono text-[10px]">
                  <span
                    className={`px-1.5 py-0.5 rounded font-semibold ${
                      log.tier === 'chat'
                        ? 'bg-sky-500/20 text-sky-300'
                        : 'bg-amber-500/20 text-amber-300'
                    }`}
                  >
                    {log.triggerKind} · {log.model}
                  </span>
                  <span className="text-slate-400">
                    {log.latencyMs}ms · hit {log.cacheHitTokens}/{log.promptTokens}
                    {log.thinkingTokens > 0 ? ` · think ${log.thinkingTokens}` : ''}
                  </span>
                </div>
                {log.tools.length > 0 && (
                  <div className="font-mono text-[10px] text-emerald-300">
                    tools: {log.tools.join(', ')}
                  </div>
                )}
                {log.speech && <div className="text-slate-100">「{log.speech}」</div>}
                {log.error && <div className="text-rose-300 font-mono text-[10px]">err: {log.error}</div>}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
