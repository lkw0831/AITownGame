import dns from 'node:dns/promises';
import net from 'node:net';

export interface UrlReadSuccess {
  ok: true;
  url: string;
  finalUrl: string;
  host: string;
  title: string;
  excerpt: string;
}

export interface UrlReadFailure {
  ok: false;
  url: string;
  reason: string;
}

export type UrlReadResult = UrlReadSuccess | UrlReadFailure;
export type UrlReaderFn = (url: string) => Promise<UrlReadResult>;

const MAX_BYTES = 2 * 1024 * 1024;
const MAX_REDIRECTS = 4;
const FETCH_TIMEOUT_MS = 10_000;
const MAX_EXCERPT_CHARS = 4200;

/** Block private, loopback, link-local, carrier-grade NAT, and reserved IPs (SSRF protection). */
export function isBlockedIpAddress(ip: string): boolean {
  const cleaned = ip.trim().toLowerCase();
  if (!cleaned) return true;

  // Handle IPv4-mapped IPv6 addresses like ::ffff:127.0.0.1
  if (cleaned.startsWith('::ffff:')) {
    return isBlockedIpAddress(cleaned.slice(7));
  }

  const ver = net.isIP(cleaned);
  if (ver === 4) {
    const parts = cleaned.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
    if (a === 169 && b === 254) return true; // Link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 198 && (b === 18 || b === 19)) return true; // Benchmark
    if (a >= 224) return true; // Multicast & reserved
    return false;
  }

  if (ver === 6) {
    if (cleaned === '::' || cleaned === '::1') return true;
    if (cleaned.startsWith('fc') || cleaned.startsWith('fd')) return true; // Unique local fc00::/7
    if (cleaned.startsWith('fe8') || cleaned.startsWith('fe9') || cleaned.startsWith('fea') || cleaned.startsWith('feb')) {
      return true; // Link-local fe80::/10
    }
    if (cleaned.startsWith('ff')) return true; // Multicast
    return false;
  }

  return true;
}

function isBlockedHostnameLiteral(hostname: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/\.$/, '');
  if (!h) return true;
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) {
    return true;
  }
  const bare = h.startsWith('[') && h.endsWith(']') ? h.slice(1, -1) : h;
  if (net.isIP(bare) !== 0) {
    return isBlockedIpAddress(bare);
  }
  return false;
}

async function assertSafePublicUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('链接格式不对');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('只支持 http 或 https 网页链接');
  }
  if (isBlockedHostnameLiteral(parsed.hostname)) {
    throw new Error('出于安全限制，无法访问本地或内网地址');
  }
  const bare = parsed.hostname.startsWith('[') && parsed.hostname.endsWith(']')
    ? parsed.hostname.slice(1, -1)
    : parsed.hostname;
  if (net.isIP(bare) === 0) {
    let records: Array<{ address: string }>;
    try {
      records = await dns.lookup(bare, { all: true });
    } catch {
      throw new Error('域名解析失败，可能网址打错了或连不上');
    }
    if (!records.length || records.some((r) => isBlockedIpAddress(r.address))) {
      throw new Error('出于安全限制，目标地址指向内网或不可达 IP');
    }
  }
  return parsed;
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    });
}

/** Extract clean readable title and body text from raw HTML (zero external DOM dependencies). */
export function extractReadableTextFromHtml(html: string): { title: string; excerpt: string } {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const ogTitleMatch = html.match(
    /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i,
  );
  const title = decodeHtmlEntities((ogTitleMatch?.[1] ?? titleMatch?.[1] ?? '').replace(/\s+/g, ' ').trim());

  const metaDescMatch =
    html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i) ??
    html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i);
  const metaDesc = decodeHtmlEntities((metaDescMatch?.[1] ?? '').replace(/\s+/g, ' ').trim());

  // Prefer <article> or <main> if present and substantive
  const articleMatch = html.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i);
  const mainMatch = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
  let bodySource = html;
  if (articleMatch && articleMatch[1].length > 260) {
    bodySource = articleMatch[1];
  } else if (mainMatch && mainMatch[1].length > 260) {
    bodySource = mainMatch[1];
  } else {
    const bodyMatch = html.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
    if (bodyMatch) bodySource = bodyMatch[1];
  }

  const stripped = bodySource
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|canvas|iframe|nav|footer|aside|form)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/(p|div|li|h[1-6]|tr|br|section|blockquote)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');

  const lines = decodeHtmlEntities(stripped)
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter((line) => line.length >= 2);

  // Deduplicate consecutive identical menu/nav lines
  const deduped: string[] = [];
  for (const line of lines) {
    if (deduped[deduped.length - 1] !== line) deduped.push(line);
  }

  const combined =
    metaDesc && !deduped.join(' ').includes(metaDesc.slice(0, 24))
      ? `${metaDesc}\n${deduped.join('\n')}`
      : deduped.join('\n');

  return {
    title: title.slice(0, 140),
    excerpt: combined.trim().slice(0, MAX_EXCERPT_CHARS),
  };
}

