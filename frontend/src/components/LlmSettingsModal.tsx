import { useEffect, useState, type FormEvent } from 'react';
import { CheckCircle2, Eye, EyeOff, Loader2, PlugZap, Save, Sparkles, X, XCircle } from 'lucide-react';
import {
  fetchLlmConfig,
  saveLlmConfig,
  testLlmConfig,
  type LlmConfigView,
} from '../api.js';

interface LlmSettingsModalProps {
  onClose: () => void;
  onSaved: (cfg: LlmConfigView) => void;
}

/**
 * Runtime OpenAI-compatible LLM configuration modal (hot-reloaded & persisted in SQLite).
 */
export function LlmSettingsModal({ onClose, onSaved }: LlmSettingsModalProps) {
  const [loading, setLoading] = useState(true);
  const [baseUrl, setBaseUrl] = useState('');
  const [model, setModel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [hasApiKey, setHasApiKey] = useState(false);
  const [apiKeyMasked, setApiKeyMasked] = useState('');

  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    latencyMs: number;
    preview?: string;
    error?: string;
  } | null>(null);

  useEffect(() => {
    let active = true;
    fetchLlmConfig()
      .then((cfg) => {
        if (!active) return;
        setBaseUrl(cfg.baseUrl);
        setModel(cfg.model);
        setHasApiKey(cfg.hasApiKey);
        setApiKeyMasked(cfg.apiKeyMasked);
        setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : '读取配置失败（仅限本机或授权编辑者访问）');
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    setError(null);
    try {
      const res = await testLlmConfig({
        baseUrl: baseUrl.trim(),
        model: model.trim(),
        apiKey: apiKey.trim() || undefined,
      });
      setTestResult(res);
    } catch (err) {
      setTestResult({
        ok: false,
        latencyMs: 0,
        error: err instanceof Error ? err.message : '测试请求失败',
      });
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const saved = await saveLlmConfig({
        baseUrl: baseUrl.trim(),
        model: model.trim(),
        apiKey: apiKey.trim() || undefined,
      });
      setHasApiKey(saved.hasApiKey);
      setApiKeyMasked(saved.apiKeyMasked);
      setApiKey('');
      onSaved(saved);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const handleClearKey = async () => {
    setSaving(true);
    setError(null);
    try {
      const saved = await saveLlmConfig({
        baseUrl: baseUrl.trim(),
        model: model.trim(),
        clearApiKey: true,
      });
      setHasApiKey(false);
      setApiKeyMasked('');
      setApiKey('');
      onSaved(saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : '清空失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
      <form
        onSubmit={(e) => void handleSave(e)}
        className="w-full max-w-md bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl p-5 space-y-4 text-xs"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-amber-300" />
            <h2 className="text-sm font-bold text-amber-100">AI 街坊大模型配置</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-[11px] text-slate-400 leading-relaxed">
          兼容所有 OpenAI 接口格式（DeepSeek / Gemini 中转 / OpenAI / 本地 Ollama 等）。保存后直接写入本地数据库并即时热生效，无需重启服务。
        </p>

        {loading ? (
          <div className="py-8 flex items-center justify-center gap-2 text-slate-400">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>正在读取当前配置…</span>
          </div>
        ) : (
          <div className="space-y-3">
            <label className="block space-y-1">
              <span className="text-slate-300 font-medium">Base URL</span>
              <input
                type="url"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder="例如：https://api.openai.com/v1"
                className="w-full px-3 py-2 rounded-lg bg-slate-800 border border-slate-700 text-slate-100 placeholder:text-slate-500 focus:border-amber-400 outline-none font-mono text-[11px]"
              />
            </label>

            <label className="block space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-slate-300 font-medium">API Key</span>
                {hasApiKey && (
                  <span className="text-[10px] text-emerald-400 flex items-center gap-2">
                    <span>已保存：{apiKeyMasked}</span>
                    <button
                      type="button"
                      onClick={() => void handleClearKey()}
                      className="text-rose-400 hover:underline"
                    >
                      清空
                    </button>
                  </span>
                )}
              </div>
              <div className="relative">
                <input
                  type={showKey ? 'text' : 'password'}
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder={hasApiKey ? '留空则继续使用已保存的 Key' : '请输入 sk-...'}
                  className="w-full pl-3 pr-9 py-2 rounded-lg bg-slate-800 border border-slate-700 text-slate-100 placeholder:text-slate-500 focus:border-amber-400 outline-none font-mono text-[11px]"
                />
                <button
                  type="button"
                  onClick={() => setShowKey((v) => !v)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-200"
                  title={showKey ? '隐藏 Key' : '显示 Key'}
                >
                  {showKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
            </label>

            <label className="block space-y-1">
              <span className="text-slate-300 font-medium">Model ID</span>
              <input
                type="text"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                placeholder="例如：hy4flash-free / deepseek-chat / gpt-4o-mini"
                className="w-full px-3 py-2 rounded-lg bg-slate-800 border border-slate-700 text-slate-100 placeholder:text-slate-500 focus:border-amber-400 outline-none font-mono text-[11px]"
              />
            </label>
          </div>
        )}

        {error && (
          <div className="px-3 py-2 rounded-lg bg-rose-950/60 border border-rose-700/70 text-rose-200 text-[11px]">
            {error}
          </div>
        )}

        {testResult && (
          <div
            className={`px-3 py-2 rounded-lg border text-[11px] flex items-start gap-2 ${
              testResult.ok
                ? 'bg-emerald-950/50 border-emerald-700/70 text-emerald-200'
                : 'bg-rose-950/60 border-rose-700/70 text-rose-200'
            }`}
          >
            {testResult.ok ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
            ) : (
              <XCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
            )}
            <div className="space-y-0.5 min-w-0">
              <div className="font-semibold">
                {testResult.ok
                  ? `连通成功（${testResult.latencyMs}ms）`
                  : `连通失败（${testResult.latencyMs}ms）`}
              </div>
              <div className="text-[11px] opacity-90 break-all">
                {testResult.ok ? `模型回复：“${testResult.preview}”` : testResult.error}
              </div>
            </div>
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            disabled={loading || testing}
            onClick={() => void handleTest()}
            className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-medium flex items-center gap-1.5 disabled:opacity-50"
          >
            {testing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <PlugZap className="w-3.5 h-3.5 text-sky-300" />}
            <span>测试连通性</span>
          </button>
          <button
            type="submit"
            disabled={loading || saving}
            className="px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold flex items-center gap-1.5 disabled:opacity-50"
          >
            {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
            <span>保存并热生效</span>
          </button>
        </div>
      </form>
    </div>
  );
}
