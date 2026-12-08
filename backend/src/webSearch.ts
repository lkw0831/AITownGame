export interface WebSearchResult {
  title: string;
  snippet: string;
}

export type WebSearchFn = (query: string, limit?: number) => Promise<WebSearchResult[]>;

const REQUEST_HEADERS = {
  'user-agent':
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'accept-language': 'zh-CN,zh;q=0.9,en;q=0.5',
};

function decodeHtmlText(raw: string): string {
  return raw
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&ensp;|&emsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseBingHtml(html: string, limit: number): WebSearchResult[] {
  const results: WebSearchResult[] = [];
  const blocks = html.matchAll(/<li class="b_algo"[\s\S]*?<\/li>/g);
  for (const match of blocks) {
    const block = match[0];
    const titleRaw = block.match(/<h2[^>]*>([\s\S]*?)<\/h2>/)?.[1] ?? '';
    const snippetRaw =
      block.match(/<div class="b_caption"[\s\S]*?<p[^>]*>([\s\S]*?)<\/p>/)?.[1] ??
      block.match(/<p[^>]*>([\s\S]*?)<\/p>/)?.[1] ??
      '';
    const title = decodeHtmlText(titleRaw);
    const snippet = decodeHtmlText(snippetRaw);
    if (title || snippet) {
      results.push({ title: title.slice(0, 80), snippet: snippet.slice(0, 180) });
      if (results.length >= limit) break;
    }
  }
  return results;
}

export function parseDuckDuckGoHtml(html: string, limit: number): WebSearchResult[] {
  const titles = [...html.matchAll(/class="result__a"[^>]*>([\s\S]*?)<\/a>/g)].map((m) =>
    decodeHtmlText(m[1]),
  );
  const snippets = [...html.matchAll(/class="result__snippet"[^>]*>([\s\S]*?)<\/(?:a|div)>/g)].map(
    (m) => decodeHtmlText(m[1]),
  );
  const results: WebSearchResult[] = [];
  for (let i = 0; i < Math.min(titles.length, limit); i++) {
    const title = titles[i] ?? '';
    const snippet = snippets[i] ?? '';
    if (title || snippet) {
      results.push({ title: title.slice(0, 80), snippet: snippet.slice(0, 180) });
    }
  }
  return results;
}

/**
 * Built-in zero-key, zero-cache live Chinese web search:
 * 1. Bing CN (`cn.bing.com`) primary (~300ms)
 * 2. DuckDuckGo HTML (`html.duckduckgo.com`) automatic fallback
 * Always fetches fresh real-time results with no query caching.
 */
export async function searchWebLive(query: string, limit = 4): Promise<WebSearchResult[]> {
  const clean = query.trim().slice(0, 100);
  if (!clean) return [];

  // Primary: Bing CN
  try {
    const res = await fetch(`https://cn.bing.com/search?q=${encodeURIComponent(clean)}`, {
      headers: REQUEST_HEADERS,
      signal: AbortSignal.timeout(5500),
    });
    if (res.ok) {
      const html = await res.text();
      const parsed = parseBingHtml(html, limit);
      if (parsed.length > 0) return parsed;
    }
  } catch {
    // Fall through to DuckDuckGo
  }

  // Fallback: DuckDuckGo HTML
  try {
    const res = await fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(clean)}`, {
      headers: REQUEST_HEADERS,
      signal: AbortSignal.timeout(6000),
    });
    if (res.ok) {
      const html = await res.text();
      return parseDuckDuckGoHtml(html, limit);
    }
  } catch {
    // Graceful empty return; resident reacts naturally to bad phone signal
  }

  return [];
}
