// 一次性历史脏数据清洗脚本：
// 用 normalizeTag 归并所有历史月分片里的脏分类（如「工具生态」「AI 编程工具动态」等），
// 并重新生成干净的 manifest.json（去除重复官方源）与 latest.json。
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { mergeIntoShards } from '../lib/shards.mjs';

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

const out = mergeIntoShards({
  prevShards,
  newItems: [],
  issue: prevLatest.issue ?? null,
  generatedAt: prevLatest.generatedAt ?? new Date().toISOString(),
  activeModel: prevLatest.activeModel ?? null,
  deduped: false,
  preferenceTerms: prevLatest.preferenceTerms ?? [],
  prevPipelineState: prevState,
  sourceHealth: prevLatest.sourceHealth ?? null,
});

mkdirSync(issuesDir, { recursive: true });
writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(out.manifest));
writeFileSync(path.join(dir, 'latest.json'), JSON.stringify(out.latest));
writeFileSync(path.join(dir, 'seen-index.json'), JSON.stringify(out.seenIndex));
writeFileSync(path.join(dir, 'pipeline-state.json'), JSON.stringify(out.pipelineState, null, 2));
for (const [month, list] of out.monthlyShards.entries()) {
  writeFileSync(path.join(issuesDir, `${month}.json`), JSON.stringify(list));
}

console.log(`✓ 历史脏数据清洗完成（${dir}）`);
console.log(`  总可见条目：${out.manifest.totalItems} 条 / 分类（${out.manifest.filterOptions.tags.length}）：${out.manifest.filterOptions.tags.join('、')}`);
console.log(`  资讯来源（${out.manifest.filterOptions.sources.length}）：${out.manifest.filterOptions.sources.join('、')}`);
