// 「关注方向」与固定搜索词 / OpenRouter 监控的映射。
// 约定：
// - watchTopics 为 null / undefined：视为「全部启用」（新用户默认状态）
// - watchTopics 为 []（用户显式取消勾选全部）：视为「全部关闭」
// - watchTopics 为非空数组：只跑勾中的那几个方向

export const WATCH_TOPICS = [
  '免费额度',
  '榜单动态',
  'MCP/插件/技能',
  '价格变动',
  'OpenRouter 免费模型',
];

export const ALL_WATCH_TOPICS = WATCH_TOPICS;

/** 按用户的关注方向过滤固定搜索词；null/undefined 等于全选，[] 等于全关 */
export function filterFixedTerms(terms, watchTopics) {
  if (!Array.isArray(watchTopics)) return terms;
  if (watchTopics.length === 0) return [];
  const allow = new Set(watchTopics);
  return terms.filter((t) => allow.has(t.label));
}

/** 是否启用 OpenRouter 免费模型监控；null/undefined 等于开启，[] 等于关闭 */
export function watchOpenRouter(watchTopics) {
  if (!Array.isArray(watchTopics)) return true;
  if (watchTopics.length === 0) return false;
  return watchTopics.includes('OpenRouter 免费模型');
}
