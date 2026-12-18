// 09:30 自动补跑检测脚本：
// 检查 prev-data/latest.json，判断今天（北京时间）是否已经正常出刊且 AI 摘要健康。
// - 若今天已有完整中文加工（activeModel 非空且资讯中文率 ≥ 60%）：输出 need=false，5 秒跳过不花额度；
// - 若今天漏刊或遭遇限流降级为裸英文：输出 need=true，触发自动补跑！
import { readFileSync } from 'node:fs';
import path from 'node:path';

const prevDir = process.argv[2] ?? 'prev-data';
const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });

let need = true;
let reason = '尚无今日数据';

try {
  const latest = JSON.parse(readFileSync(path.join(prevDir, 'latest.json'), 'utf8'));
  if (latest?.issue === today) {
    const news = (latest.items ?? []).filter((it) => !it.product);
    const zhCount = news.filter((it) => it.zh).length;
    const ratio = news.length ? zhCount / news.length : 0;
    if (latest.activeModel && news.length >= 5 && ratio >= 0.6) {
      need = false;
      reason = `今日（${today}）已正常出刊（${latest.items.length} 条，中文率 ${Math.round(ratio * 100)}%，模型 ${latest.activeModel}），跳过补跑`;
    } else {
      reason = `今日（${today}）疑似 AI 降级（中文 ${zhCount}/${news.length}，activeModel=${latest.activeModel}），启动自动补跑`;
    }
  } else {
    reason = `最新期为 ${latest?.issue ?? '空'}，缺少今日（${today}）简报，启动自动补跑`;
  }
} catch {
  reason = `未找到 ${prevDir}/latest.json，启动抓取`;
}

console.log(`ℹ 补跑检测：${reason}`);
if (process.env.GITHUB_OUTPUT) {
  const { appendFileSync } = await import('node:fs');
  appendFileSync(process.env.GITHUB_OUTPUT, `need=${need ? 'true' : 'false'}\n`);
}
