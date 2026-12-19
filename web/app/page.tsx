"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  applyLocalTranslation,
  isBelowMinScore,
  isHomeFiltered,
  itemStatusOf,
  passesClientFilters,
  pickMustRead,
  sortByRank,
} from "@/lib/client-filters";
import { fetchLatest, getCachedLatest } from "@/lib/data-client";
import { translateBatchWithAi } from "@/lib/deep-read";
import { groupOrderFor } from "@/lib/grouping";
import { DEFAULT_SETTINGS, type BriefItem, type HomeViewMode, type LatestPayload, type TitleLang } from "@/lib/types";
import { useAppStore } from "./providers";
import DailyDigestView from "./components/DailyDigestView";
import ItemCard from "./components/ItemCard";
import LocalRefreshBar from "./components/LocalRefreshBar";
import MarkAllReadButton from "./components/MarkAllReadButton";
import SourceHealthBar from "./components/SourceHealthBar";
import Loading from "./loading";
import {
  IconChevronDown,
  IconCpu,
  IconSliders,
  IconSparkles,
  IconSun,
} from "./components/Icons";

const BEIJING_HOUR = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Shanghai",
  hour: "numeric",
  hourCycle: "h23",
});

function greeting() {
  const h = Number(BEIJING_HOUR.format(new Date()));
  if (h < 5) return "夜深了";
  if (h < 11) return "早上好";
  if (h < 14) return "中午好";
  if (h < 18) return "下午好";
  return "晚上好";
}

function formatIssueWithWeekday(issue: string | null): string {
  if (!issue) return "全部条目";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(issue)) return `${issue} 刊`;
  const dt = new Date(`${issue}T08:00:00+08:00`);
  const wd = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"][dt.getDay()] ?? "";
  return `${issue.replace(/-/g, " · ")} ${wd}`;
}

