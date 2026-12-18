// AI 加工批次的「键绑定」与「6 分类严格归并」纯逻辑：
// 1. 条目用不透明短键引用，防弱模型序号错位；
// 2. tag 严格归一到 6 个标准分类，彻底杜绝弱模型把打分提示词抄进 tag 污染设置页。

export const CANONICAL_TAGS = [
  '模型发布',
  '福利资源',
  '产品动态',
  '研究进展',
  '行业动态',
  '其他',
];

const CANONICAL_SET = new Set(CANONICAL_TAGS);

/**
 * 将模型输出（或历史脏数据）的任意分类严格归并到 6 个标准分类之一。
 * 真实案例：弱模型曾输出「工具生态」「AI 编程工具动态」「MCP、插件、技能与开源实用工具」「开源项目」。
 */
export function normalizeTag(rawTag) {
  const t = typeof rawTag === 'string' ? rawTag.trim() : '';
  if (!t) return '其他';
  if (CANONICAL_SET.has(t)) return t;
  if (/模型发布|新模型|模型更新|权重/.test(t)) return '模型发布';
  if (/福利|免费|额度|限免|价格|降价|token|api\s*动态/i.test(t)) return '福利资源';
  if (/产品|工具|编程|mcp|插件|技能|生态|开源项目|开源工具|agent/i.test(t)) return '产品动态';
  if (/研究|论文|学术|benchmark|榜单|评测/i.test(t)) return '研究进展';
  if (/行业|融资|收购|政策|商业|市场|公司/.test(t)) return '行业动态';
  return '其他';
}

/** 由链接生成 6 位不透明短键（同一批内稳定，跨批次也无碰撞风险地可用） */
export function itemKey(link) {
  let h = 0;
  for (let i = 0; i < link.length; i++) h = (h * 31 + link.charCodeAt(i)) >>> 0;
  return h.toString(36).padStart(6, '0').slice(-6);
}

/**
 * 把模型回显的 {"items":[{"k":"..","zh":"..","s":"..","tag":"..","score":n}]}
 * 绑定回 chunk 里的条目。规则：
 * - k 必须原样匹配某个条目的键，否则丢弃该条（宁缺勿错）
 * - zh 必须非空字符串；score 夹到 1-5；tag 强制归并到 6 标准分类
 * @returns {Map<string, {zh:string, summary:string, tag:string, score:number}>} link -> 字段
 */
export function applyEnrichResponse(parsed, chunk) {
  const byKey = new Map(chunk.map((it) => [itemKey(it.link), it]));
  const out = new Map();
  for (const e of parsed?.items ?? []) {
    const it = typeof e?.k === 'string' ? byKey.get(e.k) : undefined;
    if (!it) continue;
    if (typeof e.zh !== 'string' || !e.zh.trim()) continue;
    out.set(it.link, {
      zh: e.zh.trim(),
      summary: typeof e.s === 'string' ? e.s.trim() : '',
      tag: normalizeTag(e.tag),
      score: Math.max(1, Math.min(5, Math.round(Number(e.score)) || 1)),
    });
  }
  return out;
}
