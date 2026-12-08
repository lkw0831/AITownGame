import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  PlugZap,
  Save,
  Sparkles,
  Volume2,
  X,
  XCircle,
} from 'lucide-react';
import {
  fetchLlmConfig,
  fetchTtsConfig,
  getEditorToken,
  previewTtsAudio,
  saveLlmConfig,
  saveTtsConfig,
  setEditorToken,
  testLlmConfig,
  type LlmConfigView,
  type TtsConfigView,
} from '../api.js';

interface LlmSettingsModalProps {
  onClose: () => void;
  onLlmSaved: (cfg: LlmConfigView) => void;
  onTtsSaved: (cfg: TtsConfigView) => void;
}

type SettingsTab = 'llm' | 'tts';

/**
 * Runtime AI Model (LLM) & Sichuan Dialect Voice (TTS) configuration modal.
 * Persisted in SQLite `town_meta` and hot-reloaded without restarting the server.
 */
export function LlmSettingsModal({ onClose, onLlmSaved, onTtsSaved }: LlmSettingsModalProps) {
  const [tab, setTab] = useState<SettingsTab>('llm');

  const isRemoteHost =
    typeof window !== 'undefined' &&
    window.location.hostname !== 'localhost' &&
    window.location.hostname !== '127.0.0.1';
  const [adminToken, setAdminToken] = useState(() => getEditorToken());
  const [showAdminToken, setShowAdminToken] = useState(false);

  // --- LLM tab state ---
  const [llmLoading, setLlmLoading] = useState(true);
  const [baseUrl, setBaseUrl] = useState('');
  const [model, setModel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [hasApiKey, setHasApiKey] = useState(false);
  const [apiKeyMasked, setApiKeyMasked] = useState('');
  const [llmSaving, setLlmSaving] = useState(false);
  const [llmTesting, setLlmTesting] = useState(false);
  const [llmError, setLlmError] = useState<string | null>(null);
  const [llmTestResult, setLlmTestResult] = useState<{
    ok: boolean;
    latencyMs?: number;
    preview?: string;
    error?: string;
  } | null>(null);

  // --- TTS tab state ---
  const [ttsLoading, setTtsLoading] = useState(true);
  const [ttsEnabled, setTtsEnabled] = useState(true);
  const [ttsBaseUrl, setTtsBaseUrl] = useState('https://api.siliconflow.cn/v1');
  const [ttsModel, setTtsModel] = useState('FunAudioLLM/CosyVoice2-0.5B');
  const [ttsDialectPrompt, setTtsDialectPrompt] = useState('用四川话说这句话<|endofprompt|>');
  const [ttsDefaultVoice, setTtsDefaultVoice] = useState('');
  const [ttsApiKey, setTtsApiKey] = useState('');
  const [showTtsKey, setShowTtsKey] = useState(false);
  const [ttsHasKey, setTtsHasKey] = useState(false);
  const [ttsKeyMasked, setTtsKeyMasked] = useState('');
  const [ttsSampleText, setTtsSampleText] = useState('今天的鸡蛋，相因得很哦，来买撒！');
  const [ttsSaving, setTtsSaving] = useState(false);
  const [ttsTesting, setTtsTesting] = useState(false);
  const [ttsError, setTtsError] = useState<string | null>(null);
  const [ttsOkHint, setTtsOkHint] = useState<string | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);

  const loadConfigs = useCallback(() => {
    setLlmLoading(true);
    setTtsLoading(true);
    setLlmError(null);
    setTtsError(null);

    fetchLlmConfig()
      .then((cfg) => {
        setBaseUrl(cfg.baseUrl);
        setModel(cfg.model);
        setHasApiKey(cfg.hasApiKey);
        setApiKeyMasked(cfg.apiKeyMasked);
        setLlmLoading(false);
      })
      .catch((err) => {
        setLlmError(err instanceof Error ? err.message : '读取配置失败（请先填写管理员口令）');
        setLlmLoading(false);
      });

    fetchTtsConfig()
      .then((cfg) => {
        setTtsEnabled(cfg.enabled || !cfg.hasApiKey);
        setTtsBaseUrl(cfg.baseUrl || 'https://api.siliconflow.cn/v1');
        setTtsModel(cfg.model || 'FunAudioLLM/CosyVoice2-0.5B');
        setTtsDialectPrompt(cfg.dialectPrompt);
        setTtsDefaultVoice(cfg.defaultVoice);
        setTtsHasKey(cfg.hasApiKey);
        setTtsKeyMasked(cfg.apiKeyMasked);
        setTtsLoading(false);
      })
      .catch((err) => {
        setTtsError(err instanceof Error ? err.message : '读取语音配置失败（请先填写管理员口令）');
        setTtsLoading(false);
      });
  }, []);

  useEffect(() => {
    loadConfigs();
    return () => {
      previewAudioRef.current?.pause();
    };
  }, [loadConfigs]);

  const handleAdminTokenChange = (next: string) => {
    setAdminToken(next);
    setEditorToken(next);
  };

  const handleTestLlm = async () => {
    setLlmTesting(true);
    setLlmTestResult(null);
    setLlmError(null);
    try {
      const res = await testLlmConfig({
        baseUrl: baseUrl.trim(),
        model: model.trim(),
        apiKey: apiKey.trim() || undefined,
      });
      setLlmTestResult(res);
    } catch (err) {
      setLlmTestResult({
        ok: false,
        latencyMs: 0,
        error: err instanceof Error ? err.message : '测试请求失败',
      });
    } finally {
      setLlmTesting(false);
    }
  };

  const handleSaveLlm = async (e: FormEvent) => {
    e.preventDefault();
    setLlmSaving(true);
    setLlmError(null);
    try {
      const saved = await saveLlmConfig({
        baseUrl: baseUrl.trim(),
        model: model.trim(),
        apiKey: apiKey.trim() || undefined,
      });
      setHasApiKey(saved.hasApiKey);
      setApiKeyMasked(saved.apiKeyMasked);
      setApiKey('');
      onLlmSaved(saved);
      onClose();
    } catch (err) {
      setLlmError(err instanceof Error ? err.message : '保存失败');
    } finally {
      setLlmSaving(false);
    }
  };

  const handleClearLlmKey = async () => {
    setLlmSaving(true);
    setLlmError(null);
    try {
      const saved = await saveLlmConfig({
        baseUrl: baseUrl.trim(),
        model: model.trim(),
        clearApiKey: true,
      });
      setHasApiKey(false);
      setApiKeyMasked('');
      setApiKey('');
      onLlmSaved(saved);
    } catch (err) {
      setLlmError(err instanceof Error ? err.message : '清空失败');
    } finally {
      setLlmSaving(false);
    }
  };

  const handlePreviewTts = async () => {
    setTtsTesting(true);
    setTtsError(null);
    setTtsOkHint(null);
    try {
      const blob = await previewTtsAudio({
        text: ttsSampleText.trim() || '今天的鸡蛋，相因得很哦，来买撒！',
        baseUrl: ttsBaseUrl.trim(),
        model: ttsModel.trim(),
        dialectPrompt: ttsDialectPrompt,
        defaultVoice: ttsDefaultVoice.trim(),
        apiKey: ttsApiKey.trim() || undefined,
      });
      const url = URL.createObjectURL(blob);
      previewAudioRef.current?.pause();
      const audio = new Audio(url);
      previewAudioRef.current = audio;
      audio.onended = () => URL.revokeObjectURL(url);
      await audio.play();
      setTtsOkHint('正在播放四川话试听音频…');
    } catch (err) {
      setTtsError(err instanceof Error ? err.message : '语音试听失败');
    } finally {
      setTtsTesting(false);
    }
  };

  const handleSaveTts = async (e: FormEvent) => {
    e.preventDefault();
    setTtsSaving(true);
    setTtsError(null);
    try {
      const saved = await saveTtsConfig({
        enabled: ttsEnabled,
        baseUrl: ttsBaseUrl.trim(),
        model: ttsModel.trim(),
        dialectPrompt: ttsDialectPrompt,
        defaultVoice: ttsDefaultVoice.trim(),
        apiKey: ttsApiKey.trim() || undefined,
      });
      setTtsHasKey(saved.hasApiKey);
      setTtsKeyMasked(saved.apiKeyMasked);
      setTtsApiKey('');
      onTtsSaved(saved);
      onClose();
    } catch (err) {
      setTtsError(err instanceof Error ? err.message : '保存语音配置失败');
    } finally {
      setTtsSaving(false);
    }
  };

  const handleClearTtsKey = async () => {
    setTtsSaving(true);
    setTtsError(null);
    try {
      const saved = await saveTtsConfig({
        enabled: false,
        baseUrl: ttsBaseUrl.trim(),
        model: ttsModel.trim(),
        dialectPrompt: ttsDialectPrompt,
        defaultVoice: ttsDefaultVoice.trim(),
        clearApiKey: true,
      });
      setTtsEnabled(false);
      setTtsHasKey(false);
      setTtsKeyMasked('');
      setTtsApiKey('');
      onTtsSaved(saved);
    } catch (err) {
      setTtsError(err instanceof Error ? err.message : '清空失败');
    } finally {
      setTtsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl p-5 space-y-4 text-xs">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-amber-300" />
            <h2 className="text-sm font-bold text-amber-100">AI 街坊模型 & 语音配置</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {isRemoteHost && (
          <div className="p-2.5 rounded-xl bg-slate-800/70 border border-slate-700/80 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-300 font-medium flex items-center gap-1">
                <KeyRound className="w-3.5 h-3.5 text-amber-300" />
                <span>管理员口令（服务器 .env 中的 EDITOR_TOKEN）</span>
              </span>
              <button
                type="button"
                onClick={loadConfigs}
                className="text-[10px] text-sky-300 hover:underline shrink-0"
              >
                重新读取配置
              </button>
            </div>
            <div className="relative">
              <input
                type={showAdminToken ? 'text' : 'password'}
                value={adminToken}
                onChange={(e) => handleAdminTokenChange(e.target.value)}
                placeholder="粘贴 EDITOR_TOKEN（仅保存在本浏览器）"
                className="w-full pl-2.5 pr-8 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-slate-100 placeholder:text-slate-500 focus:border-amber-400 outline-none font-mono text-[11px]"
              />
              <button
                type="button"
                onClick={() => setShowAdminToken((v) => !v)}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-200"
              >
                {showAdminToken ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>
        )}

        {/* Tabs */}
        <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-800/90 border border-slate-700/70">
          <button
            type="button"
            onClick={() => setTab('llm')}
            className={`py-1.5 rounded-lg font-semibold flex items-center justify-center gap-1.5 transition ${
              tab === 'llm'
                ? 'bg-amber-500 text-slate-950'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>对话大模型 LLM</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('tts')}
            className={`py-1.5 rounded-lg font-semibold flex items-center justify-center gap-1.5 transition ${
              tab === 'tts'
                ? 'bg-emerald-500 text-slate-950'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <Volume2 className="w-3.5 h-3.5" />
            <span>四川话语音 TTS</span>
          </button>
        </div>

        {tab === 'llm' ? (
          <form onSubmit={(e) => void handleSaveLlm(e)} className="space-y-3.5">
            <p className="text-[11px] text-slate-400 leading-relaxed">
              兼容所有 OpenAI 接口格式（DeepSeek / Gemini 中转 / OpenAI / 本地 Ollama 等），保存后即时热生效。
            </p>

            {llmLoading ? (
              <div className="py-6 flex items-center justify-center gap-2 text-slate-400">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>正在读取配置…</span>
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
                          onClick={() => void handleClearLlmKey()}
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

            {llmError && (
              <div className="px-3 py-2 rounded-lg bg-rose-950/60 border border-rose-700/70 text-rose-200 text-[11px]">
                {llmError}
              </div>
            )}

            {llmTestResult && (
              <div
                className={`px-3 py-2 rounded-lg border text-[11px] flex items-start gap-2 ${
                  llmTestResult.ok
                    ? 'bg-emerald-950/50 border-emerald-700/70 text-emerald-200'
                    : 'bg-rose-950/60 border-rose-700/70 text-rose-200'
                }`}
              >
                {llmTestResult.ok ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
                ) : (
                  <XCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
                )}
                <div className="space-y-0.5 min-w-0">
                  <div className="font-semibold">
                    {llmTestResult.ok
                      ? `连通成功${typeof llmTestResult.latencyMs === 'number' ? `（${llmTestResult.latencyMs}ms）` : ''}`
                      : `连通失败${typeof llmTestResult.latencyMs === 'number' && llmTestResult.latencyMs > 0 ? `（${llmTestResult.latencyMs}ms）` : ''}`}
                  </div>
                  <div className="opacity-90 break-all">
                    {llmTestResult.ok ? `模型回复：“${llmTestResult.preview}”` : llmTestResult.error}
                  </div>
                </div>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={llmLoading || llmTesting}
                onClick={() => void handleTestLlm()}
                className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-medium flex items-center gap-1.5 disabled:opacity-50"
              >
                {llmTesting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <PlugZap className="w-3.5 h-3.5 text-sky-300" />
                )}
                <span>测试连通性</span>
              </button>
              <button
                type="submit"
                disabled={llmLoading || llmSaving}
                className="px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold flex items-center gap-1.5 disabled:opacity-50"
              >
                {llmSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                <span>保存并热生效</span>
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={(e) => void handleSaveTts(e)} className="space-y-3">
            <p className="text-[11px] text-slate-400 leading-relaxed">
              默认适配硅基流动 <code className="text-emerald-300">CosyVoice2-0.5B</code>，自动按 11 位街坊年龄与声线区分：50 岁及以上说四川方言，50 岁以下说生活化普通话，仅为你附近或对话中的街坊发声并带缓存省额度。
            </p>

            {ttsLoading ? (
              <div className="py-6 flex items-center justify-center gap-2 text-slate-400">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>正在读取语音配置…</span>
              </div>
            ) : (
              <div className="space-y-2.5">
                <label className="flex items-center justify-between px-3 py-2 rounded-lg bg-slate-800/80 border border-slate-700/80 cursor-pointer">
                  <span className="text-slate-200 font-medium">启用街坊语音播报（50岁+四川话 / 50岁下普通话）</span>
                  <input
                    type="checkbox"
                    checked={ttsEnabled}
                    onChange={(e) => setTtsEnabled(e.target.checked)}
                    className="w-4 h-4 accent-emerald-500"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-slate-300 font-medium">TTS Base URL</span>
                  <input
                    type="url"
                    value={ttsBaseUrl}
                    onChange={(e) => setTtsBaseUrl(e.target.value)}
                    placeholder="https://api.siliconflow.cn/v1"
                    className="w-full px-3 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-slate-100 placeholder:text-slate-500 focus:border-emerald-400 outline-none font-mono text-[11px]"
                  />
                </label>

                <label className="block space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-300 font-medium">TTS API Key（硅基流动 Key）</span>
                    {ttsHasKey && (
                      <span className="text-[10px] text-emerald-400 flex items-center gap-2">
                        <span>已保存：{ttsKeyMasked}</span>
                        <button
                          type="button"
                          onClick={() => void handleClearTtsKey()}
                          className="text-rose-400 hover:underline"
                        >
                          清空
                        </button>
                      </span>
                    )}
                  </div>
                  <div className="relative">
                    <input
                      type={showTtsKey ? 'text' : 'password'}
                      value={ttsApiKey}
                      onChange={(e) => setTtsApiKey(e.target.value)}
                      placeholder={ttsHasKey ? '留空则继续使用已保存的 Key' : '请输入硅基流动 sk-...'}
                      className="w-full pl-3 pr-9 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-slate-100 placeholder:text-slate-500 focus:border-emerald-400 outline-none font-mono text-[11px]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowTtsKey((v) => !v)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-200"
                    >
                      {showTtsKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </label>

                <div className="grid grid-cols-2 gap-2">
                  <label className="block space-y-1">
                    <span className="text-slate-300 font-medium">Model ID</span>
                    <input
                      type="text"
                      value={ttsModel}
                      onChange={(e) => setTtsModel(e.target.value)}
                      placeholder="FunAudioLLM/CosyVoice2-0.5B"
                      className="w-full px-2.5 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-slate-100 focus:border-emerald-400 outline-none font-mono text-[11px]"
                    />
                  </label>

                  <label className="block space-y-1">
                    <span className="text-slate-300 font-medium">统一音色（留空自动分角色）</span>
                    <input
                      type="text"
                      value={ttsDefaultVoice}
                      onChange={(e) => setTtsDefaultVoice(e.target.value)}
                      placeholder="留空=自动男女老少"
                      className="w-full px-2.5 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-slate-100 placeholder:text-slate-500 focus:border-emerald-400 outline-none font-mono text-[11px]"
                    />
                  </label>
                </div>

                <label className="block space-y-1">
                  <span className="text-slate-300 font-medium">50岁+方言控制前缀（CosyVoice2，50岁以下自动说普通话）</span>
                  <input
                    type="text"
                    value={ttsDialectPrompt}
                    onChange={(e) => setTtsDialectPrompt(e.target.value)}
                    placeholder="用四川话说这句话<|endofprompt|>"
                    className="w-full px-3 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-slate-100 focus:border-emerald-400 outline-none font-mono text-[11px]"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-slate-400 text-[11px]">试听句子</span>
                  <input
                    type="text"
                    value={ttsSampleText}
                    onChange={(e) => setTtsSampleText(e.target.value)}
                    className="w-full px-3 py-1.5 rounded-lg bg-slate-800/70 border border-slate-700 text-slate-200 focus:border-emerald-400 outline-none text-[11px]"
                  />
                </label>
              </div>
            )}

            {ttsError && (
              <div className="px-3 py-2 rounded-lg bg-rose-950/60 border border-rose-700/70 text-rose-200 text-[11px] break-all">
                {ttsError}
              </div>
            )}

            {ttsOkHint && (
              <div className="px-3 py-2 rounded-lg bg-emerald-950/50 border border-emerald-700/70 text-emerald-200 text-[11px] flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>{ttsOkHint}</span>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={ttsLoading || ttsTesting}
                onClick={() => void handlePreviewTts()}
                className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-emerald-200 font-medium flex items-center gap-1.5 disabled:opacity-50"
              >
                {ttsTesting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Volume2 className="w-3.5 h-3.5 text-emerald-300" />
                )}
                <span>试听四川话</span>
              </button>
              <button
                type="submit"
                disabled={ttsLoading || ttsSaving}
                className="px-3.5 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold flex items-center gap-1.5 disabled:opacity-50"
              >
                {ttsSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                <span>保存并热生效</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
