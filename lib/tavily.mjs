// 可选 Tavily 免费联网搜索客户端（1,000 次/月免绑卡）：
// 直接返回真实直达原文 URL（彻底告别 Google News 加密跳转）与干净摘要。

export async function searchTavily(query, {
  apiKey = process.env.TAVILY_API_KEY,
  days = 7,
  maxResults = 4,
  fetchImpl = fetch,
} = {}) {
  const key = String(apiKey ?? '').trim();
  if (!key || !query) return [];

  const res = await fetchImpl('https://api.tavily.com/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      api_key: key,
      query,
      topic: 'news',
      days,
      max_results: maxResults,
      search_depth: 'basic',
      include_answer: false,
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`Tavily HTTP ${res.status}`);
  const data = await res.json();
  return (Array.isArray(data?.results) ? data.results : [])
    .filter((r) => r?.url && r?.title)
    .map((r) => {
      const date = r.published_date ? new Date(r.published_date) : new Date();
      return {
        title: String(r.title).trim(),
        link: String(r.url).trim(),
        date: Number.isNaN(date.getTime()) ? new Date() : date,
      };
    });
}
