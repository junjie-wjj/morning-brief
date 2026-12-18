// 一次性历史脏数据清洗脚本：
// 用 normalizeTag 归并所有历史月分片里的脏分类，融合当前 sources.json 有效产品/信源，
// 并安全保留 prevPipelineState（不累加 zeroStreak）与 prevSeenIndex（不丢失 14 天低分冷却）。
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { mergeIntoShards } from '../lib/shards.mjs';
import { buildWeeklyDigest, renderRssFeed } from '../lib/weekly.mjs';

const dir = path.resolve(process.argv[2] ?? 'web/public/data');
const issuesDir = path.join(dir, 'issues');
if (!existsSync(issuesDir)) {
  console.error(`✗ 目录不存在：${issuesDir}`);
  process.exit(1);
}

const prevShards = new Map();
for (const f of readdirSync(issuesDir)) {
  if (!f.endsWith('.json')) continue;
  prevShards.set(f.slice(0, -5), JSON.parse(readFileSync(path.join(issuesDir, f), 'utf8')));
}

let prevState = {};
try { prevState = JSON.parse(readFileSync(path.join(dir, 'pipeline-state.json'), 'utf8')); } catch {}
let prevLatest = {};
try { prevLatest = JSON.parse(readFileSync(path.join(dir, 'latest.json'), 'utf8')); } catch {}
let prevSeenIndex = {};
try { prevSeenIndex = JSON.parse(readFileSync(path.join(dir, 'seen-index.json'), 'utf8')); } catch {}
let sourceCfg = null;
try { sourceCfg = JSON.parse(readFileSync(new URL('../sources.json', import.meta.url), 'utf8')); } catch {}

// sourceHealth 传 null 以原样保留上次健康快照，避免重复运行脚本累加 zeroStreak
const out = mergeIntoShards({
  prevShards,
  newItems: [],
  issue: prevLatest.issue ?? null,
  generatedAt: prevLatest.generatedAt ?? new Date().toISOString(),
  activeModel: prevLatest.activeModel ?? null,
  deduped: false,
  preferenceTerms: prevLatest.preferenceTerms ?? [],
  prevPipelineState: prevState,
  sourceHealth: null,
  prevSeenIndex,
  configuredFilterOptions: sourceCfg
    ? {
      products: (sourceCfg.products ?? []).map((p) => p.name),
      sources: (sourceCfg.sources ?? []).map((s) => s.name),
    }
    : null,
});

mkdirSync(issuesDir, { recursive: true });
writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(out.manifest));
writeFileSync(path.join(dir, 'latest.json'), JSON.stringify(out.latest));
writeFileSync(path.join(dir, 'seen-index.json'), JSON.stringify(out.seenIndex));
writeFileSync(path.join(dir, 'pipeline-state.json'), JSON.stringify(out.pipelineState, null, 2));
for (const [month, list] of out.monthlyShards.entries()) {
  writeFileSync(path.join(issuesDir, `${month}.json`), JSON.stringify(list));
}
const allMonthlyItems = [];
for (const list of out.monthlyShards.values()) allMonthlyItems.push(...list);
const weeklyJson = buildWeeklyDigest(allMonthlyItems, { generatedAt: out.manifest.generatedAt });
writeFileSync(path.join(dir, 'weekly.json'), JSON.stringify(weeklyJson));
const rssXml = renderRssFeed(allMonthlyItems, { generatedAt: out.manifest.generatedAt });
writeFileSync(path.join(dir, 'feed.xml'), rssXml, 'utf8');

console.log(`✓ 历史脏数据清洗完成（${dir}）`);
console.log(`  总可见条目：${out.manifest.totalItems} 条 / 分类（${out.manifest.filterOptions.tags.length}）：${out.manifest.filterOptions.tags.join('、')}`);
console.log(`  产品追踪（${out.manifest.filterOptions.products.length}）：${out.manifest.filterOptions.products.join('、')}`);
console.log(`  资讯来源（${out.manifest.filterOptions.sources.length}）：${out.manifest.filterOptions.sources.join('、')}`);
console.log(`  周报（${weeklyJson.weekRange.start}..${weeklyJson.weekRange.end}，${weeklyJson.highlights.length} 条精选）与 feed.xml 已同步生成`);
