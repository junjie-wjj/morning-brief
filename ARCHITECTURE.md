# ARCHITECTURE.md — `morning-brief` 系统架构与模块手册

> 本文档为 [AGENTS.md](AGENTS.md) 的配套架构参考手册，说明 5 阶段管线、模块职责、信源分类与常见故障排查。

---

## 1. 总体架构（纯静态零成本 + 双模式运行）

```mermaid
flowchart TD
    CFG["sources.json<br/>信源 / 硬黑名单 / 产品 / 固定搜索"] --> B["brief.mjs（5 阶段编排入口）"]
    B --> S1["阶段 1：lib/fetchers.mjs<br/>并发抓取 + 统一 isCleanItem 门禁 + 产品单仓单版"]
    S1 --> S2["阶段 2：lib/shards.mjs + lib/fetch-utils.mjs<br/>增量跳过 + 14 天冷却 + preRankAndCap (上限 35)"]
    S2 --> S3["阶段 3：lib/enrich.mjs<br/>主力优先翻译 + AI 语义反垃圾总闸门 (score=1 丢弃) + 二分拆批自愈"]
    S3 --> S4["阶段 4：lib/dedup.mjs<br/>0ms 同标题/词袋合并 + LLM 跨源事件去重（含大厂官博）"]
    S4 --> S5["阶段 5：lib/points.mjs + lib/weekly.mjs + lib/shards.mjs<br/>Top 3 精简版 || 周报点评 → 存量扫垃圾 → JSON 分片 & RSS"]
    S5 --> DS["GitHub data-store 分支（30 天滚动分片）"]
    DS --> WEB["GitHub Pages 静态前端（web-shell 0 秒复用）"]
    S5 --> LOC["本地版 local-server.mjs（local-data/ + 零跨域实时精读）"]
```

---

## 2. 核心目录与模块职责

| 路径 | 职责边界 |
|---|---|
| `sources.json` | 唯一数据配置源：时间窗（`windowDays: 1.5`、`productDays: 3`）、每日送审上限（`maxNewForLlm: 35`）、硬黑名单 `defaultBlockKeywords`、13 信源、13 产品与 4 个固定搜索词。 |
| `brief.mjs` | 管线总编排入口（仅串联 5 个阶段与 CLI 入口，不含抓取器/翻译/精简实现）。 |
| `lib/fetchers.mjs` | 全部信源抓取器（RSS / Anthropic Sitemap / HN Algolia / GitHub 飙升榜 / HF Papers / GitHub Releases / 双语搜索 / OpenRouter 监控 / 产品追踪）+ 统一 `isCleanItem` 与 `shouldSweepHistoricItem`。 |
| `lib/enrich.mjs` | 批量 AI 加工（每批 15 条、主力优先不轮询备胎、45s 请求超时、失败自动二分拆批重试）+ AI 语义反垃圾总闸门规则。 |
| `lib/points.mjs` | 高分条目原文正文抓取（`lib/article.mjs`）与 Single-Pass 精简版生成（默认 `POINTS_MAX_ITEMS=0` 关闭云端预生成以省 Token，按需在网页端实时精读）。 |
| `lib/ai-protocol.mjs` + `.d.mts` | 前后端共享四大协议（OpenAI Chat / Responses / Gemini / Anthropic）与研报级精读提示词/容错解析。 |
| `lib/llm.mjs` | 后端跨供应商容灾链解析（优先 `LLM_ENDPOINTS_JSON`，兼容旧 `LLM_API_KEY` 兜底）+ 5 分钟端点熔断器。 |
| `lib/dedup.mjs` | 跨源与聚合源（HN）0ms 标题/词袋预合并 + LLM 跨源事件去重校验。 |
| `lib/blocklist.mjs` | 屏蔽词丢弃、分类分数门槛（研究进展 < 4 丢弃）、低分入库拦截（`score <= 1` 丢弃）。 |
| `lib/shards.mjs` | 历史分片合并、`defaultBlockKeywords` + 谓词存量自动清扫、14 天抓取成功率统计、`seenIndex` 冷却索引。 |
| `lib/weekly.mjs` | AI 趋势周报统计、点评提示词与中文精选 RSS 2.0 渲染。 |
| `web/` | Next.js 16 纯静态前端：默认「📑 精报（Top 25）」与「📰 卡片（必读 → 产品追踪 → 分类）」双视图、4 块研报级精读抽屉、多供应商独立浏览器档案。 |
| `scripts/local-server.mjs` | 本地一键启动版网关（SSRF / CSRF / DNS Rebinding 防护 + 即时抓取 + 本地实时精读）。 |

---

## 3. 信源可靠性分级与漏斗参数

- **高稳标准源（官方 RSS / Atom / 公开 JSON API）**：OpenAI、Google AI、Google DeepMind、Hugging Face（博客 + 每日热文）、TechCrunch AI、The Verge AI、MIT TR AI、Simon Willison（带 `\b` 词边界）、量子位、GitHub Releases Atom / Search API、HN Algolia API、OpenRouter API。
- **弱 SLA 辅助源（单源异常自动隔离）**：Anthropic Sitemap + HTML 回退（已剔除非文章栏目页）、Google News RSS 搜索（已屏蔽搬运站并限制 `when:2d`）。
- **两层反垃圾漏斗**：
  1. **抓取期（0 Token）**：`isCleanItem` 拦截 NSFW 刷星仓库、电车广告、卖课、SEO 农场、Datasette、无 `\b` 误匹配、Anthropic 栏目壳；
  2. **AI 加工期（搭翻译顺风车）**：大模型对军事/政治/国会听证/职场吐槽/品牌软文/人物鸡汤统一判 `score: 1`，入库闸门直接丢弃并冷却 14 天。

---

## 4. 常见故障快速排查

| 现象 | 第一排查点 |
|---|---|
| 页面出现大量「待 AI 分类（原始抓取）」 | 检查 GitHub Actions `brief.mjs` 日志：是否主力 Key 额度耗尽 / 429，确认 `lib/enrich.mjs` 未被改成备胎轮询且二分重试生效。 |
| 推送新规则后网页仍有旧垃圾 | `git push` 默认 `scrape=false`（复用 `data-store`），需等下次定时或在 Actions 手动触发 `daily-brief`；新版 `mergeIntoShards` 即使不勾 `reset_history` 也会自动扫掉命中垃圾词的旧存量。 |
| `daily.yml` 报「触发防缩水熔断」 | 检查 `site-data/manifest.json` 的 `blocklistDeleted`：若为主动大扫除导致的条目下降，工作流会自动扣除 `blocklistDeleted`；若非主动清理，则是信源大面积故障触发了保护。 |
| 浏览器端实时精读报 CORS / 报错 | 确认目标中转站或免费源是否支持浏览器直连；无 CORS 支持的网关建议走本地一键版 `local-server.mjs`（本机零跨域代理）。 |
