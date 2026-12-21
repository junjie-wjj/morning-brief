// 阶段 5：高分条目 Top 3 原文精简版（Readability 正文抽取 → Single-Pass 单次并发直出）

import { fetchArticleBody, trimBoilerplate } from './article.mjs';
import { SYSTEM_EDITOR } from './enrich.mjs';
import { buildExtractPrompt, formatPoints, mergeExtracts } from './extract.mjs';
import { VENDOR_BLOG_SOURCE_RE } from './fetchers.mjs';
import { parseLlmJson } from './llm.mjs';

export async function buildPoints(item, {
  chatFn,
  signal,
  singlePassChars = 12_000,
  requestTimeoutMs = 45_000,
} = {}) {
  const art = await fetchArticleBody(item.link);
  if (!art.body) return { points: '', bodyChars: 0, bodyVia: null, bodyReason: art.reason };

  const body = trimBoilerplate(art.body);
  const clipped = body.slice(0, singlePassChars);
  if (signal?.aborted) throw (signal.reason ?? new Error('已超时中止'));

  const content = await chatFn([
    { role: 'system', content: SYSTEM_EDITOR },
    { role: 'user', content: buildExtractPrompt(clipped, { index: 1, total: 1, title: item.title }) },
  ], { signal, maxTokens: 3072, timeoutMs: requestTimeoutMs });
  const merged = mergeExtracts([parseLlmJson(content)]);
  return {
    points: formatPoints(merged),
    bodyChars: body.length,
    bodyVia: art.via,
    bodyReason: body.length > singlePassChars ? `已提炼前 ${singlePassChars} 字核心正文` : null,
  };
}

/** 对本期高分条目（含大厂官博）并发提炼 Top N 原文精简版 */
export async function buildAllPoints(items, {
  chatFn,
  withTimeout,
  pipelineDeadline = Infinity,
  reusedPoints = new Map(),
  minScore = 4,
  maxItems = 3,
  concurrency = 3,
  deadlineMs = 6 * 60_000,
  itemTimeoutMs = 90_000,
  singlePassChars = 12_000,
  requestTimeoutMs = 45_000,
} = {}) {
  const out = new Map(reusedPoints);
  const eligible = (it) => !it.dupOf
    && (!it.product || VENDOR_BLOG_SOURCE_RE.test(String(it.source ?? '')))
    && (it.en?.score ?? 0) >= minScore
    && !out.has(it.link);

  const targets = (items ?? [])
    .filter(eligible)
    .sort((a, b) => ((b.en?.score ?? 0) - (a.en?.score ?? 0)) || ((b.date?.getTime?.() ?? 0) - (a.date?.getTime?.() ?? 0)))
    .slice(0, maxItems);

  if (!targets.length) {
    if (reusedPoints.size) console.log(`\n原文精简版：直接复用历史 ${reusedPoints.size} 条，本次无需新增抓取`);
    return out;
  }

  console.log(`\n原文精简版：对 ${targets.length} 条高分新条目（score ≥ ${minScore}，复用 ${reusedPoints.size} 条）抓正文并提炼要点…`);
  let done = 0;
  let failed = 0;
  const deadline = Math.min(Date.now() + deadlineMs, pipelineDeadline);

  for (let i = 0; i < targets.length; i += concurrency) {
    if (Date.now() > deadline) {
      console.warn(`⚠ 原文精简版达到 ${Math.round(deadlineMs / 60_000)} 分钟上限，剩余 ${targets.length - i} 条本次跳过`);
      break;
    }
    const batch = targets.slice(i, i + concurrency);
    const results = await Promise.allSettled(
      batch.map((it) => withTimeout(
        (sig) => buildPoints(it, { chatFn, signal: sig, singlePassChars, requestTimeoutMs }),
        itemTimeoutMs,
        '单条精简版',
      )),
    );
    results.forEach((r, k) => {
      const it = batch[k];
      if (r.status === 'fulfilled') {
        out.set(it.link, r.value);
        if (r.value.points) done++; else failed++;
      } else {
        failed++;
        out.set(it.link, { points: '', bodyChars: 0, bodyVia: null, bodyReason: r.reason?.message ?? '未知错误' });
      }
    });
  }

  console.log(`✓ 原文精简版：新增 ${done}/${targets.length} 条成功${reusedPoints.size ? `（另复用 ${reusedPoints.size} 条）` : ''}${failed ? `，${failed} 条失败` : ''}`);
  return out;
}
