# 信息早餐 · morning-brief (V2)

> **一份每天早上自动生成的个人 AI 资讯早餐** —— 纯 GitHub 静态分片 + 浏览器 Local-First + 1.88 MB 免构建本地一键启动包：**网页打开即用（0 注册、秒开、万人共享 0 成本）**；想要完全掌控自己的 AI 供应商、自定义抓取时间和实时精读，直接下载压缩包双击 `一键启动.bat`（或 2 分钟 Fork 云端自部署）！

[![daily pipeline](https://github.com/junjie-wjj/morning-brief/actions/workflows/daily.yml/badge.svg)](https://github.com/junjie-wjj/morning-brief/actions/workflows/daily.yml)
[![ci](https://github.com/junjie-wjj/morning-brief/actions/workflows/ci.yml/badge.svg)](https://github.com/junjie-wjj/morning-brief/actions/workflows/ci.yml)
![License](https://img.shields.io/badge/license-MIT-green)

- **在线直接体验（免登录、全功能）**：https://junjie-wjj.github.io/morning-brief/
- **AI 趋势周报**：https://junjie-wjj.github.io/morning-brief/weekly/
- **中文精选 RSS 2.0 订阅源**：`https://junjie-wjj.github.io/morning-brief/data/feed.xml`

| 首页 · 今日必读与个性化分组 | 历史页 · 本地毫秒级搜索与高亮 |
|---|---|
| ![首页](docs/screenshots/01-home.png) | ![搜索](docs/screenshots/02-archive-search.png) |

| 设置 · 系统眼中的你（偏好画像） | 移动端 / PWA |
|---|---|
| ![画像](docs/screenshots/03-settings-insights.png) | ![移动端](docs/screenshots/04-mobile.png) |

## V2 核心能力一览

### 1. 95–99% 高可靠全源抓取 + 0 成本前置漏斗
- **声明式信源注册表（`sources.json`）**：覆盖 13 大主流信源（Anthropic Sitemap + OpenAI + DeepMind + Hugging Face 官方博客 + **HF Daily Papers** + **Hacker News 20 词高热流** + **Reddit JSON/RSS 双通道** + TechCrunch + Simon Willison + 量子位 + **机器之心** + **V2EX AI**）与 12 个主流 AI 产品第一手追踪（支持 Codex 预发布回退、智谱 `THUDM`/`zai-org` 双组织）。
- **Mozilla Readability 正文抽取 + 3 次指数退避重试 + `GITHUB_TOKEN` 自动鉴权**：Firefox 阅读模式同款正文净化，512 KB 体积硬上限与 `Content-Type` 白名单，防止 PDF/大文件撑爆内存。
- **可选 Tavily 免费精准搜索（1,000 次/月）+ 自定义追踪主题**：设置页自由添加 `Grok`、`ComfyUI`、`Sora` 等个人专属关键词，中英文双语拆分查询，不再漏抓。
- **Stage 1.5 零成本初筛漏斗 + 信源健康金丝雀**：每日最多保送前 60 条高价值新增候选进入 AI 加工；首页底部内置「信源健康状态栏」，连续 3 天 0 条的失效源自动标红预警。

### 2. 8 大 AI 供应商一键切换 + 跨供应商防断供容灾
- **内置 8 大预设**：`DeepSeek`、`OpenRouter`、`硅基流动 SiliconFlow`、`智谱 GLM`、`Google Gemini`、`Kimi / Moonshot`、`本地 Ollama`、`自定义 OpenAI 兼容接口`。
- **跨供应商双保险降级链**：主模型遇到 429 限流或故障时自动无缝切到 `LLM_FALLBACK_*` 备用供应商；深度兼容 `<think>` 推理模型输出；严格归并 6 大标准分类（杜绝脏标签）。
- **09:30 智能补检闹钟 + 防缩水数据保护**：07:00 成功则 09:30 在 5 秒内自动跳过不耗额度，失败/降级则自动补跑；`data-store` 保留 30 天滚动版本历史，条目异常骤降超过 20% 自动熔断保护。

### 3. 五大阅读体验升级 + ⚡ AI 实时精读
- **侧滑精读抽屉 + 按需「⚡ AI 实时精读」**：不再撑开跳动卡片、划选复制绝不误收起；未预生成精简版的任意文章都可一键实时抓取原文并提炼要点（本地版走本机零跨域引擎，公开站支持填入个人免费 Key 浏览器直连），结果自动缓存本地下次 0ms 秒开。
- **AI 趋势周报（`/weekly`）+ 中文精选 RSS（`feed.xml`）**：自动汇总近 7 期热点、分类分布、产品更新脉搏与 Top 10 精选必读，一键复制 RSS 链接接入 Follow / Reeder / Inoreader。
- **护眼暖暗色模式**：顶部一键切换「纸感亮色 / 护眼暖暗色」，零闪烁、清晨与夜间阅读不刺眼。
- **全面优化的 4 页交互**：紧凑首页 + 双栏网格、历史页按月切换标签 + 全历史跨月并行搜索、稍后读「全部标为已读并清空」、设置页 3 标签 0ms 即时自动保存 + 一键恢复已移除条目。

## 3 种使用方式（从 0 门槛到完全私有掌控）

### 方式一：直接打开在线版（0 秒上手，免费）
直接访问 https://junjie-wjj.github.io/morning-brief/ ，你的已读、稍后读、👍/👎 实时排序、屏蔽词与偏好画像全部保存在自己浏览器本地，互不干扰；支持在「设置 → 高级与同步」导出 JSON 或绑定自己的私有 GitHub Gist 跨设备同步。

### 方式二：Windows / macOS 免构建本地一键启动包（推荐个人长期使用，~1.9 MB）
无需 `git clone`、无需 `npm install`、无需编译前端：
1. 在本仓库右侧 **Releases** 下载 `morning-brief-local.zip` 并解压（需电脑已装 Node.js 20+）；
2. Windows 直接双击 **`一键启动.bat`**（macOS / Linux 运行 `./start.sh`）；
3. 首次运行自动弹出 1 分钟中文向导：选 AI 供应商 → 粘贴 Key → 2 秒自动测速连通 → 设定时抓取时间；
4. 自动分配空闲端口（默认 `3789`，冲突自动顺延 `3789–3810`）并自动打开浏览器！
5. **本地版专属**：首页带 **`🔄 立即抓取更新`** 按钮现抓现看、网页设置页直接改每日自动抓取时间、任意文章零跨域本机 **`⚡ AI 实时精读`**。

### 方式三：GitHub Fork 免费云端全自动（2 分钟）或 Docker 一键自托管
- **GitHub Fork**：点击右上角 **Fork** → 在仓库 **Settings → Secrets → Actions** 添加 `LLM_API_KEY`（可选 `LLM_PROVIDER`、`LLM_FALLBACK_*`、`TAVILY_API_KEY`）→ **Settings → Pages** 选 **GitHub Actions** → 手动跑一次 `daily-brief` 即可每天 07:00 自动出刊（09:30 自动补检）。
- **Docker 一键部署**：
  ```bash
  git clone https://github.com/junjie-wjj/morning-brief.git
  cd morning-brief
  cp .env.example .env   # 填入 LLM_PROVIDER 与 LLM_API_KEY
  docker compose up -d   # 访问 http://localhost:3789
  ```

## 本地开发与测试

```bash
npm ci && npm --prefix web ci   # 安装管线与前端依赖
npm test                        # 运行全部 145 个自动化单元测试
node brief.mjs                  # 手动跑一次全源抓取与加工
node scripts/build-release-zip.mjs  # 构建 dist/morning-brief-local.zip
```

完整环境变量说明见 [.env.example](.env.example)，所有架构演进与踩坑复盘见 [PROGRESS.md](PROGRESS.md)。

## 项目结构

```
sources.json           # 声明式信源与产品追踪注册表（支持 custom-sources.json 扩展）
brief.mjs              # V2 每日高可靠抓取、前置初筛、多供应商加工、周报与 RSS 管线
lib/                   # 纯逻辑引擎（多供应商 LLM / 重试解析 / Tavily / Readability / 分片 / 周报与 RSS）+ 单测
scripts/               # 本地一体化服务 / 交互向导 / 09:30 补检 / 脏数据清洗 / Release ZIP 打包
一键启动.bat / start.sh # Windows / macOS / Linux 双击一键启动脚本
web/                   # Next.js 16 静态导出前端（Tailwind v4 + 护眼暗色 + 侧滑实时精读 + SW v3）
  app/                 #   首页 / AI 周报 / 稍后读 / 历史 / 设置（3 标签自动保存）
  lib/                 #   分片客户端 / 本地存储 / 浏览器直连精读 / URL 安全校验 / 筛选排序 + 单测
.github/workflows/     # daily（07:00+09:30 出刊 & Pages 部署）/ ci（质量门禁）/ release（自动打包 ZIP）
Dockerfile             # 单容器自托管镜像（复用 scripts/local-server.mjs）
```

## License

[MIT](LICENSE) —— 可自由查看、运行、修改与二次部署。
