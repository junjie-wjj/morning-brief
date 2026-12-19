# AGENTS.md — `morning-brief` 工程宪法与协作约束

> 本文件供 AI 编程助手与协作者在每次会话自动读取并严格遵守。需要深入修改管线、协议或前端布局前，请同步查阅 [ARCHITECTURE.md](ARCHITECTURE.md)。

## 1. 项目定位与架构骨架
- **定位**：零成本、纯静态、多供应商 AI 每日简报（支持 GitHub Pages 公站 + 本地一键运行版 `local-server.mjs`）。
- **核心架构**：`sources.json`（单一信源配置）→ `brief.mjs`（5 阶段管线编排）→ `lib/*`（零副作用纯逻辑与模块）→ `docs/data` / `data-store`（JSON 月度分片）→ `web/`（纯静态 Next.js 16 前端）。

## 2. 目录与模块边界（禁止越界）
- `sources.json`：唯一信源、时间窗、硬黑名单、产品追踪与固定搜索配置文件。
- `lib/ai-protocol.mjs`（配 `lib/ai-protocol.d.mts`）：**前后端共享四协议单一真相源**（OpenAI Chat / OpenAI Responses / Gemini / Anthropic + 精读提示词与容错解析）。禁止在前端或 `scripts/` 中再造重复协议实现。
- `lib/fetchers.mjs`：所有信源抓取器 + 统一硬黑名单门禁（`isCleanItem` / `shouldSweepHistoricItem`）+ 产品追踪。
- `lib/enrich.mjs`：AI 批量翻译、打分、**AI 语义反垃圾总闸门**与失败二分拆批自愈引擎。
- `lib/points.mjs`：高分条目 Top 3 原文正文抓取与 Single-Pass 精简版提炼。
- `lib/dedup.mjs` / `lib/shards.mjs` / `lib/weekly.mjs` / `lib/blocklist.mjs` / `lib/llm.mjs`：各司其职的纯逻辑模块，必须保持可单元测试。
- `brief.mjs`：只负责 5 阶段主流程编排，不再塞入抓取器、翻译细节或精简版实现。
- `web/`：纯静态导出前端（无后端数据库依赖）；用户偏好/已读/精读 Key 存浏览器 `localStorage`（可选 GitHub Gist 同步）。

## 3. 四条不可违背的工程铁律
1. **单门禁原则**：任何新增或现有信源（含 RSS、HN、GitHub 飙升榜、搜索通道、产品追踪）都必须在截断 `max` 之前统一经过 `lib/fetchers.mjs` 的 `isCleanItem` 清洁门禁，绝不允许某单个抓取器漏接过滤。
2. **双层反垃圾原则**：
   - **第 1 层（0 Token 轻量硬黑名单）**：只拦 NSFW 刷星仓库、电车广告、卖课软文、SEO 假对比农场、`Datasette` 等零争议硬垃圾，正则过滤英文词必须带 `\b` 词边界（防止 `mount[ai]ns` 误匹配）。
   - **第 2 层（AI 语义总闸门）**：政治/军事冲突、国会听证、反垄断、职场抱怨吐槽、反 AI 抗议、品牌文化故事、人物鸡汤等语义噪音，统一由 `lib/enrich.mjs` 在翻译打分时强制判 `score: 1`，交由入库闸门直接丢弃并写入冷却表，**禁止靠无限追加黑名单词打地鼠**。
3. **LLM 优先级与自愈铁律**：
   - 严禁把末尾兜底备胎（如旧 `LLM_API_KEY` 免费档）拉来与主力（`LLM_ENDPOINTS_JSON`）做轮询分流；所有批次必须按 `LLM_CHAIN` 优先级顺序优先跑健康主力，仅在主力真实报错/熔断时才切下一个端点。
   - 单批翻译超时不得超过 45s/次请求；若单批因超时、截断或单条触发内容风控失败，必须自动二分拆小批重试（`15 → 7+8`），杜绝整批落入「待 AI 分类」。
4. **体积与安全红线**：
   - 新增或重构模块原则上单文件不超过 **400 行**；禁止留下未使用的死代码或退役脚本。
   - 永不提交 `.env`、`web/data/`、`web/public/data/`、`local-data/`、`dist/` 或任何真实 API Key。
   - 任何涉及本地服务或 URL 抓取的改动不得削弱 SSRF（含 IPv4-mapped IPv6）、CSRF 与 DNS Rebinding 防线。

## 4. 改后必跑的验收命令
在声称完成或提交代码前，必须按改动范围执行并确认全绿：
- **后端 / 管线 / 协议改动**：`npm test`（`node --test lib/*.test.mjs web/lib/*.test.mjs`，0 失败）
- **前端 `web/` 改动**：`cd web && npx tsc --noEmit` + 改动文件 `npx eslint <files>` + `NEXT_PUBLIC_BASE_PATH='/morning-brief' npm run build`
- **打包 / 本地模式改动**：`node scripts/build-release-zip.mjs` 并验证本地服务安全与核心接口（测试后清理 `dist/`）
- **提交规范**：更新 `PROGRESS.md`，使用清晰中文 commit message；CI 自动推送不触发重新抓取，需要重跑云端数据时由用户在 Actions 手动触发。
