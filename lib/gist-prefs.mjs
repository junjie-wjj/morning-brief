// 将前端同步到私有 GitHub Gist 的 UserState 转换为 brief.mjs 所需的 preferences 结构。
// 纯逻辑，零外部依赖，方便直接单测。

export const GIST_FILENAME = 'morning-brief-state.json';

/**
 * @param {object | null} state UserState（来自 Gist 的 morning-brief-state.json）
 * @returns {{ generatedAt: string, feedbackCount: number, products: Array, tags: Array, userSettings: object }}
 */
export function userStateToPreferences(state) {
  const s = state && typeof state === 'object' ? state : {};
  const fb = s.feedback && typeof s.feedback === 'object' ? s.feedback : {};

  const products = new Map();
  const tags = new Map();
  let feedbackCount = 0;

  const bump = (map, key, field) => {
    if (typeof key !== 'string' || !key.trim()) return;
    const k = key.trim();
    const cur = map.get(k) ?? { up: 0, down: 0 };
    cur[field] += 1;
    map.set(k, cur);
  };

  for (const entry of Object.values(fb)) {
    if (!entry || (entry.verdict !== 'up' && entry.verdict !== 'down')) continue;
    feedbackCount++;
    bump(products, entry.product, entry.verdict);
    bump(tags, entry.tag, entry.verdict);
  }

  const saved = s.settings && typeof s.settings === 'object' ? s.settings : {};
  const userSettings = {
    blockedKeywords: Array.isArray(saved.blockedKeywords)
      ? saved.blockedKeywords.map((k) => (typeof k === 'string' ? k.trim() : '')).filter(Boolean)
      : [],
    blockMode: saved.blockMode === 'drop' ? 'drop' : 'hide',
    dropLowScore: saved.dropLowScore === true,
    watchTopics: Array.isArray(saved.watchTopics) ? saved.watchTopics : null,
    customTopics: Array.isArray(saved.customTopics)
      ? saved.customTopics.map((k) => (typeof k === 'string' ? k.trim() : '')).filter(Boolean).slice(0, 10)
      : [],
  };

  return {
    generatedAt: new Date().toISOString(),
    feedbackCount,
    products: [...products.entries()].map(([name, v]) => ({ name, ...v })),
    tags: [...tags.entries()].map(([tag, v]) => ({ tag, ...v })),
    userSettings,
  };
}