function formatUpdatedFreshness(iso: string | undefined, hydrated: boolean): string {
  if (!iso || !hydrated) return "";
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const mins = Math.max(0, Math.floor((Date.now() - t) / 60_000));
  if (mins < 5) return "刚刚更新";
  if (mins < 60) return `${mins} 分钟前更新`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} 小时前更新`;
  return "";
}

const PRODUCT_PRIORITY = [
  "OpenAI / Codex",
  "Claude",
  "Gemini",
  "DeepSeek",
  "Qwen",
  "Kimi",
  "MiniMax",
  "xAI / Grok",
  "智谱 GLM",
  "Meta / Llama",
  "Cursor",
  "Ollama",
  "OpenCode",
];

function productRankOf(name: string): number {
  const idx = PRODUCT_PRIORITY.indexOf(name);
  return idx >= 0 ? idx : PRODUCT_PRIORITY.length + 1;
}

export default function Home() {
  const {
    hydrated,
    state,
    filterCtx,
    dataVersion,
    localMode,
    browserAiConfig,
    localTranslations,
    mergeLocalTranslations,
    saveSettings,
  } = useAppStore();
  const [payload, setPayload] = useState<LatestPayload | null>(() => getCachedLatest());
  const [error, setError] = useState("");
  const [translating, setTranslating] = useState(false);
  const [translateMsg, setTranslateMsg] = useState("");

  useEffect(() => {
    let active = true;
    fetchLatest(dataVersion > 0)
      .then((data) => {
        if (active) {
          setPayload(data);
          setError("");
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "加载失败");
      });
    return () => {
      active = false;
    };
  }, [dataVersion]);

  const { settings } = state;

  const view = useMemo(() => {
    // 统一先叠加本地补译（zh/summary/tag/score），补译后立即可重新分组、出分数徽章并进入「今日必读」
    const items = (payload?.items ?? [])
      .filter((it) => !it.dupOf)
      .map((it) => applyLocalTranslation(it, localTranslations[it.link]));
    const rawNews = items.filter((it) => !it.product);
    const zhNewsCount = rawNews.filter((it) => Boolean(it.zh)).length;
    const aiDegraded = rawNews.length > 0 && (zhNewsCount / rawNews.length < 0.5);

    const productAll = items.filter((it) => it.product).filter((it) => passesClientFilters(it, filterCtx));
    const productItems = productAll.filter((it) => !isBelowMinScore(it, settings));
    const productLowScore = productAll.filter((it) => isBelowMinScore(it, settings));
    const newsItems = rawNews.filter((it) => passesClientFilters(it, filterCtx));

    const newsVisible = sortByRank(newsItems.filter((it) => !isBelowMinScore(it, settings)), filterCtx);
    const lowScore = sortByRank(
      [...newsItems.filter((it) => isBelowMinScore(it, settings)), ...productLowScore],
      filterCtx,
    );

    const must = pickMustRead(newsVisible, productItems, filterCtx, 3);
    const mustLinks = new Set(must.map((it) => it.link));
    const UNTAGGED_LABEL = "待 AI 分类（原始抓取）";
    const groupKeyOf = (it: BriefItem) => it.tag ?? (it.zh ? "其他" : UNTAGGED_LABEL);
    const orderedTags = [...groupOrderFor(newsVisible), UNTAGGED_LABEL];
    const groups = [...new Set(orderedTags)]
      .map((tag) => ({
        tag,
        list: newsVisible.filter((it) => !mustLinks.has(it.link) && groupKeyOf(it) === tag),
      }))
      .filter((g) => g.list.length > 0);

    const productGroups = [...new Set(productItems.map((it) => it.product!))]
      .map((name) => {
        const list = productItems
          .filter((it) => it.product === name && !mustLinks.has(it.link))
          .sort((a, b) => ((b.score ?? 0) - (a.score ?? 0)) || ((b.date ?? "") > (a.date ?? "") ? 1 : -1))
          .slice(0, 3);
        const maxScore = list.reduce((m, it) => Math.max(m, it.score ?? 0), 0);
        return { name, list, maxScore };
      })
      .filter((g) => g.list.length > 0)
      .sort(
        (a, b) =>
          (b.maxScore >= 4 ? 1 : 0) - (a.maxScore >= 4 ? 1 : 0) ||
          productRankOf(a.name) - productRankOf(b.name) ||
          b.maxScore - a.maxScore ||
          ((b.list[0]?.date ?? "") > (a.list[0]?.date ?? "") ? 1 : -1),
      );

    const visibleProducts = productGroups.flatMap((g) => g.list);
    const mainItems = [...must, ...groups.flatMap((g) => g.list), ...visibleProducts];
    const displayed = [...mainItems, ...lowScore];
    const unreadLinks = mainItems
      .filter((it) => itemStatusOf(it.link, state.status) === "unread")
      .map((it) => it.link);

    return { items, rawNews, zhNewsCount, aiDegraded, productGroups, must, groups, lowScore, mainItems, displayed, unreadLinks };
  }, [payload, filterCtx, settings, state.status, localTranslations]);

  if (!payload && !error) return <Loading />;

  if (error && !payload) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <LocalRefreshBar />
        <div className="rounded-2xl border border-amber-200 bg-white p-6 text-sm shadow-soft">
          <p className="font-serif text-lg font-semibold text-ink">
            {localMode ? "正在准备你的第一期本地 AI 早餐" : "暂时无法加载今日简报"}
          </p>
          <p className="mt-1.5 text-xs leading-5 text-muted">
            {localMode
              ? "首次冷启动时后台正在为你抓取第一期资讯（约需 30–90 秒），进度见上方提示条，完成后本页将自动刷新；也可随时点击上方「立即抓取更新」。"
              : error}
          </p>
        </div>
      </div>
    );
  }

  const latestIssue = payload?.issue ?? null;
  const filtered = isHomeFiltered(settings);
  const titleLang = settings.titleLang ?? "zh";
  const homeView: HomeViewMode = settings.homeView === "cards" ? "cards" : "digest";
  const updatedFreshness = formatUpdatedFreshness(payload?.generatedAt, hydrated);
  const card = (it: BriefItem) => <ItemCard key={it.link} item={it} />;

  async function handleTranslateDegraded() {
    setTranslating(true);
    setTranslateMsg("");
    let savedCount = 0;
    try {
      const batch = await translateBatchWithAi(
        view.rawNews,
        browserAiConfig,
        localMode,
        localTranslations,
        (partial) => {
          savedCount += Object.keys(partial).length;
          mergeLocalTranslations(partial);
        },
      );
      const count = Object.keys(batch).length;
      if (!count) {
        setTranslateMsg("未能返回有效翻译结果，请检查模型配置或额度。");
      } else {
        setTranslateMsg(`✅ 已成功补译并重新分类 ${count} 条资讯（已缓存在本地浏览器）！`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "补译失败";
      if (msg === "NEEDS_KEY") {
        setTranslateMsg("请先到「设置 → AI 模型与高级」填入你自己的免费 AI Key（或使用本地版）。");
      } else if (savedCount > 0) {
        setTranslateMsg(`已保存前 ${savedCount} 条补译，后续批次中断：${msg}`);
      } else {
        setTranslateMsg(msg);
      }
    } finally {
      setTranslating(false);
    }
  }

  return (
    <div className="min-w-0">
      {/* 精简版晨报 Hero：首屏不冗余占位，手机打开第一眼即可看到今日必读 */}
      <section className="animate-rise rounded-3xl border border-amber-200/60 bg-gradient-to-b from-white via-white to-amber-50/45 px-5 py-4 shadow-soft sm:px-7 sm:py-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.18em] text-amber-700">
              <IconSun className="h-3.5 w-3.5" />
              <span>{formatIssueWithWeekday(latestIssue)}</span>
              {updatedFreshness ? (
                <span className="font-normal tracking-normal text-muted">· {updatedFreshness}</span>
              ) : null}
            </p>
            <h1 className="mt-1 font-serif text-2xl font-semibold tracking-tight text-ink sm:text-[1.85rem]">
              {greeting()}，这是今天的 AI 早餐。
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
            {/* 一键切换「📑 精报目录（一屏速览）」与「📰 完整卡片」 */}
            <div className="inline-flex overflow-hidden rounded-full border border-line bg-white" role="group" aria-label="视图模式">
              {(
                [
                  { id: "digest", label: "📑 精报" },
                  { id: "cards", label: "📰 卡片" },
                ] as { id: HomeViewMode; label: string }[]
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => saveSettings({ ...settings, homeView: opt.id })}
                  className={`px-2.5 py-1 text-[11px] font-medium transition-colors ${
                    homeView === opt.id ? "bg-ink text-white" : "text-muted hover:text-ink"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            {/* 0 Token 秒切中/双/英标题语言 */}
            <div className="inline-flex overflow-hidden rounded-full border border-line bg-white" role="group" aria-label="标题语言">
              {(
                [
                  { id: "zh", label: "中" },
                  { id: "bilingual", label: "双语" },
                  { id: "en", label: "EN" },
                ] as { id: TitleLang; label: string }[]
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => saveSettings({ ...settings, titleLang: opt.id })}
                  title="切换标题显示语言（0 Token、即时切换）"
                  className={`px-2 py-1 text-[11px] font-medium transition-colors ${
                    titleLang === opt.id ? "bg-ink text-white" : "text-muted hover:text-ink"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <span className="rounded-full border border-line bg-white px-2.5 py-1">
              共 {view.mainItems.length} 条
            </span>
            {view.unreadLinks.length > 0 ? (
              <>
                <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-amber-800">
                  {view.unreadLinks.length} 条未读
                </span>
                <MarkAllReadButton
                  links={view.unreadLinks}
                  scopeLabel={latestIssue ? `${latestIssue} 期` : "当前页面"}
                  label="今日看完"
                />
              </>
            ) : null}
            {filtered ? (
              <Link
                href="/settings"
                className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-1 text-amber-800 hover:bg-amber-100"
              >
                <IconSliders className="h-3.5 w-3.5" />
                已自定义筛选
              </Link>
            ) : null}
          </div>
        </div>
      </section>

      {/* 本地一键启动模式专属：随时手动立即抓取 + 实时进度 */}
      <LocalRefreshBar />

      {/* AI 加工降级提示横幅：杜绝「必读消失 + 满屏英文却一声不吭」，支持一键用个人 AI 补译本期 */}
      {view.aiDegraded ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300/80 bg-amber-50/80 px-4 py-3 text-xs leading-5 text-amber-900">
          <div className="min-w-0 flex-1">
            <p className="font-medium">
              ℹ 本期部分资讯暂未完成中文加工（{view.zhNewsCount}/{view.rawNews.length} 条有摘要）
            </p>
            <p className="mt-0.5 text-amber-800">
              公站免费 AI 档位偶发限流，系统已降级展示原始抓取（09:30 补检会自动尝试补齐）；你也可以点右侧按钮用自己的 AI 一键补译并重分类（缓存在本地）。
            </p>
          </div>
          <button
            type="button"
            disabled={translating}
            onClick={handleTranslateDegraded}
            className="shrink-0 rounded-full bg-ink px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-stone-700 disabled:opacity-60"
          >
            {translating ? "正在分批补译与分类…" : "✨ 用我的 AI 一键补译本期"}
          </button>
        </div>
      ) : null}

      {translateMsg ? (
        <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-2 text-xs text-amber-900">
          <span>{translateMsg}</span>
          <button
            type="button"
            onClick={() => setTranslateMsg("")}
            className="shrink-0 text-muted hover:text-ink"
          >
            关闭
          </button>
        </div>
      ) : null}

      {view.items.length === 0 ? (
        <p className="mt-6 text-sm text-muted">
          还没有简报数据。请运行 <code className="rounded bg-paper-deep px-1.5 py-0.5">node brief.mjs</code> 生成数据分片。
        </p>
      ) : view.displayed.length === 0 ? (
        /* 全部读完或筛选过严时的友好空态（消灭大白屏） */
        <div className="mt-8 rounded-3xl border border-dashed border-line bg-white/75 px-6 py-12 text-center shadow-soft">
          <IconSun className="mx-auto h-9 w-9 text-amber-500" />
          <p className="mt-3 font-serif text-lg font-semibold text-ink">
            {settings.unreadOnly ? "今天的早餐全部看完啦" : "当前筛选条件下暂无匹配条目"}
          </p>
          <p className="mt-1 text-xs text-muted">
            {settings.unreadOnly
              ? "你开启了「只显示未读」，本期新闻已全部处理完毕；可以去历史页翻看往期或关闭只看未读。"
              : "你设置的兴趣分下限、分类、屏蔽词或隐藏点踩过滤掉了本期全部条目。"}
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            {settings.unreadOnly ? (
              <button
                type="button"
                onClick={() => saveSettings({ ...settings, unreadOnly: false })}
                className="rounded-full bg-ink px-4 py-1.5 text-xs font-medium text-white hover:bg-stone-700"
              >
                显示今日全部条目
              </button>
            ) : (
              <button
                type="button"
                onClick={() => saveSettings(DEFAULT_SETTINGS)}
                className="rounded-full bg-ink px-4 py-1.5 text-xs font-medium text-white hover:bg-stone-700"
              >
                恢复默认筛选
              </button>
            )}
            <Link
              href="/archive"
              className="rounded-full border border-line bg-white px-4 py-1.5 text-xs text-ink-soft hover:border-amber-300"
            >
              去历史页逛逛
            </Link>
          </div>
        </div>
      ) : null}

      {homeView === "digest" ? (
        <DailyDigestView
          issue={latestIssue}
          must={view.must}
          groups={view.groups}
          productGroups={view.productGroups}
          onSwitchCards={() => saveSettings({ ...settings, homeView: "cards" })}
        />
      ) : (
        <>
          {view.must.length > 0 && (
            <section className="mt-7">
              <header className="flex items-end justify-between">
                <div className="flex items-center gap-2">
                  <IconSparkles className="h-4 w-4 text-amber-600" />
                  <h2 className="font-serif text-xl font-semibold tracking-tight text-ink">今日必读</h2>
                </div>
                <span className="text-[11px] text-muted">按兴趣分与你的本地反馈实时排序</span>
              </header>
              <div className="mt-3.5 grid auto-rows-min grid-cols-1 gap-4 md:grid-cols-3">
                {view.must.map((it, i) => (
                  <ItemCard key={it.link} item={it} rank={i + 1} variant="featured" />
                ))}
              </div>
            </section>
          )}

          {view.productGroups.length > 0 && (
            <section className="mt-8">
              <header className="flex items-end justify-between border-b border-line pb-2.5">
                <div className="flex items-center gap-2">
                  <IconCpu className="h-4 w-4 text-indigo-600" />
                  <h2 className="font-serif text-xl font-semibold tracking-tight text-ink">产品追踪</h2>
                </div>
                <span className="text-[11px] text-muted">{view.productGroups.length} 个产品 · 第一手发布优先</span>
              </header>
              <div
                className={`mt-4 grid auto-rows-min grid-cols-1 gap-4 ${
                  view.productGroups.length === 1
                    ? "sm:grid-cols-1"
                    : view.productGroups.length === 2
                      ? "sm:grid-cols-2"
                      : "sm:grid-cols-2 lg:grid-cols-3"
                }`}
              >
                {view.productGroups.map((g) => (
                  <div key={g.name} className="min-w-0 rounded-2xl border border-line bg-white p-4 shadow-soft">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold tracking-tight text-ink">{g.name}</h3>
                      <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-medium text-indigo-700">
                        {g.list.length} 更新
                      </span>
                    </div>
                    <div className="mt-1 divide-y divide-line/60">
                      {g.list.slice(0, 3).map((it) => (
                        <ItemCard key={it.link} item={it} variant="compact" />
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {view.groups.map((g) => (
            <section key={g.tag} className="mt-10">
              <header className="flex items-end justify-between border-b border-line pb-2.5">
                <h2 className="font-serif text-xl font-semibold tracking-tight text-ink">{g.tag}</h2>
                <span className="text-[11px] text-muted">{g.list.length} 条</span>
              </header>
              {/* 桌面宽屏双列排布，控制单行中文长度，提升阅读舒适度 */}
              <div className="mt-4 grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-2">
                {g.list.map(card)}
              </div>
            </section>
          ))}
        </>
      )}

      {view.lowScore.length > 0 && (
        <details className="group mt-10 rounded-2xl border border-line bg-white/60">
          <summary className="flex cursor-pointer select-none items-center justify-between px-5 py-4 text-sm text-muted hover:text-ink">
            <span>
              已按兴趣分过滤 <span className="font-semibold text-ink">{view.lowScore.length}</span> 条低分条目
            </span>
            <IconChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" />
          </summary>
          <div className="grid min-w-0 grid-cols-1 gap-4 px-5 pb-5 lg:grid-cols-2">
            {view.lowScore.map(card)}
          </div>
        </details>
      )}

      <SourceHealthBar items={payload?.sourceHealth} />
    </div>
  );
}
