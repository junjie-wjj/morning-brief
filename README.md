# 信息早餐 · morning-brief (`v2.0.9`)

> **一份每天早上自动生成的 AI 资讯早餐** —— 纯 GitHub 静态分片 + 浏览器 Local-First + 约 2 MB 免构建本地一键启动包：**网页打开即用（0 注册、秒开、万人共享 0 成本）**；想要完全掌控自己的 AI 供应商、自定义抓取时间和本机零跨域实时精读，直接下载 Release 压缩包双击 `一键启动.bat`（或 2 分钟 Fork 云端自部署）！

[![daily pipeline](https://github.com/junjie-wjj/morning-brief/actions/workflows/daily.yml/badge.svg)](https://github.com/junjie-wjj/morning-brief/actions/workflows/daily.yml)
[![ci](https://github.com/junjie-wjj/morning-brief/actions/workflows/ci.yml/badge.svg)](https://github.com/junjie-wjj/morning-brief/actions/workflows/ci.yml)
![License](https://img.shields.io/badge/license-MIT-green)

- **在线直接体验（免登录、全功能）**：https://junjie-wjj.github.io/morning-brief/
- **AI 趋势周报**：https://junjie-wjj.github.io/morning-brief/weekly/
- **中文精选 RSS 2.0 订阅源**：`https://junjie-wjj.github.io/morning-brief/data/feed.xml`
- **本地免构建一键安装包**：[GitHub Releases 最新版](https://github.com/junjie-wjj/morning-brief/releases/latest)

| 首页 · 每日精报（Top 25 目录 + 导出高清长图） | 卡片视图 · 今日必读 + 大厂产品追踪前置 |
|---|---|
| ![每日精报](docs/screenshots/01-home-digest.png) | ![卡片与产品追踪](docs/screenshots/02-cards-products.png) |

| AI 趋势周报 · 本周洞察与分布 | 移动端 / PWA（窄屏每日精报） |
|---|---|
| ![AI 趋势周报](docs/screenshots/03-weekly.png) | ![移动端](docs/screenshots/04-mobile.png) |

---

## 核心能力一览（`v2.0.9`）

### 1. 满绿黄金信源 + 双层反垃圾漏斗（告别水文与打地鼠）
- **13 大一手高稳信源（`sources.json`）**：`OpenAI 官方`、`Google AI 官方`、`Google DeepMind 官方`、`Anthropic 官方（Sitemap + HTML 双通道）`、`Hugging Face 官博 & Daily Papers`、`Hacker News AI 高热流`、`GitHub AI 飙升新项目`、`TechCrunch AI`、`The Verge AI`、`MIT 科技评论 AI`、`Simon Willison（带 \b 词边界）`、`量子位`，外加 **13 个主流 AI 产品第一手追踪**（OpenAI / Claude / Gemini / xAI Grok / DeepSeek / Qwen / 智谱 GLM / Kimi / MiniMax / Meta Llama / Ollama / OpenCode / Cursor，单仓库每日只留最新 1 个正式版）。
- **双层反垃圾总闸门**：
  - **第 1 层（0 Token 硬黑名单，全源统一出口门禁）**：先过滤 NSFW 刷星仓库、电车广告、卖课软文、SEO 假对比农场、目录页壳再按热度排序截断，并自动清扫历史存量垃圾；
  - **第 2 层（AI 语义总闸门，搭翻译顺风车 0 额外请求）**：军事/政治冲突、国会听证、反垄断、职场吐槽、品牌文化软文、人物鸡汤在翻译打分时直接判 `score: 1` 丢弃并冷却 14 天。
- **36 小时滚动今日窗 + 跨源去重**：每日最多送审 `35` 条精选候选，0ms 同标题/词袋合并 + LLM 跨源事件去重（纳入大厂官博），首页日均稳在 **20～28 条高纯度干货**；底部内置「信源健康状态栏」与近 14 天真实抓取成功率。

### 2. 前后端统一 4 大标准协议 + 多供应商容灾与自愈
- **统一协议核心（`lib/ai-protocol.mjs`）**：完整支持 **OpenAI Chat (`/chat/completions`)**、**OpenAI Responses (`/responses`)**、**Google Gemini (`/v1beta`)**、**Anthropic (`/messages`)** 四大协议与 9 大供应商预设（DeepSeek / OpenRouter / 硅基流动 / 智谱 / Gemini / Anthropic / Kimi / 本地 Ollama / 自定义中转站），深度兼容 `<think>` 推理模型与 7 大标准分类（含「开源工具」）。
- **单 Secret 管 N 套容灾（`LLM_ENDPOINTS_JSON`）**：在网页设置页测通多个供应商后可**一键打包导出为云端 Secret**，每个供应商在浏览器内独立记忆各自 Key 切换不串台；同时向后兼容 `LLM_API_KEY` 末尾兜底。
- **主力优先 + 端点熔断 + 失败二分自愈**：绝不拿备胎轮询拖慢主力，单次请求 45s 超时、5 分钟坏点熔断；若单批翻译遇限流或单条风控失败自动二分拆小批重试（`15 → 7+8`），消灭「待 AI 分类」；云端默认 0 篇预生成精简版省 68% Token（日均约 ¥0.01–0.02），搭配 `web-shell` 动静分离 0 秒跳过前端编译，全程约 **40～60 秒**完成。

### 3. 杂志级阅读体验 + 0 Token 导出 + 无死角删除撤销
- **双视图秒切 + 0 Token 中/双语/英切换**：默认 **「📑 每日精报」**（Top 25 分色目录 + 副摘要，20 秒一屏扫完），一键切 **「📰 卡片」**（`今日必读` → `产品追踪`前置 → 各分类双列网格），支持护眼暖暗色模式。
- **0 Token 导出全家桶**：每日精报支持 **「🖼️ 一键导出 1080p 高清日报长图（PNG）」** 与 **「📋 一键复制日报」**；稍后读支持 **「📋 复制 Markdown」** 与 **「⬇ 下载 .md」**（含已看过的精读要点），直接存入 Obsidian / Notion / 飞书。
- **研报级 4 块「⚡ AI 实时精读」**：侧滑抽屉按「一句话核心结论 / 编号核心事实要点 / 关键数字与规格 / 局限与注意」4 块清晰呈现，本地缓存下次 0ms 秒开。
- **全界面删除 + 4.5 秒全局撤销**：精报、卡片、抽屉支持单条移除，历史页支持 **「🗑️ 删除当天 / 全天」** 且实时扣减月份/日期胶囊计数，所有删除均弹出 4.5 秒撤销条并兼容私有 Gist 跨设备 LWW 墓碑同步。

---

## 3 种使用方式

### 方式一：直接打开在线版（0 秒上手，免费）
直接访问 https://junjie-wjj.github.io/morning-brief/ ，你的已读、稍后读、👍/👎 实时排序、屏蔽词、删除记录与个人精读 Key 全部隔离保存在你自己浏览器本地，互不干扰；支持导出 JSON 或绑定私有 GitHub Gist 跨设备同步。

### 方式二：Windows / macOS 免构建本地一键启动包（推荐个人长期使用，~2 MB）
无需 `git clone`、无需 `npm install`、无需编译前端：
1. 在右侧 **Releases** 下载最新版 `morning-brief-local.zip` 并解压（需电脑已装 Node.js 20+）；
2. Windows 直接双击 **`一键启动.bat`**（macOS / Linux 运行 `./start.sh`）；
3. 首次运行弹出 1 分钟中文向导：选供应商 → 粘贴 Key → 2 秒自动测速连通 → 设定时抓取时间；
4. 自动分配空闲端口（默认 `3789`，冲突顺延 `3789–3810`）并自动打开浏览器！
5. **本地版专属**：首页带 **`🔄 立即抓取更新`** 现抓现看、设置页直接改本地北京时间定时（支持多时段，100% 准点不排队）、本机零跨域 **`⚡ AI 实时精读`**。

### 方式三：GitHub Fork 免费云端全自动（2 分钟）或 Docker 一键自托管
- **GitHub Fork**：点击右上角 **Fork** → 在仓库 **Settings → Secrets → Actions** 添加 `LLM_ENDPOINTS_JSON`（可在网页设置页测通后一键导出粘贴）或 `LLM_API_KEY` → **Settings → Pages** 选 **GitHub Actions** → 手动跑一次 `daily-brief` 即可每日自动出刊。
- **Docker 一键部署**：
  ```bash
  git clone https://github.com/junjie-wjj/morning-brief.git
  cd morning-brief
  cp .env.example .env   # 填入 LLM_PROVIDER 与 LLM_API_KEY
  docker compose up -d   # 访问 http://localhost:3789
  ```

---

## 本地开发与工程规范

```bash
npm ci && npm --prefix web ci       # 安装管线与前端依赖
npm test                            # 运行全部 149 个自动化单元测试
node brief.mjs                      # 手动跑一次 5 阶段抓取与加工
node scripts/build-release-zip.mjs  # 构建 dist/morning-brief-local.zip
```

- 工程宪法与协作红线见 [AGENTS.md](AGENTS.md)，5 阶段架构与模块边界见 [ARCHITECTURE.md](ARCHITECTURE.md)；
- 完整环境变量说明见 [.env.example](.env.example)，版本演进记录见 [PROGRESS.md](PROGRESS.md)。

## 项目结构

```text
AGENTS.md / ARCHITECTURE.md  # 工程宪法（AI 自动读取）与 5 阶段架构参考手册
sources.json                 # 单一信源、硬黑名单、13 产品与固定搜索配置
brief.mjs                    # 5 阶段纯管线编排入口
lib/                         # 模块化纯逻辑引擎（含 149 个单元测试）
  fetchers.mjs               #   全源抓取器 + 统一 isCleanItem 门禁 + 产品单仓单版
  enrich.mjs                 #   主力优先翻译 + AI 语义反垃圾总闸门 + 失败二分自愈
  points.mjs                 #   高分条目原文正文抽取与 Single-Pass 精简版
  ai-protocol.mjs (+ .d.mts) #   前后端共享 4 大标准协议 + 精读容错解析单一真相源
  llm.mjs / dedup.mjs / ...  #   端点熔断器 / 跨源去重 / 月度分片 / 周报与 RSS
scripts/                     # 本地服务（SSRF/CSRF/DNS Rebinding 防护）/ 向导 / Release 打包
一键启动.bat / start.sh       # Windows / macOS / Linux 双击一键启动脚本
web/                         # Next.js 16 纯静态前端（精报/卡片双视图、长图/MD 导出、暗色、SW）
.github/workflows/           # daily（07:00+09:30 出刊 & web-shell 复用）/ ci / release
Dockerfile                   # 单容器自托管镜像
```

## License

[MIT](LICENSE) —— 可自由查看、运行、修改与二次部署。
