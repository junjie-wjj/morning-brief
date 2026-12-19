"use client";

import { useState } from "react";
import { exportDigestAsPng } from "@/lib/export-image";
import type { BriefItem, TitleLang } from "@/lib/types";
import { useAppStore } from "../providers";
import { IconSparkles, IconTrash } from "./Icons";

const DIGEST_DEFAULT_CAP = 25;

interface DigestSection {
  title: string;
  items: BriefItem[];
}

interface SectionTheme {
  accentBar: string;
  titleText: string;
  headerBg: string;
  badgeBg: string;
  cardBorder: string;
}

const SECTION_THEMES: Record<string, SectionTheme> = {
  今日必读: {
    accentBar: "bg-gradient-to-b from-amber-400 to-orange-500",
    titleText: "text-amber-800",
    headerBg: "bg-gradient-to-r from-amber-50/90 via-amber-50/40 to-transparent",
    badgeBg: "bg-gradient-to-br from-amber-400 to-orange-500 text-white shadow-xs",
    cardBorder: "border-amber-200/90",
  },
  模型发布: {
    accentBar: "bg-sky-500",
    titleText: "text-sky-700",
    headerBg: "bg-sky-50/55",
    badgeBg: "bg-sky-50 text-sky-700 border border-sky-200/80",
    cardBorder: "border-line",
  },
  产品动态: {
    accentBar: "bg-violet-500",
    titleText: "text-violet-700",
    headerBg: "bg-violet-50/55",
    badgeBg: "bg-violet-50 text-violet-700 border border-violet-200/80",
    cardBorder: "border-line",
  },
  开源工具: {
    accentBar: "bg-teal-500",
    titleText: "text-teal-700",
    headerBg: "bg-teal-50/55",
    badgeBg: "bg-teal-50 text-teal-700 border border-teal-200/80",
    cardBorder: "border-line",
  },
  福利资源: {
    accentBar: "bg-emerald-500",
    titleText: "text-emerald-700",
    headerBg: "bg-emerald-50/55",
    badgeBg: "bg-emerald-50 text-emerald-700 border border-emerald-200/80",
    cardBorder: "border-line",
  },
  研究进展: {
    accentBar: "bg-cyan-500",
    titleText: "text-cyan-700",
    headerBg: "bg-cyan-50/55",
    badgeBg: "bg-cyan-50 text-cyan-700 border border-cyan-200/80",
    cardBorder: "border-line",
  },
  行业动态: {
    accentBar: "bg-amber-500",
    titleText: "text-amber-800",
    headerBg: "bg-amber-50/45",
    badgeBg: "bg-amber-50 text-amber-800 border border-amber-200/80",
    cardBorder: "border-line",
  },
  官方产品直连动态: {
    accentBar: "bg-indigo-500",
    titleText: "text-indigo-700",
    headerBg: "bg-indigo-50/55",
    badgeBg: "bg-indigo-50 text-indigo-700 border border-indigo-200/80",
    cardBorder: "border-line",
  },
};

const DEFAULT_THEME: SectionTheme = {
  accentBar: "bg-stone-400",
  titleText: "text-ink",
  headerBg: "bg-paper/60",
  badgeBg: "bg-stone-100 text-stone-600 border border-line",
  cardBorder: "border-line",
};

function formatIssueBanner(issue: string | null): { dateLine: string; weekday: string } {
  if (!issue || !/^\d{4}-\d{2}-\d{2}$/.test(issue)) {
    return { dateLine: "今日", weekday: "" };
  }
  const [y, m, d] = issue.split("-").map(Number);
  const dt = new Date(`${issue}T08:00:00+08:00`);
  const weekdays = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"];
  const wd = Number.isNaN(dt.getTime()) ? "" : weekdays[dt.getDay()];
  return { dateLine: `${String(y).slice(2)}年${m}月${d}日`, weekday: wd };
}

function displayTitleOf(item: BriefItem, titleLang: TitleLang): string {
  if (titleLang === "en") return item.title;
  return item.zh ?? item.title;
}

function scorePillClass(score: number): string {
  if (score >= 5) return "border-amber-300 bg-amber-50 text-amber-800 font-semibold";
  if (score >= 4) return "border-emerald-200 bg-emerald-50 text-emerald-700 font-semibold";
  return "border-line bg-paper/70 text-muted";
}

