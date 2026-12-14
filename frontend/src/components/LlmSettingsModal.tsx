import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  Cpu,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  MessageSquareHeart,
  PlugZap,
  RotateCcw,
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

type SettingsTab = 'routine' | 'chat' | 'tts';

interface TestResultState {
  ok: boolean;
  latencyMs?: number;
  preview?: string;
  error?: string;
}

/**
 * Runtime AI Model (Behavior Routine LLM + Dedicated Dialogue LLM) & Sichuan Dialect Voice (TTS) modal.
 * Persisted in SQLite `town_meta` and hot-reloaded without restarting the server.
 */
export function LlmSettingsModal({ onClose, onLlmSaved, onTtsSaved }: LlmSettingsModalProps) {
  const [tab, setTab] = useState<SettingsTab>('chat');

  const isRemoteHost =
    typeof window !== 'undefined' &&
    window.location.hostname !== 'localhost' &&
    window.location.hostname !== '127.0.0.1';
  const [adminToken, setAdminToken] = useState(() => getEditorToken());
  const [showAdminToken, setShowAdminToken] = useState(false);

  // --- Shared LLM load state ---
  const [llmLoading, setLlmLoading] = useState(true);
  const [llmError, setLlmError] = useState<string | null>(null);

  // --- Tab 1: Routine / NPC Behavior LLM (existing flash) ---
  const [baseUrl, setBaseUrl] = useState('');
  const [model, setModel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [hasApiKey, setHasApiKey] = useState(false);
  const [apiKeyMasked, setApiKeyMasked] = useState('');
  const [routineSaving, setRoutineSaving] = useState(false);
  const [routineTesting, setRoutineTesting] = useState(false);
  const [routineTestResult, setRoutineTestResult] = useState<TestResultState | null>(null);

  // --- Tab 2: Dedicated Dialogue LLM (chat tier; blank fields inherit behavior LLM) ---
  const [chatBaseUrl, setChatBaseUrl] = useState('');
  const [chatModel, setChatModel] = useState('');
  const [chatApiKey, setChatApiKey] = useState('');
  const [showChatKey, setShowChatKey] = useState(false);
  const [chatHasApiKey, setChatHasApiKey] = useState(false);
  const [chatApiKeyMasked, setChatApiKeyMasked] = useState('');
  const [chatConfigured, setChatConfigured] = useState(false);
  const [chatSaving, setChatSaving] = useState(false);
  const [chatTesting, setChatTesting] = useState(false);
  const [chatTestResult, setChatTestResult] = useState<TestResultState | null>(null);

  // --- Tab 3: TTS ---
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

  const applyLlmView = (cfg: LlmConfigView) => {
    setBaseUrl(cfg.baseUrl);
    setModel(cfg.model);
    setHasApiKey(cfg.hasApiKey);
    setApiKeyMasked(cfg.apiKeyMasked);
    setChatBaseUrl(cfg.chatBaseUrl ?? '');
    setChatModel(cfg.chatModel ?? '');
    setChatHasApiKey(Boolean(cfg.chatHasApiKey));
    setChatApiKeyMasked(cfg.chatApiKeyMasked ?? '');
    setChatConfigured(Boolean(cfg.chatConfigured));
  };

  const loadConfigs = useCallback(() => {
    setLlmLoading(true);
    setTtsLoading(true);
    setLlmError(null);
    setTtsError(null);

    fetchLlmConfig()
      .then((cfg) => {
        applyLlmView(cfg);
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

  // --- Routine LLM handlers ---
  const handleTestRoutine = async () => {
    setRoutineTesting(true);
    setRoutineTestResult(null);
    setLlmError(null);
    try {
      const res = await testLlmConfig({
        tier: 'routine',
        baseUrl: baseUrl.trim(),
        model: model.trim(),
        apiKey: apiKey.trim() || undefined,
      });
      setRoutineTestResult(res);
    } catch (err) {
      setRoutineTestResult({
        ok: false,
        latencyMs: 0,
        error: err instanceof Error ? err.message : '测试请求失败',
      });
    } finally {
      setRoutineTesting(false);
    }
  };

  const handleSaveRoutine = async (e: FormEvent) => {
    e.preventDefault();
    setRoutineSaving(true);
    setLlmError(null);
    try {
      const saved = await saveLlmConfig({
        baseUrl: baseUrl.trim(),
        model: model.trim(),
        apiKey: apiKey.trim() || undefined,
      });
      applyLlmView(saved);
      setApiKey('');
      onLlmSaved(saved);
      onClose();
    } catch (err) {
      setLlmError(err instanceof Error ? err.message : '保存失败');
    } finally {
      setRoutineSaving(false);
    }
  };

  const handleClearRoutineKey = async () => {
    setRoutineSaving(true);
    setLlmError(null);
    try {
      const saved = await saveLlmConfig({
        baseUrl: baseUrl.trim(),
        model: model.trim(),
        clearApiKey: true,
      });
      applyLlmView(saved);
      setApiKey('');
      onLlmSaved(saved);
    } catch (err) {
      setLlmError(err instanceof Error ? err.message : '清空失败');
    } finally {
      setRoutineSaving(false);
    }
  };

  // --- Dedicated Chat LLM handlers ---
  const handleTestChat = async () => {
    setChatTesting(true);
    setChatTestResult(null);
    setLlmError(null);
    try {
      const res = await testLlmConfig({
        tier: 'chat',
        baseUrl: chatBaseUrl.trim() || baseUrl.trim(),
        model: chatModel.trim() || model.trim(),
        apiKey: chatApiKey.trim() || undefined,
      });
      setChatTestResult(res);
    } catch (err) {
      setChatTestResult({
        ok: false,
        latencyMs: 0,
        error: err instanceof Error ? err.message : '测试请求失败',
      });
    } finally {
      setChatTesting(false);
    }
  };

  const handleSaveChat = async (e: FormEvent) => {
    e.preventDefault();
    setChatSaving(true);
    setLlmError(null);
    try {
      const saved = await saveLlmConfig({
        chatBaseUrl: chatBaseUrl.trim(),
        chatModel: chatModel.trim(),
        chatApiKey: chatApiKey.trim() || undefined,
      });
      applyLlmView(saved);
      setChatApiKey('');
      onLlmSaved(saved);
      onClose();
    } catch (err) {
      setLlmError(err instanceof Error ? err.message : '保存对话模型失败');
    } finally {
      setChatSaving(false);
    }
  };

  const handleClearChatKey = async () => {
    setChatSaving(true);
    setLlmError(null);
    try {
      const saved = await saveLlmConfig({
        chatBaseUrl: chatBaseUrl.trim(),
        chatModel: chatModel.trim(),
        clearChatApiKey: true,
      });
      applyLlmView(saved);
      setChatApiKey('');
      onLlmSaved(saved);
    } catch (err) {
      setLlmError(err instanceof Error ? err.message : '清空对话 Key 失败');
    } finally {
      setChatSaving(false);
    }
  };

  const handleResetChatToRoutine = async () => {
    setChatSaving(true);
    setLlmError(null);
    try {
      const saved = await saveLlmConfig({
        chatBaseUrl: '',
        chatModel: '',
        clearChatApiKey: true,
      });
      applyLlmView(saved);
      setChatApiKey('');
      setChatTestResult(null);
      onLlmSaved(saved);
    } catch (err) {
      setLlmError(err instanceof Error ? err.message : '恢复复用失败');
    } finally {
      setChatSaving(false);
    }
  };

  // --- TTS handlers ---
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

  const renderTestResult = (res: TestResultState | null) =>
    res ? (
      <div
        className={`px-3 py-2 rounded-lg border text-[11px] flex items-start gap-2 ${
          res.ok
            ? 'bg-emerald-950/50 border-emerald-700/70 text-emerald-200'
            : 'bg-rose-950/60 border-rose-700/70 text-rose-200'
        }`}
      >
        {res.ok ? (
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
        ) : (
          <XCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
        )}
        <div className="space-y-0.5 min-w-0">
          <div className="font-semibold">
            {res.ok
              ? `连通成功${typeof res.latencyMs === 'number' ? `（${res.latencyMs}ms）` : ''}`
              : `连通失败${typeof res.latencyMs === 'number' && res.latencyMs > 0 ? `（${res.latencyMs}ms）` : ''}`}
          </div>
          <div className="opacity-90 break-all">
            {res.ok ? `模型回复：“${res.preview}”` : res.error}
          </div>
        </div>
      </div>
    ) : null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-lg bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl p-5 space-y-4 text-xs">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-amber-300" />
            <h2 className="text-sm font-bold text-amber-100">AI 街坊双模型 & 语音配置</h2>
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

        {/* 3-Tab switcher */}
        <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-800/90 border border-slate-700/70">
          <button
            type="button"
            onClick={() => setTab('chat')}
            className={`py-1.5 px-2 rounded-lg font-semibold flex items-center justify-center gap-1 transition ${
              tab === 'chat'
                ? 'bg-sky-500 text-slate-950'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <MessageSquareHeart className="w-3.5 h-3.5 shrink-0" />
            <span>对话大模型</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('routine')}
            className={`py-1.5 px-2 rounded-lg font-semibold flex items-center justify-center gap-1 transition ${
              tab === 'routine'
                ? 'bg-amber-500 text-slate-950'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <Cpu className="w-3.5 h-3.5 shrink-0" />
            <span>行为驱动 LLM</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('tts')}
            className={`py-1.5 px-2 rounded-lg font-semibold flex items-center justify-center gap-1 transition ${
              tab === 'tts'
                ? 'bg-emerald-500 text-slate-950'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <Volume2 className="w-3.5 h-3.5 shrink-0" />
            <span>四川话 TTS</span>
          </button>
        </div>

        {tab === 'chat' ? (
          <form onSubmit={(e) => void handleSaveChat(e)} className="space-y-3.5">
            <div className="p-2.5 rounded-xl bg-sky-950/35 border border-sky-700/50 text-[11px] text-sky-100/90 leading-relaxed space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-sky-300">真人对话专用模型（高质量 / 强工具调用）</span>
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                    chatConfigured
                      ? 'bg-sky-500/25 text-sky-200 border border-sky-400/40'
                      : 'bg-slate-800 text-slate-300 border border-slate-700'
                  }`}
                >
                  {chatConfigured
                    ? `生效：${chatModel.trim() || model || '未填'}`
                    : `复用行为模型：${model || '未配置'}`}
                </span>
              </div>
              <p className="text-slate-300/90">
                专用于真人当面聊天、手机微聊、心动私聊与查证/走近观察多步思考；任意字段留空则自动复用「行为驱动 LLM」的对应配置。
              </p>
            </div>

            {llmLoading ? (
              <div className="py-6 flex items-center justify-center gap-2 text-slate-400">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>正在读取配置…</span>
              </div>
            ) : (
              <div className="space-y-3">
                <label className="block space-y-1">
                  <span className="text-slate-300 font-medium">对话模型 Base URL（留空复用行为模型）</span>
                  <input
                    type="url"
                    value={chatBaseUrl}
                    onChange={(e) => setChatBaseUrl(e.target.value)}
                    placeholder={baseUrl ? `留空则复用：${baseUrl}` : '例如：https://api.deepseek.com/v1'}
                    className="w-full px-3 py-2 rounded-lg bg-slate-800 border border-slate-700 text-slate-100 placeholder:text-slate-500 focus:border-sky-400 outline-none font-mono text-[11px]"
                  />
                </label>

                <label className="block space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-300 font-medium">对话模型 API Key（留空复用行为模型）</span>
                    {chatHasApiKey && (
                      <span className="text-[10px] text-emerald-400 flex items-center gap-2">
                        <span>已保存独立 Key：{chatApiKeyMasked}</span>
                        <button
                          type="button"
                          onClick={() => void handleClearChatKey()}
                          className="text-rose-400 hover:underline"
                        >
                          清空
                        </button>
                      </span>
                    )}
                  </div>
                  <div className="relative">
                    <input
                      type={showChatKey ? 'text' : 'password'}
                      value={chatApiKey}
                      onChange={(e) => setChatApiKey(e.target.value)}
                      placeholder={
                        chatHasApiKey
                          ? '留空继续使用已保存的独立 Key'
                          : hasApiKey
                            ? `留空自动复用行为模型 Key（${apiKeyMasked}）`
                            : '请输入独立 sk-...'
                      }
                      className="w-full pl-3 pr-9 py-2 rounded-lg bg-slate-800 border border-slate-700 text-slate-100 placeholder:text-slate-500 focus:border-sky-400 outline-none font-mono text-[11px]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowChatKey((v) => !v)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-200"
                    >
                      {showChatKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </label>

                <label className="block space-y-1">
                  <span className="text-slate-300 font-medium">对话模型 Model ID</span>
                  <input
                    type="text"
                    value={chatModel}
                    onChange={(e) => setChatModel(e.target.value)}
                    placeholder={
                      model
                        ? `例如：deepseek-chat / gemini-2.5-pro（留空复用 ${model}）`
                        : '例如：deepseek-chat / gemini-2.5-pro / gpt-4o'
                    }
                    className="w-full px-3 py-2 rounded-lg bg-slate-800 border border-slate-700 text-slate-100 placeholder:text-slate-500 focus:border-sky-400 outline-none font-mono text-[11px]"
                  />
                </label>
              </div>
            )}

            {llmError && (
              <div className="px-3 py-2 rounded-lg bg-rose-950/60 border border-rose-700/70 text-rose-200 text-[11px]">
                {llmError}
              </div>
            )}

            {renderTestResult(chatTestResult)}

            <div className="flex items-center justify-between gap-2 pt-1">
              {chatConfigured ? (
                <button
                  type="button"
                  disabled={llmLoading || chatSaving}
                  onClick={() => void handleResetChatToRoutine()}
                  className="px-2.5 py-2 rounded-lg bg-slate-800/80 hover:bg-slate-700 border border-slate-700 text-slate-300 flex items-center gap-1 disabled:opacity-50"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>恢复复用</span>
                </button>
              ) : (
                <span />
              )}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={llmLoading || chatTesting}
                  onClick={() => void handleTestChat()}
                  className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-medium flex items-center gap-1.5 disabled:opacity-50"
                >
                  {chatTesting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <PlugZap className="w-3.5 h-3.5 text-sky-300" />
                  )}
                  <span>测试对话模型</span>
                </button>
                <button
                  type="submit"
                  disabled={llmLoading || chatSaving}
                  className="px-3.5 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold flex items-center gap-1.5 disabled:opacity-50"
                >
                  {chatSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                  <span>保存并热生效</span>
                </button>
              </div>
            </div>
          </form>
        ) : tab === 'routine' ? (
          <form onSubmit={(e) => void handleSaveRoutine(e)} className="space-y-3.5">
            <p className="text-[11px] text-slate-400 leading-relaxed">
              用于 <strong className="text-amber-300">NPC 自主行为驱动、周围听众筛选、街坊笔记、NPC 互聊与生活主线摘要</strong>（推荐使用你已配好的高速便宜 flash 模型），保存后即时热生效。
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
                          onClick={() => void handleClearRoutineKey()}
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
                  <span className="text-slate-300 font-medium">行为驱动 Model ID</span>
                  <input
                    type="text"
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                    placeholder="例如：deepseek-v4.1-flash / hy4flash-free"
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

            {renderTestResult(routineTestResult)}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={llmLoading || routineTesting}
                onClick={() => void handleTestRoutine()}
                className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-medium flex items-center gap-1.5 disabled:opacity-50"
              >
                {routineTesting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <PlugZap className="w-3.5 h-3.5 text-amber-300" />
                )}
                <span>测试连通性</span>
              </button>
              <button
                type="submit"
                disabled={llmLoading || routineSaving}
                className="px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold flex items-center gap-1.5 disabled:opacity-50"
              >
                {routineSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                <span>保存并热生效</span>
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={(e) => void handleSaveTts(e)} className="space-y-3">
            <p className="text-[11px] text-slate-400 leading-relaxed">
              默认适配硅基流动 <code className="text-emerald-300">CosyVoice2-0.5B</code>，自动按 20 位街坊年龄与声线区分：50 岁及以上说四川方言，50 岁以下说生活化普通话，仅为你附近或对话中的街坊发声并带缓存省额度。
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
