// 一次性历史迁移脚本：把既有 Turso 云库（或本地 web/data/brief.db）中的全部历史条目、
// 阅读状态、反馈与设置导出为新架构所需的静态分片（docs/data/）+ 个人状态文件（user-state.json）。
//
// 用法（仓库根目录）：
//   node scripts/migrate-turso-to-shards.mjs --local             # 从本地 web/data/brief.db 迁移
//   node scripts/migrate-turso-to-shards.mjs                     # 从云端 Turso 迁移（读 web/.env.cloud 或环境变量）
//   node scripts/migrate-turso-to-shards.mjs --out docs/data     # 自定义分片输出目录
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mergeIntoShards } from '../lib/shards.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const local = args.includes('--local');
const outIdx = args.indexOf('--out');
const outDir = outIdx >= 0 ? path.resolve(root, args[outIdx + 1]) : path.join(root, 'docs', 'data');
const stateOutIdx = args.indexOf('--state-out');
const stateOutFile = stateOutIdx >= 0
  ? path.resolve(root, args[stateOutIdx + 1])
  : path.join(root, 'web', 'data', 'migrated-user-state.json');

// 读取 web/.env.local 或 web/.env.cloud
const envFile = path.join(root, 'web', local ? '.env.local' : '.env.cloud');
try {
  for (const line of readFileSync(envFile, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
} catch {}

// 动态加载 @libsql/client（来自 web/node_modules，迁移完成后不再是生产强依赖）
const clientEntry = pathToFileURL(path.join(root, 'web', 'node_modules', '@libsql', 'client', 'lib-esm', 'node.js')).href;
const { createClient } = await import(clientEntry);

const defaultLocal = `file:${path.join(root, 'web', 'data', 'brief.db').replace(/\\/g, '/')}`;
const url = local ? defaultLocal : (process.env.LIBSQL_URL ?? defaultLocal);
const db = createClient({ url, authToken: local ? undefined : process.env.LIBSQL_AUTH_TOKEN });

const [itemsRs, settingsRs, feedbackRs] = await Promise.all([
  db.execute('SELECT * FROM items'),
  db.execute('SELECT * FROM settings').catch(() => ({ rows: [] })),
  db.execute('SELECT * FROM feedback').catch(() => ({ rows: [] })),
]);

const items = itemsRs.rows.map((r) => {
  let related = null;
  if (typeof r.related === 'string' && r.related) {
    try { related = JSON.parse(r.related); } catch { related = null; }
  }
  return {
    link: String(r.link),
    date: r.date ? String(r.date) : null,
    source: String(r.source),
    title: String(r.title),
    product: r.product ? String(r.product) : null,
    issue: r.issue ? String(r.issue) : null,
    zh: r.zh_title ? String(r.zh_title) : null,
    summary: r.summary ? String(r.summary) : null,
    tag: r.tag ? String(r.tag) : null,
    score: r.score !== null && r.score !== undefined ? Number(r.score) : null,
    points: r.points ? String(r.points) : null,
    pointsReason: r.points_reason ? String(r.points_reason) : null,
    bodyChars: r.body_chars !== null && r.body_chars !== undefined ? Number(r.body_chars) : null,
    bodyVia: r.body_via ? String(r.body_via) : null,
    dupOf: r.dup_of ? String(r.dup_of) : null,
    related,
  };
});

let openrouterFree = [];
let savedFilters = {};
for (const r of settingsRs.rows) {
  if (r.key === 'openrouter_free') {
    try { openrouterFree = JSON.parse(String(r.value)); } catch {}
  } else if (r.key === 'filters') {
    try { savedFilters = JSON.parse(String(r.value)); } catch {}
  }
}

const out = mergeIntoShards({
  prevShards: new Map(),
  newItems: items,
  generatedAt: new Date().toISOString(),
  deduped: true,
  openrouterFree,
});

mkdirSync(path.join(outDir, 'issues'), { recursive: true });
writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(out.manifest));
writeFileSync(path.join(outDir, 'latest.json'), JSON.stringify(out.latest));
writeFileSync(path.join(outDir, 'seen-index.json'), JSON.stringify(out.seenIndex));
writeFileSync(path.join(outDir, 'pipeline-state.json'), JSON.stringify(out.pipelineState, null, 2));
for (const [month, list] of out.monthlyShards.entries()) {
  writeFileSync(path.join(outDir, 'issues', `${month}.json`), JSON.stringify(list));
}

// 组装个人 UserState（可直接在新版设置页一键导入，或上传到私有 Gist）
const itemByLink = new Map(items.map((it) => [it.link, it]));
const status = {};
for (const r of itemsRs.rows) {
  if (r.status === 'read' || r.status === 'later') {
    status[String(r.link)] = String(r.status);
  }
}
const feedback = {};
for (const r of feedbackRs.rows) {
  const link = String(r.link);
  const verdict = String(r.verdict);
  if (verdict !== 'up' && verdict !== 'down') continue;
  const it = itemByLink.get(link);
  feedback[link] = {
    verdict,
    updatedAt: r.updated_at ? String(r.updated_at) : new Date().toISOString(),
    tag: (r.tag ? String(r.tag) : it?.tag) ?? null,
    product: (r.product ? String(r.product) : it?.product) ?? null,
    source: (r.source ? String(r.source) : it?.source) ?? null,
  };
}
const userState = {
  version: 1,
  updatedAt: new Date().toISOString(),
  status,
  feedback,
  deleted: [],
  settings: {
    minScore: 3,
    tags: null,
    sources: null,
    unreadOnly: false,
    products: null,
    blockedKeywords: [],
    hideDownvoted: true,
    blockMode: 'hide',
    dropLowScore: false,
    watchTopics: null,
    ...savedFilters,
  },
};

mkdirSync(path.dirname(stateOutFile), { recursive: true });
writeFileSync(stateOutFile, JSON.stringify(userState, null, 2));

console.log(`✓ 迁移完成（来源：${local ? '本地 SQLite' : '云端 Turso'}）`);
console.log(`  分片目录：${outDir}（共 ${out.manifest.totalItems} 条可见条目 / ${out.manifest.months.length} 个月分片 / 最新期 ${out.manifest.latestIssue}）`);
console.log(`  个人状态：${stateOutFile}（已读/稍后读 ${Object.keys(status).length} 条 / 反馈 ${Object.keys(feedback).length} 条）`);
