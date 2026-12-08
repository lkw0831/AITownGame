import { DEFAULT_RESIDENTS, speaksSichuanDialect } from '@aitown/shared';

export interface TtsConfig {
  enabled: boolean;
  baseUrl: string;
  apiKey: string;
  model: string;
  dialectPrompt: string;
  defaultVoice: string;
}

export const DEFAULT_TTS_CONFIG: TtsConfig = {
  enabled: false,
  baseUrl: 'https://api.siliconflow.cn/v1',
  apiKey: '',
  model: 'FunAudioLLM/CosyVoice2-0.5B',
  dialectPrompt: '用四川话说这句话<|endofprompt|>',
  defaultVoice: '',
};

const MAX_CACHE_ENTRIES = 64;

function resolveVoiceParam(model: string, preset: string): string {
  const cleanPreset = preset.trim();
  if (!cleanPreset) return '';
  if (cleanPreset.includes(':')) return cleanPreset;
  // SiliconFlow CosyVoice2 / Fish / Index models expect `${model}:${preset}`
  if (/^(FunAudioLLM|IndexTeam|fishaudio|fnlp)\//i.test(model)) {
    return `${model}:${cleanPreset}`;
  }
  return cleanPreset;
}

/**
 * OpenAI-compatible `/audio/speech` TTS client tailored for SiliconFlow `FunAudioLLM/CosyVoice2-0.5B`
 * Sichuan dialect synthesis with per-resident voice presets and an in-memory LRU cache.
 */
export class ResidentTtsClient {
  private config: TtsConfig;
  private cache = new Map<string, Buffer>();

  constructor(initial?: Partial<TtsConfig>) {
    this.config = {
      enabled: initial?.enabled ?? DEFAULT_TTS_CONFIG.enabled,
      baseUrl: (initial?.baseUrl ?? DEFAULT_TTS_CONFIG.baseUrl).trim().replace(/\/+$/, ''),
      apiKey: (initial?.apiKey ?? '').trim(),
      model: (initial?.model ?? DEFAULT_TTS_CONFIG.model).trim(),
      dialectPrompt: initial?.dialectPrompt ?? DEFAULT_TTS_CONFIG.dialectPrompt,
      defaultVoice: (initial?.defaultVoice ?? '').trim(),
    };
  }

  get ready(): boolean {
    return Boolean(this.config.enabled && this.config.baseUrl && this.config.apiKey && this.config.model);
  }

  getConfig(): TtsConfig {
    return { ...this.config };
  }

  updateConfig(next: TtsConfig): void {
    this.config = {
      enabled: Boolean(next.enabled),
      baseUrl: next.baseUrl.trim().replace(/\/+$/, ''),
      apiKey: next.apiKey.trim(),
      model: next.model.trim(),
      dialectPrompt: next.dialectPrompt,
      defaultVoice: next.defaultVoice.trim(),
    };
    this.cache.clear();
  }

  async synthesize(params: {
    text: string;
    residentId?: string;
    override?: Partial<TtsConfig>;
  }): Promise<Buffer> {
    const cleanText = params.text.trim().slice(0, 140);
    if (!cleanText) throw new Error('合成文本不能为空');

    const baseUrl = (params.override?.baseUrl ?? this.config.baseUrl).trim().replace(/\/+$/, '');
    const apiKey = (
      params.override?.apiKey?.trim() ? params.override.apiKey : this.config.apiKey
    ).trim();
    const model = (params.override?.model ?? this.config.model).trim();
    const dialectPrompt = params.override?.dialectPrompt ?? this.config.dialectPrompt;
    const defaultVoice = (params.override?.defaultVoice ?? this.config.defaultVoice).trim();

    if (!baseUrl || !apiKey || !model) {
      throw new Error('请先配置完整的语音 Base URL、API Key 与 Model ID');
    }

    const resident = params.residentId
      ? DEFAULT_RESIDENTS.find((r) => r.id === params.residentId)
      : undefined;
    const voicePreset = defaultVoice || resident?.voice.preset || 'charles';
    const speed = resident?.voice.speed ?? 1.0;
    const voice = resolveVoiceParam(model, voicePreset);
    // 50+ residents use Sichuan dialect prompt; under-50 residents speak everyday Mandarin.
    const useDialect = !resident || speaksSichuanDialect(resident);
    const input = useDialect && dialectPrompt ? `${dialectPrompt}${cleanText}` : cleanText;

    const cacheKey = `${baseUrl}|${model}|${voice}|${speed}|${input}`;
    if (!params.override) {
      const hit = this.cache.get(cacheKey);
      if (hit) {
        this.cache.delete(cacheKey);
        this.cache.set(cacheKey, hit);
        return hit;
      }
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    try {
      const res = await fetch(`${baseUrl}/audio/speech`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          input,
          voice,
          response_format: 'mp3',
          speed,
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        const body = await res.text().catch(() => '');
        throw new Error(`TTS HTTP ${res.status}: ${body.slice(0, 160)}`);
      }

      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 64) {
        throw new Error('语音接口返回数据为空');
      }

      if (!params.override) {
        if (this.cache.size >= MAX_CACHE_ENTRIES) {
          const oldest = this.cache.keys().next().value;
          if (oldest) this.cache.delete(oldest);
        }
        this.cache.set(cacheKey, buf);
      }
      return buf;
    } finally {
      clearTimeout(timer);
    }
  }
}
