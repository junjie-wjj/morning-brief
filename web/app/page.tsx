"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  isBelowMinScore,
  itemStatusOf,
  passesClientFilters,
  rankScore,
  sortByRank,
} from "@/lib/client-filters";
import { fetchLatest, getCachedLatest } from "@/lib/data-client";
import { groupOrderFor } from "@/lib/grouping";
import type { BriefItem, LatestPayload } from "@/lib/types";
import { useAppStore } from "./providers";
import ItemCard from "./components/ItemCard";
import MarkAllReadButton from "./components/MarkAllReadButton";
import Loading from "./loading";
import {
  IconArrowRight,
  IconCalendar,
  IconChevronDown,
  IconCpu,
  IconNewspaper,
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

export default function Home() {
  const { state, filterCtx, dataVersion } = useAppStore();
  const [payload, setPayload] = useState<LatestPayload | null>(() => getCachedLatest());
  const [error, setError] = useState("");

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
    const items = (payload?.items ?? []).filter((it) => !it.dupOf);
    const productItems = items.filter((it) => it.product).filter((it) => passesClientFilters(it, filterCtx));
    const newsItems = items.filter((it) => !it.product).filter((it) => passesClientFilters(it, filterCtx));

    const newsVisible = sortByRank(newsItems.filter((it) => !isBelowMinScore(it, settings)), filterCtx);
    const lowScore = sortByRank(newsItems.filter((it) => isBelowMinScore(it, settings)), filterCtx);

    const must = newsVisible.filter((it) => rankScore(it, filterCtx) >= 4).slice(0, 3);
    const mustLinks = new Set(must.map((it) => it.link));
    const groups = groupOrderFor(newsVisible)
      .map((tag) => ({
        tag,
        list: newsVisible.filter((it) => !mustLinks.has(it.link) && (it.tag ?? "其他") === tag),
      }))
      .filter((g) => g.list.length > 0);

    const productGroups = [...new Set(productItems.map((it) => it.product!))]
      .map((name) => {
        const list = productItems
          .filter((it) => it.product === name)
          .sort((a, b) => ((b.date ?? "") > (a.date ?? "") ? 1 : -1));
        return { name, list };
      })
      .sort((a, b) => ((b.list[0]?.date ?? "") > (a.list[0]?.date ?? "") ? 1 : -1));

    const displayed = [...newsVisible, ...lowScore, ...productItems];
    const unreadLinks = displayed
      .filter((it) => itemStatusOf(it.link, state.status) === "unread")
      .map((it) => it.link);

    return { items, productGroups, must, groups, lowScore, displayed, unreadLinks };
  }, [payload, filterCtx, settings, state.status]);

  if (!payload && !error) return <Loading />;

  if (error && !payload) {
    return (
      <div className="rounded-2xl border border-rose-200 bg-white p-6 text-sm text-rose-700 shadow-soft">
        <p className="font-medium">暂时无法加载今日简报</p>
        <p className="mt-1 text-xs text-muted">{error}</p>
      </div>
    );
  }

  const latestIssue = payload?.issue ?? null;
  const isFiltered =
    settings.minScore !== 3 ||
    settings.unreadOnly ||
    settings.hideDownvoted ||
    settings.blockedKeywords.length > 0 ||
    settings.tags ||
    settings.sources ||
    settings.products;

  const card = (it: BriefItem) => <ItemCard key={it.link} item={it} />;

  return (
    <div className="min-w-0">
      <section className="animate-rise overflow-hidden rounded-3xl border border-amber-200/60 bg-gradient-to-b from-white via-white to-amber-50/50 shadow-soft">
        <div className="flex flex-col gap-5 p-6 sm:p-8">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.22em] text-amber-700">
              <IconSun className="h-4 w-4" />
              {latestIssue ? `${latestIssue.replace(/-/g, " · ")} 刊` : "全部条目"}
            </p>
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
              <span className="rounded-full border border-line bg-white px-2.5 py-1">
                共 {view.displayed.length} 条
              </span>
              {view.unreadLinks.length > 0 ? (
                <MarkAllReadButton
                  links={view.unreadLinks}
                  scopeLabel={latestIssue ? `${latestIssue} 期` : "当前页面"}
                  label="今日看完"
                />
              ) : null}
              {view.unreadLinks.length > 0 ? (
                <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-amber-800">
                  {view.unreadLinks.length} 条未读
                </span>
              ) : null}
              {isFiltered ? (
                <Link
                  href="/settings"
                  className="inline-flex items-center gap-1 rounded-full border border-line bg-white px-2.5 py-1 hover:border-amber-300 hover:text-amber-800"
                >
                  <IconSliders className="h-3.5 w-3.5" />
                  筛选中
                </Link>
              ) : null}
            </div>
          </div>

          <h1 className="font-serif text-3xl font-semibold tracking-tight text-ink sm:text-[2.6rem] sm:leading-[1.15]">
            {greeting()}，
            <br className="sm:hidden" />
            这是今天的 AI 早餐。
          </h1>

          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-muted">
            <Link href="/archive" className="group inline-flex items-center gap-1 font-medium text-ink hover:text-amber-800">
              <IconCalendar className="h-4 w-4 text-amber-600" />
              查看历史
              <IconArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
            </Link>
            <Link href="/settings" className="group inline-flex items-center gap-1 font-medium text-ink hover:text-amber-800">
              <IconSliders className="h-4 w-4 text-amber-600" />
              筛选设置
            </Link>
            <span className="hidden items-center gap-1 sm:inline-flex">
              <IconNewspaper className="h-4 w-4 text-amber-600" />
              摘要由 AI 生成，以原文为准
            </span>
          </div>
        </div>
      </section>

      {view.items.length === 0 && (
        <p className="mt-6 text-sm text-muted">
          还没有简报数据。请运行 <code className="rounded bg-paper-deep px-1.5 py-0.5">node brief.mjs</code> 生成数据分片。
        </p>
      )}

      {view.must.length > 0 && (
        <section className="mt-10">
          <header className="flex items-end justify-between">
            <div className="flex items-center gap-2">
              <IconSparkles className="h-4 w-4 text-amber-600" />
              <h2 className="font-serif text-xl font-semibold tracking-tight text-ink">今日必读</h2>
            </div>
            <span className="text-[11px] text-muted">按兴趣分与你的本地反馈实时排序</span>
          </header>
          <div className="mt-4 grid auto-rows-min grid-cols-1 gap-4 md:grid-cols-3">
            {view.must.map((it, i) => (
              <ItemCard key={it.link} item={it} rank={i + 1} variant="featured" />
            ))}
          </div>
        </section>
      )}

      {view.productGroups.length > 0 && (
        <section className="mt-12">
          <header className="flex items-end justify-between">
            <div className="flex items-center gap-2">
              <IconCpu className="h-4 w-4 text-indigo-600" />
              <h2 className="font-serif text-xl font-semibold tracking-tight text-ink">产品追踪</h2>
            </div>
            <span className="text-[11px] text-muted">{view.productGroups.length} 个产品 · 第一手发布</span>
          </header>
          <div className="mt-4 grid auto-rows-min grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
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
        <section key={g.tag} className="mt-12">
          <header className="flex items-end justify-between border-b border-line pb-3">
            <h2 className="font-serif text-xl font-semibold tracking-tight text-ink">{g.tag}</h2>
            <span className="text-[11px] text-muted">{g.list.length} 条</span>
          </header>
          <div className="mt-4 flex min-w-0 flex-col gap-4">
            {g.list.map(card)}
          </div>
        </section>
      ))}

      {view.lowScore.length > 0 && (
        <details className="group mt-12 rounded-2xl border border-line bg-white/60">
          <summary className="flex cursor-pointer select-none items-center justify-between px-5 py-4 text-sm text-muted hover:text-ink">
            <span>
              已按兴趣分过滤 <span className="font-semibold text-ink">{view.lowScore.length}</span> 条低分条目
            </span>
            <IconChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" />
          </summary>
          <div className="flex min-w-0 flex-col gap-4 px-5 pb-5">
            {view.lowScore.map(card)}
          </div>
        </details>
      )}

      <nav className="mt-12 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-xs text-muted">
        <Link href="/later" className="inline-flex items-center gap-1 hover:text-ink">
          <IconCalendar className="h-3.5 w-3.5" />
          攒下来的都在「稍后读」
        </Link>
        <Link href="/archive" className="inline-flex items-center gap-1 hover:text-ink">
          <IconNewspaper className="h-3.5 w-3.5" />
          更早的简报在「历史」
        </Link>
      </nav>
    </div>
  );
}
