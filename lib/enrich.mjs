// 资讯加工结果绑定与 7 大标准分类强约束：
// 1. 通过条目链接哈希短键（k）精确回显绑定，彻底防弱模型编号错位；
// 2. 通过 normalizeTag 强制归并至 7 个标准分类（新增「开源工具」），杜绝弱模型自创脏标签污染设置页。

import { createHash } from 'node:crypto';

/** 7 大标准分类（全局唯一真源：管线、历史清洗脚本与前端设置页共用） */
export const CANONICAL_TAGS = [
  '模型发布',
  '产品动态',
  '开源工具',
  '研究进展',
  '福利资源',
  '行业动态',
  '其他',
];

const CANONICAL_SET = new Set(CANONICAL_TAGS);

/** 把弱模型可能输出的脏/近似分类严格归并到 7 大标准分类 */
export function normalizeTag(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return '其他';
  if (CANONICAL_SET.has(s)) return s;
  if (/福利|免费|额度|限免|降价|白嫖|价格|优惠/i.test(s)) return '福利资源';
  if (/工具|开源|MCP|插件|技能|skill|编程|框架|SDK|CLI|生态|代码/i.test(s)) return '开源工具';
  if (/模型|权重|基座|榜单|评测|benchmark/i.test(s)) return '模型发布';
  if (/研究|论文|paper|arxiv|架构|算法|训练/i.test(s)) return '研究进展';
  if (/产品|发布|更新|功能|应用|agent|助手/i.test(s)) return '产品动态';
  if (/行业|融资|收购|政策|监管|财报|人事|商业|市场|公司/i.test(s)) return '行业动态';
  return '其他';
}

/** 链接的短哈希键：6 位十六进制，足够区分几十条，对模型无歧义 */
export function itemKey(link) {
  return createHash('sha1').update(String(link)).digest('hex').slice(0, 6);
}

/**
 * 把 LLM 返回的 parsed（{ items: [...] } 或数组）按回显键（k）精确绑定到 chunk 条目链接。
 */
export function applyEnrichResponse(parsed, chunk) {
  const keyToLink = new Map((chunk ?? []).map((it) => [itemKey(it.link), it.link]));
  const map = new Map();
  const rows = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.items) ? parsed.items : []);

  for (const r of rows) {
    if (!r || typeof r !== 'object') continue;
    const link = keyToLink.get(String(r.k ?? '').trim());
    if (!link) continue;
    const zh = typeof r.zh === 'string' ? r.zh.trim() : '';
    if (!zh) continue;
    const rawScore = Number(r.score);
    const score = Number.isFinite(rawScore) ? Math.min(5, Math.max(1, Math.round(rawScore))) : 1;
    const tag = normalizeTag(r.tag);
    const summaryRaw = typeof r.s === 'string' ? r.s : (typeof r.summary === 'string' ? r.summary : '');
    map.set(link, {
      zh,
      summary: summaryRaw.trim(),
      tag,
      score,
    });
  }
  return map;
}