async function readResponseTextCapped(res: Response, maxBytes: number): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) {
    const text = await res.text();
    return text.slice(0, maxBytes);
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      const remain = maxBytes - total;
      if (remain <= 0) break;
      if (value.byteLength > remain) {
        chunks.push(value.subarray(0, remain));
        total += remain;
        break;
      }
      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    void reader.cancel().catch(() => {});
  }
  const merged = Buffer.concat(chunks, total);
  return merged.toString('utf8');
}

/**
 * Live, zero-cache, SSRF-safe URL reader used when a player sends a link to a resident in Town Phone.
 * Validates every redirect hop against private/loopback IP ranges and extracts readable text.
 */
export async function fetchUrlForResident(rawUrl: string): Promise<UrlReadResult> {
  let currentUrl = rawUrl;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const parsed = await assertSafePublicUrl(currentUrl);
      const res = await fetch(parsed.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'user-agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          accept: 'text/html,application/xhtml+xml,text/plain,application/json;q=0.9,*/*;q=0.5',
          'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
        },
      });

      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (!loc) {
          return { ok: false, url: rawUrl, reason: '网页跳转异常打不开' };
        }
        currentUrl = new URL(loc, parsed).toString();
        continue;
      }

      if (!res.ok) {
        if (res.status === 401 || res.status === 403) {
          return { ok: false, url: rawUrl, reason: `网页提示需要登录或拒绝访问（HTTP ${res.status}）` };
        }
        return { ok: false, url: rawUrl, reason: `网页打不开（HTTP ${res.status}）` };
      }

      const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
      if (
        contentType &&
        !contentType.includes('text/') &&
        !contentType.includes('html') &&
        !contentType.includes('json') &&
        !contentType.includes('xml')
      ) {
        return { ok: false, url: rawUrl, reason: `这是非网页文件（${contentType.split(';')[0]}），手机里直接看不了正文` };
      }

      const rawText = await readResponseTextCapped(res, MAX_BYTES);
      if (contentType.includes('text/plain') || contentType.includes('application/json')) {
        const cleaned = rawText.trim().slice(0, MAX_EXCERPT_CHARS);
        if (!cleaned) return { ok: false, url: rawUrl, reason: '打开后里面是空的' };
        return {
          ok: true,
          url: rawUrl,
          finalUrl: parsed.toString(),
          host: parsed.hostname,
          title: parsed.hostname,
          excerpt: cleaned,
        };
      }

      const { title, excerpt } = extractReadableTextFromHtml(rawText);
      if (!title && excerpt.length < 30) {
        return {
          ok: false,
          url: rawUrl,
          reason: '点进去半天白屏或者需要先登录验证，手机上刷不出正文',
        };
      }

      return {
        ok: true,
        url: rawUrl,
        finalUrl: parsed.toString(),
        host: parsed.hostname,
        title: title || parsed.hostname,
        excerpt: excerpt || title,
      };
    }

    return { ok: false, url: rawUrl, reason: '网页跳转次数太多打不开' };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return { ok: false, url: rawUrl, reason: '网页转圈太久超时了打不开' };
    }
    return {
      ok: false,
      url: rawUrl,
      reason: err instanceof Error ? err.message : '网页打不开',
    };
  } finally {
    clearTimeout(timer);
  }
}
