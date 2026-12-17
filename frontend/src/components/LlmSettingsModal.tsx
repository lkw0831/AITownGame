import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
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
  X,
  XCircle,
} from 'lucide-react';
import {
  fetchLlmConfig,
  getEditorToken,
  saveLlmConfig,
  setEditorToken,
  testLlmConfig,
  type LlmConfigView,
} from '../api.js';

interface LlmSettingsModalProps {
  onClose: () => void;
  onLlmSaved: (cfg: LlmConfigView) => void;
}

type SettingsTab = 'routine' | 'chat';

interface TestResultState {
  ok: boolean;
  latencyMs?: number;
  preview?: string;
  error?: string;
}

/**
 * Runtime AI Model (Behavior Routine LLM + Dedicated Dialogue LLM) modal.
 * Persisted in SQLite `town_meta` and hot-reloaded without restarting the server.
 */
export function LlmSettingsModal({ onClose, onLlmSaved }: LlmSettingsModalProps) {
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
    setLlmError(null);

    fetchLlmConfig()
      .then((cfg) => {
        applyLlmView(cfg);
        setLlmLoading(false);
      })
      .catch((err) => {
        setLlmError(err instanceof Error ? err.message : '读取配置失败（请先填写管理员口令）');
        setLlmLoading(false);
      });
  }, []);

  useEffect(() => {
    loadConfigs();
  }, [loadConfigs]);

  const handleAdminTokenChange = (next: string) => {
    setAdminToken(next);
    setEditorToken(next);
  };

  // --- Routine LLM handlers ---
  const handleTestLlm = async (tier: 'routine' | 'chat') => {
    const isChat = tier === 'chat';
    const setTesting = isChat ? setChatTesting : setRoutineTesting;
    const setResult = isChat ? setChatTestResult : setRoutineTestResult;
    setTesting(true);
    setResult(null);
    setLlmError(null);
    try {
      const res = await testLlmConfig({
        tier,
        baseUrl: isChat ? chatBaseUrl.trim() || baseUrl.trim() : baseUrl.trim(),
        model: isChat ? chatModel.trim() || model.trim() : model.trim(),
        apiKey: (isChat ? chatApiKey : apiKey).trim() || undefined,
      });
      setResult(res);
    } catch (err) {
      setResult({
        ok: false,
        latencyMs: 0,
        error: err instanceof Error ? err.message : '测试请求失败',
      });
    } finally {
      setTesting(false);
    }
  };

  const runLlmSave = async (
    tier: 'routine' | 'chat',
    payload: Parameters<typeof saveLlmConfig>[0],
    fallbackError: string,
    closeAfter = false,
  ) => {
    const isChat = tier === 'chat';
    const setSaving = isChat ? setChatSaving : setRoutineSaving;
    setSaving(true);
    setLlmError(null);
    try {
      const saved = await saveLlmConfig(payload);
      applyLlmView(saved);
      if (isChat) setChatApiKey('');
      else setApiKey('');
      onLlmSaved(saved);
      if (closeAfter) onClose();
    } catch (err) {
      setLlmError(err instanceof Error ? err.message : fallbackError);
    } finally {
      setSaving(false);
    }
  };

  const handleTestRoutine = () => handleTestLlm('routine');
  const handleTestChat = () => handleTestLlm('chat');

  const handleSaveRoutine = async (e: FormEvent) => {
    e.preventDefault();
    await runLlmSave(
      'routine',
      { baseUrl: baseUrl.trim(), model: model.trim(), apiKey: apiKey.trim() || undefined },
      '保存失败',
      true,
    );
  };

  const handleClearRoutineKey = () =>
    runLlmSave('routine', { baseUrl: baseUrl.trim(), model: model.trim(), clearApiKey: true }, '清空失败');

  const handleSaveChat = async (e: FormEvent) => {
    e.preventDefault();
    await runLlmSave(
      'chat',
      {
        chatBaseUrl: chatBaseUrl.trim(),
        chatModel: chatModel.trim(),
        chatApiKey: chatApiKey.trim() || undefined,
      },
      '保存对话模型失败',
      true,
    );
  };

  const handleClearChatKey = () =>
    runLlmSave(
      'chat',
      { chatBaseUrl: chatBaseUrl.trim(), chatModel: chatModel.trim(), clearChatApiKey: true },
      '清空对话 Key 失败',
    );

  const handleResetChatToRoutine = async () => {
    await runLlmSave(
      'chat',
      { chatBaseUrl: '', chatModel: '', clearChatApiKey: true },
      '恢复复用失败',
    );
    setChatTestResult(null);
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

  const renderLlmEndpointFields = (opts: {
    accent: 'sky' | 'amber';
    loading: boolean;
    baseUrlLabel: string;
    baseUrlValue: string;
    baseUrlPlaceholder: string;
    onBaseUrlChange: (v: string) => void;
    apiKeyLabel: string;
    apiKeyValue: string;
    apiKeyPlaceholder: string;
    hasSavedKey: boolean;
    savedKeyLabel: string;
    showKey: boolean;
    onToggleShowKey: () => void;
    onApiKeyChange: (v: string) => void;
    onClearSavedKey: () => void;
    modelLabel: string;
    modelValue: string;
    modelPlaceholder: string;
    onModelChange: (v: string) => void;
    error: string | null;
    testResult: TestResultState | null;
    testing: boolean;
    saving: boolean;
    testLabel: string;
    onTest: () => void;
    leftAction?: ReactNode;
  }) => {
    const focusCls = opts.accent === 'sky' ? 'focus:border-sky-400' : 'focus:border-amber-400';
    const iconCls = opts.accent === 'sky' ? 'text-sky-300' : 'text-amber-300';
    const saveBtnCls =
      opts.accent === 'sky' ? 'bg-sky-500 hover:bg-sky-400' : 'bg-amber-500 hover:bg-amber-400';
    return (
      <>
        {opts.loading ? (
          <div className="py-6 flex items-center justify-center gap-2 text-slate-400">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>正在读取配置…</span>
          </div>
        ) : (
          <div className="space-y-3">
            <label className="block space-y-1">
              <span className="text-slate-300 font-medium">{opts.baseUrlLabel}</span>
              <input
                type="url"
                value={opts.baseUrlValue}
                onChange={(e) => opts.onBaseUrlChange(e.target.value)}
                placeholder={opts.baseUrlPlaceholder}
                className={`w-full px-3 py-2 rounded-lg bg-slate-800 border border-slate-700 text-slate-100 placeholder:text-slate-500 ${focusCls} outline-none font-mono text-[11px]`}
              />
            </label>

            <label className="block space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-slate-300 font-medium">{opts.apiKeyLabel}</span>
                {opts.hasSavedKey && (
                  <span className="text-[10px] text-emerald-400 flex items-center gap-2">
                    <span>{opts.savedKeyLabel}</span>
                    <button
                      type="button"
                      onClick={opts.onClearSavedKey}
                      className="text-rose-400 hover:underline"
                    >
                      清空
                    </button>
                  </span>
                )}
              </div>
              <div className="relative">
                <input
                  type={opts.showKey ? 'text' : 'password'}
                  value={opts.apiKeyValue}
                  onChange={(e) => opts.onApiKeyChange(e.target.value)}
                  placeholder={opts.apiKeyPlaceholder}
                  className={`w-full pl-3 pr-9 py-2 rounded-lg bg-slate-800 border border-slate-700 text-slate-100 placeholder:text-slate-500 ${focusCls} outline-none font-mono text-[11px]`}
                />
                <button
                  type="button"
                  onClick={opts.onToggleShowKey}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-200"
                >
                  {opts.showKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
            </label>

            <label className="block space-y-1">
              <span className="text-slate-300 font-medium">{opts.modelLabel}</span>
              <input
                type="text"
                value={opts.modelValue}
                onChange={(e) => opts.onModelChange(e.target.value)}
                placeholder={opts.modelPlaceholder}
                className={`w-full px-3 py-2 rounded-lg bg-slate-800 border border-slate-700 text-slate-100 placeholder:text-slate-500 ${focusCls} outline-none font-mono text-[11px]`}
              />
            </label>
          </div>
        )}

        {opts.error && (
          <div className="px-3 py-2 rounded-lg bg-rose-950/60 border border-rose-700/70 text-rose-200 text-[11px]">
            {opts.error}
          </div>
        )}

        {renderTestResult(opts.testResult)}

        <div className={`flex items-center ${opts.leftAction ? 'justify-between' : 'justify-end'} gap-2 pt-1`}>
          {opts.leftAction}
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={opts.loading || opts.testing}
              onClick={opts.onTest}
              className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-medium flex items-center gap-1.5 disabled:opacity-50"
            >
              {opts.testing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <PlugZap className={`w-3.5 h-3.5 ${iconCls}`} />
              )}
              <span>{opts.testLabel}</span>
            </button>
            <button
              type="submit"
              disabled={opts.loading || opts.saving}
              className={`px-3.5 py-2 rounded-lg ${saveBtnCls} text-slate-950 font-bold flex items-center gap-1.5 disabled:opacity-50`}
            >
              {opts.saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              <span>保存并热生效</span>
            </button>
          </div>
        </div>
      </>
    );
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-lg bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl p-5 space-y-4 text-xs">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-amber-300" />
            <h2 className="text-sm font-bold text-amber-100">AI 街坊双模型配置</h2>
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

        {/* 2-Tab switcher */}
        <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-800/90 border border-slate-700/70">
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

            {renderLlmEndpointFields({
              accent: 'sky',
              loading: llmLoading,
              baseUrlLabel: '对话模型 Base URL（留空复用行为模型）',
              baseUrlValue: chatBaseUrl,
              baseUrlPlaceholder: baseUrl
                ? `留空则复用：${baseUrl}`
                : '例如：https://api.deepseek.com/v1',
              onBaseUrlChange: setChatBaseUrl,
              apiKeyLabel: '对话模型 API Key（留空复用行为模型）',
              apiKeyValue: chatApiKey,
              apiKeyPlaceholder: chatHasApiKey
                ? '留空继续使用已保存的独立 Key'
                : hasApiKey
                  ? `留空自动复用行为模型 Key（${apiKeyMasked}）`
                  : '请输入独立 sk-...',
              hasSavedKey: chatHasApiKey,
              savedKeyLabel: `已保存独立 Key：${chatApiKeyMasked}`,
              showKey: showChatKey,
              onToggleShowKey: () => setShowChatKey((v) => !v),
              onApiKeyChange: setChatApiKey,
              onClearSavedKey: () => void handleClearChatKey(),
              modelLabel: '对话模型 Model ID',
              modelValue: chatModel,
              modelPlaceholder: model
                ? `例如：deepseek-chat / gemini-2.5-pro（留空复用 ${model}）`
                : '例如：deepseek-chat / gemini-2.5-pro / gpt-4o',
              onModelChange: setChatModel,
              error: llmError,
              testResult: chatTestResult,
              testing: chatTesting,
              saving: chatSaving,
              testLabel: '测试对话模型',
              onTest: () => void handleTestChat(),
              leftAction: chatConfigured ? (
                <button
                  type="button"
                  disabled={llmLoading || chatSaving}
                  onClick={() => void handleResetChatToRoutine()}
                  className="px-2.5 py-2 rounded-lg bg-slate-800/80 hover:bg-slate-700 border border-slate-700 text-slate-300 flex items-center gap-1 disabled:opacity-50"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>恢复复用</span>
                </button>
              ) : undefined,
            })}
          </form>
        ) : (
          <form onSubmit={(e) => void handleSaveRoutine(e)} className="space-y-3.5">
            <p className="text-[11px] text-slate-400 leading-relaxed">
              用于 <strong className="text-amber-300">NPC 自主行为驱动、周围听众筛选、街坊笔记、NPC 互聊与生活主线摘要</strong>（推荐使用你已配好的高速便宜 flash 模型），保存后即时热生效。
            </p>

            {renderLlmEndpointFields({
              accent: 'amber',
              loading: llmLoading,
              baseUrlLabel: 'Base URL',
              baseUrlValue: baseUrl,
              baseUrlPlaceholder: '例如：https://api.openai.com/v1',
              onBaseUrlChange: setBaseUrl,
              apiKeyLabel: 'API Key',
              apiKeyValue: apiKey,
              apiKeyPlaceholder: hasApiKey ? '留空则继续使用已保存的 Key' : '请输入 sk-...',
              hasSavedKey: hasApiKey,
              savedKeyLabel: `已保存：${apiKeyMasked}`,
              showKey,
              onToggleShowKey: () => setShowKey((v) => !v),
              onApiKeyChange: setApiKey,
              onClearSavedKey: () => void handleClearRoutineKey(),
              modelLabel: '行为驱动 Model ID',
              modelValue: model,
              modelPlaceholder: '例如：deepseek-v4.1-flash / hy4flash-free',
              onModelChange: setModel,
              error: llmError,
              testResult: routineTestResult,
              testing: routineTesting,
              saving: routineSaving,
              testLabel: '测试连通性',
              onTest: () => void handleTestRoutine(),
            })}
          </form>
        )}
      </div>
    </div>
  );
}
