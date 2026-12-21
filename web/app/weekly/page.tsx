"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { withBase } from "@/lib/base-path";
import { applyLocalTranslation } from "@/lib/client-filters";
import { safeHref } from "@/lib/url-safety";
import type { BriefItem } from "@/lib/types";
import { useAppStore } from "../providers";
import { IconExternal, IconSparkles } from "../components/Icons";

interface WeeklyDigest {
  version: number;
  generatedAt: string;
  weekRange: { start: string; end: string };
  activeDays: number;
  totalItems: number;
  activeSources: number;
  headline: string;
  insights: string[];
  aiGenerated: boolean;
  tagBreakdown: Array<{ tag: string; count: number; pct: number }>;
  productPulse: Array<{ product: string; count: number; latestTitle: string; latestLink: string }>;
  highlights: BriefItem[];
}

export default function WeeklyPage() {
  const { state, openDrawer, dataVersion, localTranslations, deepReadCache } = useAppStore();
  const titleLang = state.settings.titleLang ?? "zh";
  const [digest, setDigest] = useState<WeeklyDigest | null>(null);
  const [error, setError] = useState("");
  const [copiedRss, setCopiedRss] = useState(false);

  useEffect(() => {
    let active = true;
    fetch(withBase("/data/weekly.json"), { cache: dataVersion > 0 ? "no-store" : "default" })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<WeeklyDigest>;
      })
      .then((data) => {
        if (active) {
          setDigest(data);
          setError("");
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "暂未生成周报数据");
      });
    return () => {
      active = false;
    };
  }, [dataVersion]);

  async function copyRssUrl() {
    const fullUrl =
      typeof window !== "undefined"
        ? `${window.location.origin}${withBase("/data/feed.xml")}`
        : withBase("/data/feed.xml");
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopiedRss(true);
      setTimeout(() => setCopiedRss(false), 2500);
    } catch {
      window.open(withBase("/data/feed.xml"), "_blank", "noopener,noreferrer");
    }
  }

  if (!digest && !error) {
    return (
      <div className="mx-auto max-w-4xl space-y-4">
        <div className="h-40 animate-pulse rounded-3xl bg-white/80" />
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="h-36 animate-pulse rounded-2xl bg-white/80" />
          <div className="h-36 animate-pulse rounded-2xl bg-white/80" />
        </div>
      </div>
    );
  }

  if (error || !digest) {
    return (
      <div className="mx-auto max-w-3xl rounded-2xl border border-line bg-white p-8 text-center shadow-soft">
        <p className="font-serif text-lg font-semibold text-ink">AI 趋势周报暂未生成</p>
        <p className="mt-2 text-xs text-muted">{error || "每日管线运行一次后会自动产出本周趋势周报与 RSS 订阅源。"}</p>
        <Link
          href="/"
          className="mt-4 inline-block rounded-full bg-ink px-4 py-1.5 text-xs font-medium text-white"
        >
          返回今日简报
        </Link>
      </div>
    );
  }

  const deletedSet = new Set(state.deleted);
  const visibleHighlights = digest.highlights.filter((it) => !deletedSet.has(it.link));

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      {/* 周报头部 Hero */}
      <section className="animate-rise rounded-3xl border border-amber-200/60 bg-gradient-to-b from-white via-white to-amber-50/45 p-6 shadow-soft sm:p-7">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.2em] text-amber-700">
              <IconSparkles className="h-3.5 w-3.5" />
              AI Weekly Digest · {digest.weekRange.start} ~ {digest.weekRange.end}
            </p>
            <h1 className="mt-1.5 font-serif text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
              {digest.headline}
            </h1>
            <p className="mt-2 text-xs text-muted">
              覆盖 {digest.activeDays} 期简报 · 共收录 {digest.totalItems} 条有效资讯 · 活跃信源 {digest.activeSources} 个
              {digest.aiGenerated ? " · AI 趋势合成" : " · 统计汇总"}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={copyRssUrl}
              className="rounded-full border border-amber-300 bg-amber-50 px-3.5 py-1.5 text-xs font-medium text-amber-800 transition-colors hover:bg-amber-100"
            >
              {copiedRss ? "✓ 已复制 RSS 链接" : "📡 复制 RSS 订阅源"}
            </button>
            <a
              href={withBase("/data/feed.xml")}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-full border border-line bg-white px-3 py-1.5 text-xs text-muted hover:border-amber-300 hover:text-ink"
            >
              feed.xml
              <IconExternal className="h-3 w-3" />
            </a>
          </div>
        </div>

        {digest.insights.length > 0 ? (
          <div className="mt-5 rounded-2xl border border-amber-200/70 bg-white/90 p-4">
            <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-amber-700">
              本周趋势洞察
            </p>
            <ul className="mt-2.5 space-y-2">
              {digest.insights.map((line, i) => (
                <li key={i} className="flex gap-2.5 text-sm leading-6 text-ink-soft">
                  <span className="mt-0.5 shrink-0 font-mono text-xs font-semibold text-amber-600">
                    0{i + 1}
                  </span>
                  <span>{line}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </section>

      {/* 分类分布 + 产品脉搏 */}
      <div className="grid gap-4 sm:grid-cols-2">
        <section className="rounded-2xl border border-line bg-white p-5 shadow-soft">
          <h2 className="font-serif text-base font-semibold text-ink">内容结构分布</h2>
          <p className="mt-0.5 text-xs text-muted">按 7 大标准分类统计近 7 期资讯占比</p>
          <div className="mt-4 space-y-2.5">
            {digest.tagBreakdown.map((t) => (
              <div key={t.tag} className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-ink-soft">{t.tag}</span>
                  <span className="tabular-nums text-muted">
                    {t.count} 条（{t.pct}%）
                  </span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-stone-100">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-amber-400 to-orange-500"
                    style={{ width: `${Math.max(4, t.pct)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="rounded-2xl border border-line bg-white p-5 shadow-soft">
          <h2 className="font-serif text-base font-semibold text-ink">产品更新脉搏</h2>
          <p className="mt-0.5 text-xs text-muted">近 7 期重点 AI 产品与工具发布频次</p>
          {digest.productPulse.length === 0 ? (
            <p className="mt-4 text-xs text-muted">本周暂无产品追踪更新。</p>
          ) : (
            <div className="mt-3 space-y-2.5">
              {digest.productPulse.slice(0, 7).map((p) => (
                <div
                  key={p.product}
                  className="flex items-start justify-between gap-2 border-b border-line/60 pb-2 last:border-b-0 last:pb-0"
                >
                  <div className="min-w-0">
                    <span className="inline-block rounded-md bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800">
                      {p.product}
                    </span>
                    <a
                      href={safeHref(p.latestLink)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-1 block truncate text-xs text-ink-soft hover:text-amber-700"
                    >
                      {p.latestTitle}
                    </a>
                  </div>
                  <span className="shrink-0 rounded-full border border-line px-2 py-0.5 text-[11px] tabular-nums text-muted">
                    {p.count} 条
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* 本周精选 Top 10 必读 */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-serif text-lg font-semibold text-ink">本周精选必读 Top {visibleHighlights.length}</h2>
            <p className="text-xs text-muted">综合兴趣分、官方权重与要点完整度遴选，点击「精读」可侧滑展开要点或实时 AI 精读</p>
          </div>
          <Link href="/archive" className="text-xs text-amber-700 hover:underline">
            去历史归档搜全部 →
          </Link>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          {visibleHighlights.map((rawIt, idx) => {
            const it = applyLocalTranslation(rawIt, localTranslations[rawIt.link]);
            const displayTitle = titleLang === "en" ? it.title : (it.zh || it.title);
            const hasPoints = Boolean(it.points || deepReadCache[it.link]?.points);
            return (
              <article
                key={it.link}
                className="flex flex-col justify-between rounded-2xl border border-line bg-white p-4 shadow-soft transition-shadow hover:shadow-lift"
              >
                <div>
                  <div className="flex items-center justify-between gap-2 text-[11px] text-muted">
                    <span className="font-mono font-semibold text-amber-600">#{idx + 1}</span>
                    <span className="truncate">{it.source}</span>
                    {it.issue ? <span className="shrink-0 tabular-nums">{it.issue.slice(5)}</span> : null}
                  </div>
                  <a
                    href={safeHref(it.link)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-1.5 block text-[15px] font-semibold leading-snug text-ink hover:text-amber-700"
                  >
                    {displayTitle}
                  </a>
                  {titleLang === "bilingual" && it.zh && it.zh !== it.title ? (
                    <p className="mt-0.5 text-[11.5px] text-muted">{it.title}</p>
                  ) : null}
                  {it.summary ? (
                    <p className="mt-1.5 line-clamp-3 text-xs leading-5 text-ink-soft">{it.summary}</p>
                  ) : null}
                </div>

                <div className="mt-3 flex items-center justify-between border-t border-line/60 pt-2.5 text-[11px]">
                  <div className="flex items-center gap-1.5">
                    {it.tag ? (
                      <span className="rounded-full bg-paper-deep px-2 py-0.5 text-ink-soft">{it.tag}</span>
                    ) : null}
                    {it.score ? (
                      <span className="rounded-full bg-amber-50 px-2 py-0.5 font-medium text-amber-800">
                        {it.score} 分
                      </span>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    onClick={() => openDrawer(it)}
                    className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50/70 px-2.5 py-0.5 font-medium text-amber-800 transition-colors hover:bg-amber-100"
                  >
                    <IconSparkles className="h-3 w-3" />
                    {hasPoints ? "读要点" : "⚡ 实时精读"}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}