/** 杂志风「📑 今日精报」一屏速览视图：默认精选黄金 Top 25（可一键展开其余），板块分色 + 单行副摘要 + 全员温和显分 */
export default function DailyDigestView({
  issue,
  must,
  groups,
  productGroups,
  onSwitchCards,
}: {
  issue: string | null;
  must: BriefItem[];
  groups: { tag: string; list: BriefItem[] }[];
  productGroups: { name: string; list: BriefItem[] }[];
  onSwitchCards: () => void;
}) {
  const { state, deepReadCache, setStatus, openDrawer, deleteItem } = useAppStore();
  const [copied, setCopied] = useState(false);
  const [exportingImg, setExportingImg] = useState(false);
  const [exportedImg, setExportedImg] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const titleLang = state.settings.titleLang ?? "zh";

  const fullSections: DigestSection[] = [];
  if (must.length > 0) fullSections.push({ title: "今日必读", items: must });
  for (const g of groups) {
    if (g.list.length > 0) fullSections.push({ title: g.tag, items: g.list });
  }
  const flatProducts = productGroups.flatMap((g) => g.list);
  if (flatProducts.length > 0) {
    fullSections.push({ title: "官方产品直连动态", items: flatProducts });
  }

  const allCount = fullSections.reduce((s, sec) => s + sec.items.length, 0);
  if (allCount === 0) return null;

  // 默认黄金 Top 25：保持 20 秒一屏扫完的精干节奏；超过 25 条可在底部一键展开
  let remaining = showAll ? Infinity : DIGEST_DEFAULT_CAP;
  const visibleSections: DigestSection[] = [];
  for (const sec of fullSections) {
    if (remaining <= 0) break;
    const take = sec.items.slice(0, remaining);
    if (take.length > 0) {
      visibleSections.push({ title: sec.title, items: take });
      remaining -= take.length;
    }
  }
  const shownCount = visibleSections.reduce((s, sec) => s + sec.items.length, 0);
  const hiddenCount = Math.max(0, allCount - shownCount);

  const { dateLine, weekday } = formatIssueBanner(issue);

  let runningIndex = 0;
  const numberedSections = visibleSections.map((sec) => ({
    title: sec.title,
    theme: SECTION_THEMES[sec.title] ?? DEFAULT_THEME,
    rows: sec.items.map((item) => {
      runningIndex += 1;
      return { num: runningIndex, item };
    }),
  }));

  async function handleCopyDigest() {
    const lines: string[] = [
      `【信息早餐 · ${dateLine} ${weekday} AI日报】（精选 ${shownCount} 条 · ${visibleSections.length} 个板块）`,
      "",
    ];
    for (const sec of numberedSections) {
      lines.push(`▌ ${sec.title}`);
      for (const { num, item } of sec.rows) {
        const idx = String(num).padStart(2, "0");
        lines.push(`${idx} ${displayTitleOf(item, titleLang)}`);
      }
      lines.push("");
    }
    try {
      await navigator.clipboard.writeText(lines.join("\n").trim());
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      /* 忽略剪贴板受限 */
    }
  }

  async function handleExportPoster() {
    setExportingImg(true);
    try {
      const hexTheme: Record<string, { accent: string; badgeBg: string; badgeText: string }> = {
        今日必读: { accent: "#d97706", badgeBg: "#f59e0b", badgeText: "#ffffff" },
        模型发布: { accent: "#0369a1", badgeBg: "#e0f2fe", badgeText: "#0369a1" },
        产品动态: { accent: "#6d28d9", badgeBg: "#ede9fe", badgeText: "#6d28d9" },
        开源工具: { accent: "#0f766e", badgeBg: "#ccfbf1", badgeText: "#0f766e" },
        福利资源: { accent: "#047857", badgeBg: "#d1fae5", badgeText: "#047857" },
        研究进展: { accent: "#0e7490", badgeBg: "#cffafe", badgeText: "#0e7490" },
        行业动态: { accent: "#b45309", badgeBg: "#fef3c7", badgeText: "#b45309" },
        官方产品直连动态: { accent: "#4338ca", badgeBg: "#e0e7ff", badgeText: "#4338ca" },
      };
      await exportDigestAsPng({
        issue,
        dateLine,
        weekday,
        totalCount: shownCount,
        sections: numberedSections.map((sec) => {
          const colors = hexTheme[sec.title] ?? { accent: "#44403c", badgeBg: "#f5f5f4", badgeText: "#44403c" };
          return {
            title: sec.title,
            accentHex: colors.accent,
            badgeBgHex: colors.badgeBg,
            badgeTextHex: colors.badgeText,
            rows: sec.rows.map(({ num, item }) => ({
              num,
              title: displayTitleOf(item, titleLang),
              source: item.product ? item.product : item.source.split(" · ")[0],
              score: item.score,
            })),
          };
        }),
      });
      setExportedImg(true);
      setTimeout(() => setExportedImg(false), 2500);
    } catch {
      /* 忽略浏览器下载受限 */
    } finally {
      setExportingImg(false);
    }
  }

  function handleRowClick(item: BriefItem) {
    if (typeof window !== "undefined" && window.getSelection()?.toString().trim()) return;
    if ((state.status[item.link] ?? "unread") === "unread") {
      setStatus(item.link, "read");
    }
    openDrawer(item);
  }

  return (
    <section className="animate-rise mx-auto mt-6 max-w-4xl rounded-3xl border border-amber-200/75 bg-gradient-to-b from-amber-50/55 via-white/95 to-paper/80 p-4 shadow-soft sm:p-6">
      {/* 顶部杂志风格日报头栏 */}
      <div className="flex flex-wrap items-end justify-between gap-3 px-1 pb-4">
        <div>
          <p className="flex items-center gap-1.5 text-[11px] font-semibold tracking-[0.16em] text-amber-700">
            <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
            今日目录 · 20 秒速览
          </p>
          <h2 className="mt-1 font-serif text-xl font-bold tracking-tight text-ink sm:text-2xl">
            {dateLine} {weekday} AI 日报
          </h2>
          <p className="mt-0.5 text-xs text-muted">
            {hiddenCount > 0
              ? `精选 Top ${shownCount} / 共 ${allCount} 条 · ${visibleSections.length} 个板块 · 点击任意一行右侧展开研报精读`
              : `共 ${shownCount} 条 · ${visibleSections.length} 个板块 · 点击任意一行右侧展开研报精读`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={exportingImg}
            onClick={handleExportPoster}
            className="rounded-full border border-sky-200 bg-white px-3.5 py-1.5 text-xs font-medium text-sky-800 shadow-xs transition-colors hover:bg-sky-50 disabled:opacity-60"
            title="0 Token 本地生成 1080p 高清杂志日报长图（PNG）"
          >
            {exportingImg ? "生成长图中…" : exportedImg ? "✓ 已下载日报长图" : "🖼️ 导出日报长图"}
          </button>
          <button
            type="button"
            onClick={handleCopyDigest}
            className="rounded-full border border-amber-300 bg-white px-3.5 py-1.5 text-xs font-medium text-amber-800 shadow-xs transition-colors hover:bg-amber-50"
          >
            {copied ? "✓ 已复制今日精报" : "📋 一键复制日报"}
          </button>
          <button
            type="button"
            onClick={onSwitchCards}
            className="rounded-full border border-line bg-white px-3 py-1.5 text-xs text-muted transition-colors hover:border-amber-300 hover:text-ink"
          >
            展开完整卡片 →
          </button>
        </div>
      </div>

      {/* 按板块分色的编号清单卡 */}
      <div className="space-y-4">
        {numberedSections.map((sec) => (
          <div
            key={sec.title}
            className={`overflow-hidden rounded-2xl border bg-white shadow-soft transition-shadow hover:shadow-lift ${sec.theme.cardBorder}`}
          >
            <div className={`flex items-center justify-between gap-2 border-b border-line/60 px-4 py-2.5 sm:px-5 ${sec.theme.headerBg}`}>
              <div className="flex items-center gap-2">
                <span className={`h-3.5 w-1 rounded-full ${sec.theme.accentBar}`} />
                <h3 className={`text-[13.5px] font-bold tracking-tight ${sec.theme.titleText}`}>{sec.title}</h3>
              </div>
              <span className="rounded-full bg-white/80 px-2 py-0.5 text-[10.5px] font-medium tabular-nums text-muted">
                {sec.rows.length} 条
              </span>
            </div>

            <ol className="divide-y divide-line/45 px-4 py-1 sm:px-5">
              {sec.rows.map(({ num, item }) => {
                const isRead = state.status[item.link] === "read";
                const isLater = state.status[item.link] === "later";
                const hasPoints = Boolean(item.points || deepReadCache[item.link]?.points);
                const title = displayTitleOf(item, titleLang);
                const subSummary = item.summary && item.summary.trim() !== title.trim() ? item.summary.trim() : "";
                const sourceShort = item.product ? item.product : item.source.split(" · ")[0];

                return (
                  <li key={item.link} className="group/row flex items-start gap-1">
                    <button
                      type="button"
                      onClick={() => handleRowClick(item)}
                      className="group flex min-w-0 flex-1 items-start gap-3 py-2.5 text-left transition-colors hover:bg-amber-50/35 sm:-ml-2 sm:rounded-xl sm:px-2"
                    >
                      <span
                        className={`mt-0.5 grid h-5 w-6 shrink-0 place-items-center rounded-md font-mono text-[11px] font-bold tabular-nums ${sec.theme.badgeBg}`}
                      >
                        {String(num).padStart(2, "0")}
                      </span>

                      <span className="min-w-0 flex-1">
                        <span
                          className={`block text-[14px] leading-5 transition-colors group-hover:text-amber-800 sm:text-[14.5px] ${
                            isRead ? "text-stone-400" : "font-semibold text-ink"
                          }`}
                        >
                          {title}
                        </span>
                        {titleLang === "bilingual" && item.zh && item.zh !== item.title ? (
                          <span className="mt-0.5 block truncate text-[11.5px] leading-4 text-muted">{item.title}</span>
                        ) : null}
                        {subSummary ? (
                          <span className="mt-0.5 block line-clamp-1 text-[12px] leading-5 text-muted/90">
                            {subSummary}
                          </span>
                        ) : null}
                      </span>

                      <span className="mt-0.5 hidden shrink-0 items-center gap-1.5 text-[11px] text-muted sm:inline-flex">
                        {hasPoints ? (
                          <span className="inline-flex items-center gap-0.5 rounded-full border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                            <IconSparkles className="h-2.5 w-2.5" />
                            精读
                          </span>
                        ) : null}
                        {isLater ? (
                          <span className="rounded-full bg-amber-50 px-1.5 py-0.5 text-[10px] text-amber-700">稍后读</span>
                        ) : null}
                        {item.score !== null && item.score !== undefined ? (
                          <span
                            className={`rounded-full border px-1.5 py-0.5 font-mono text-[10px] tabular-nums ${scorePillClass(item.score)}`}
                          >
                            {item.score}分
                          </span>
                        ) : null}
                        <span className="max-w-[104px] truncate rounded-md bg-paper/80 px-1.5 py-0.5 text-[10.5px] text-ink-soft/80">
                          {sourceShort}
                        </span>
                        <span className="text-stone-300 transition-transform group-hover:translate-x-0.5 group-hover:text-amber-600">
                          →
                        </span>
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteItem(item.link, title.slice(0, 18))}
                      aria-label={`移除「${title}」`}
                      title="在本地移除此条（支持 4 秒撤销）"
                      className="mt-2.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg text-stone-300 transition-all hover:bg-rose-50 hover:text-rose-600 sm:opacity-0 sm:group-hover/row:opacity-100 sm:focus:opacity-100"
                    >
                      <IconTrash className="h-3.5 w-3.5" />
                    </button>
                  </li>
                );
              })}
            </ol>
          </div>
        ))}
      </div>

      {/* 黄金 Top 25 折叠开关：超过 25 条时优雅收拢常规条目，保持 20 秒扫完体验 */}
      {hiddenCount > 0 ? (
        <div className="mt-4 text-center">
          <button
            type="button"
            onClick={() => setShowAll(true)}
            className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-white px-4 py-1.5 text-xs font-medium text-amber-800 shadow-xs transition-colors hover:bg-amber-50"
          >
            展开今日其余 {hiddenCount} 条常规资讯
          </button>
        </div>
      ) : allCount > DIGEST_DEFAULT_CAP ? (
        <div className="mt-4 text-center">
          <button
            type="button"
            onClick={() => setShowAll(false)}
            className="rounded-full border border-line bg-white px-4 py-1.5 text-xs text-muted transition-colors hover:border-amber-300 hover:text-ink"
          >
            收起回 Top {DIGEST_DEFAULT_CAP} 精选视图
          </button>
        </div>
      ) : null}
    </section>
  );
}
