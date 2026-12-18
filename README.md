# 信息早餐 · morning-brief

> **一份每天早上 7 点自动生成的个人 AI 资讯早餐** —— 纯 GitHub 静态分片 + 浏览器 Local-First 架构：**打开即用（0 注册、秒开、万人共享 0 成本）**，自己 Fork 部署也只需 **1 个免费 `LLM_API_KEY`、2 分钟搞定**。

[![daily pipeline](https://github.com/junjie-wjj/morning-brief/actions/workflows/daily.yml/badge.svg)](https://github.com/junjie-wjj/morning-brief/actions/workflows/daily.yml)
[![ci](https://github.com/junjie-wjj/morning-brief/actions/workflows/ci.yml/badge.svg)](https://github.com/junjie-wjj/morning-brief/actions/workflows/ci.yml)
![License](https://img.shields.io/badge/license-MIT-green)

**在线直接体验（免登录、全功能）**：https://junjie-wjj.github.io/morning-brief/

| 首页 · 今日必读与个性化分组 | 历史页 · 本地毫秒级搜索与高亮 |
|---|---|
| ![首页](docs/screenshots/01-home.png) | ![搜索](docs/screenshots/02-archive-search.png) |

| 设置 · 系统眼中的你（偏好画像） | 移动端 / PWA |
|---|---|
| ![画像](docs/screenshots/03-settings-insights.png) | ![移动端](docs/screenshots/04-mobile.png) |

## 它解决什么问题

AI 资讯每天几百条，散落在 HN、官方博客、GitHub、Hugging Face 与媒体里。这个项目把「刷信息流」变成「读一份 3 分钟的早餐」：

- **直接打开就能用**：共享每日 07:00 自动生成的 AI 精选池；你的已读、稍后读、👍/👎 实时重排、屏蔽词与偏好画像全部保存在**你自己的浏览器本地**，0ms 响应、彼此物理隔离、绝不互相干扰；
- **2 分钟极简自部署**：想要自定义新闻源或按自己口味次日全网扩搜？只需 **Fork + 填 1 个 `LLM_API_KEY` + 开 GitHub Pages**，彻底告别多云平台与部署积分焦虑；
- **跨设备同步（可选）**：设置页支持一键 JSON 导入导出，或绑定**你自己的私有 GitHub Gist** 实现手机/电脑点对点双向同步，不经过任何中间服务器。

## 功能一览

**内容管线**：6 类固定信息源（官方博客/HN/GitHub/HF/社区/中文媒体）+ 12 个主流 AI 产品第一手追踪 + 4 个固定关注方向（免费额度/榜单/MCP·插件·技能/价格）+ OpenRouter 免费模型跨天 diff + 反馈驱动偏好搜索 · 增量跳过已加工旧闻 · LLM 中文标题/摘要/兴趣分 · 多源去重 · Top 3 高分「原文精简版」

**极速阅读体验**：首屏仅 1 个 ~6 KB（gzip）静态分片 + `<head>` 并行预加载 + Stale-While-Revalidate Service Worker（二次打开 0ms 秒出并后台静默刷新） · 今日必读 + 本地实时个性化分组 · 已读/稍后读/一键已读 · 历史按月懒加载 + 毫秒级全文高亮搜索 · 屏蔽词 · 偏好画像可视化 · PWA 安装到手机主屏

**工程与质量**：123 个自动化单元测试 · CI 门禁（测试 + TypeScript + ESLint + 静态构建） · Docker 一键自托管镜像 · 完整踩坑与架构演进日志

## 架构（纯 GitHub 极简零成本闭环）

```mermaid
flowchart LR
  subgraph 每日管线["GitHub Actions · 每天 07:00（北京时间）"]
    P[data-store 孤儿分支<br/>历史分片 & 35天 seen-index] --> B
    G0[可选：站长私有 Gist<br/>反馈偏好 & 抓取设置] -.-> B
    A[固定源 / 12产品并发 / 固定搜索 / OpenRouter] --> B[增量 LLM 加工<br/>仅新链接调 AI · 降 85% 额度]
    B --> C{三道入库闸门<br/>屏蔽词/分类门槛/低分}
    C --> D[多源去重 & Top3 精简版]
    D --> S[静态分片输出<br/>latest.json ~6KB · 按月分片]
  end
  S --> P
  S --> W[Next.js 16 静态导出<br/>GitHub Pages CDN]
  W -->|0算力 / 万人并发 / SW 0ms秒开| U[📱 任意访客浏览器<br/>Local-First 全功能隔离]
  U -. 可选点对点同步 5KB .-> G0
```

**成本**：全链路 **0 元**，仅依赖 **GitHub（公开仓库 Actions + Pages + 可选 Gist 免费）** + **智谱 GLM-Flash（免费档，429 自动降级备用模型）**，彻底不依赖任何收费或限积分动态主机与云数据库。

## 技术亮点

- **从动态 SSR 到「静态分片 + Local-First」的架构减法**：将 1 天只写 1 次的只读新闻（实测仅 **5.7 KB gzip**）与每人 <5 KB 的私有状态彻底解耦——首页体积减少 **95%+**，消除 3 秒 SSR TTFB，并同时化解“多用户爆额度”与“自部署门槛高”的双重死锁。
- **每日管线增量复用 + 真中断**：基于 35 天 `seen-index` 跳过抓取窗口内 ~68% 已加工旧闻；精简版聚焦 Top 3「今日必读」；12 产品 4 并发抓取；`AbortController` 超时立即中断底层请求不再污染免费档 RPM。
- **LLM 防御性工程**：链接哈希短键绑定防弱模型序号错位；去重加「禁止同源 + 标题词元亲和度」双防线；分段无损抽取 + 二次压缩数字/风险并集保底；提示词注入防护。
- **双设备离线合并 + 快照防失忆**：本地状态按条目时间戳无损合并；反馈记录自带 `tag / product / source` 快照，移除条目后偏好画像依然准确。
- **完整的工程演进日志**：[PROGRESS.md](PROGRESS.md) 记录了每个版本的真实数据、事故复盘与取舍决策。

## 自部署（两种方式，均只需 1 个 `LLM_API_KEY`）

### 方式一：GitHub 免费云端全自动（推荐，2 分钟）

1. 点击右上角 **Fork** 复制本仓库到你自己的账号；
2. 进入你仓库的 **Settings → Secrets and variables → Actions**，新增 **1 个** Secret：`LLM_API_KEY`（去[智谱开放平台](https://open.bigmodel.cn)免费申请，或填 DeepSeek 等 OpenAI 兼容 Key）；
3. 进入仓库 **Settings → Pages**，将 **Source** 改为 **GitHub Actions**；
4. 进入 **Actions → `daily-brief` → Run workflow** 手动触发首期 —— 约 2 分钟后，访问 `https://<你的用户名>.github.io/morning-brief/` 即可使用，此后每天早上 7 点自动更新。

> 可选进阶：想要跨设备同步并让点赞驱动次日偏好搜索？在网站「设置 → 数据备份与跨设备同步」绑定私有 Gist，再将 `GIST_TOKEN` 与 `GIST_ID` 配进仓库 Secrets 即可。

### 方式二：Docker 一键自托管（VPS / NAS / 本地电脑）

```bash
git clone https://github.com/junjie-wjj/morning-brief.git
cd morning-brief
cp .env.example .env   # 填入你的 LLM_API_KEY
docker compose up -d   # 启动后访问 http://localhost:3000，内置每天 07:00 自动抓取
```

### 本地开发与测试

```bash
node --test lib/*.test.mjs web/lib/*.test.mjs   # 运行全部 123 个单元测试
node brief.mjs                                  # 手动跑一次抓取并输出静态分片
cd web && npm ci && npm run dev                 # 启动本地预览 http://localhost:3000
```

环境变量清单见 [.env.example](.env.example)。

## 项目结构

```
brief.mjs              # 每日增量管线：并发抓取 → 增量跳过 → LLM 加工 → 闸门 → 去重 → 静态分片
lib/                   # 管线纯逻辑（分片/去重/偏好/闸门/OpenRouter/正文抽取/Gist转换）+ 单测
scripts/               # Gist 偏好拉取 · Docker 一键入口 · 旧 Turso 一次性迁移工具
web/                   # Next.js 16 静态导出前端（Tailwind v4 + Local-First + SWR Service Worker）
  app/                 #   首页 / 历史 / 稍后读 / 设置与画像 / Gist 同步组件 / PWA
  lib/                 #   类型 / 分片缓存客户端 / 本地状态存储 / 客户端筛选排序与合并 + 单测
.github/workflows/     # daily（每日增量出刊 & 自动构建 Pages）/ ci（自动化测试与构建门禁）
Dockerfile             # 单容器一键自托管镜像（内置静态服务 + 每日定时抓取）
PROGRESS.md            # 完整工程日志：决策、事故、架构重构与量化对比
```

## License

[MIT](LICENSE) —— 可自由查看、运行、修改与二次部署。
