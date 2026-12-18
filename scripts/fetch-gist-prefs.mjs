// 从站长私有 GitHub Gist 拉取个人偏好与反馈统计，写出 web/data/preferences.json 供 brief.mjs 消费。
// 若未配置 GIST_TOKEN 或 GIST_ID（例如普通 1-Key Fork 用户），静默跳过并以 0 退出，不影响每日简报。
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GIST_FILENAME, userStateToPreferences } from '../lib/gist-prefs.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

// 简易读取根目录 .env（零依赖）
try {
  for (const line of readFileSync(path.join(root, '.env'), 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
} catch {}

const token = process.env.GIST_TOKEN?.trim();
const gistId = process.env.GIST_ID?.trim();
const outFile = process.env.PREFERENCES_FILE
  ? path.resolve(root, process.env.PREFERENCES_FILE)
  : path.join(root, 'web', 'data', 'preferences.json');

if (!token || !gistId) {
  console.log('ℹ 未配置 GIST_TOKEN / GIST_ID，跳过私有偏好拉取（使用默认抓取与固定关注方向）');
  process.exit(0);
}

try {
  const res = await fetch(`https://api.github.com/gists/${encodeURIComponent(gistId)}`, {
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'User-Agent': 'morning-brief-pipeline',
    },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`GitHub Gist HTTP ${res.status}`);
  const gist = await res.json();
  const fileObj = gist.files?.[GIST_FILENAME];
  if (!fileObj) {
    console.log(`ℹ Gist ${gistId} 中尚未找到 ${GIST_FILENAME}，本次沿用默认设置`);
    process.exit(0);
  }
  let raw = fileObj.content ?? '';
  if (fileObj.truncated && fileObj.raw_url) {
    const r2 = await fetch(fileObj.raw_url, {
      headers: { Authorization: `Bearer ${token}`, 'User-Agent': 'morning-brief-pipeline' },
      signal: AbortSignal.timeout(15_000),
    });
    if (!r2.ok) throw new Error(`Gist raw HTTP ${r2.status}`);
    raw = await r2.text();
  }
  const state = JSON.parse(raw);
  const prefs = userStateToPreferences(state);
  mkdirSync(path.dirname(outFile), { recursive: true });
  writeFileSync(outFile, JSON.stringify(prefs, null, 2));
  console.log(`✓ 已从 Gist 拉取偏好：反馈 ${prefs.feedbackCount} 条 · 屏蔽词 ${prefs.userSettings.blockedKeywords.length} 个（${prefs.userSettings.blockMode}）`);
} catch (err) {
  console.warn(`⚠ 拉取 Gist 偏好失败（${err.message}），本次沿用默认设置`);
  process.exit(0);
}
