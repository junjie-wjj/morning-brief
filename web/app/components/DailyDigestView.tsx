"use client";

import { useState } from "react";
import type { BriefItem, TitleLang } from "@/lib/types";
import { useAppStore } from "../providers";
import { IconSparkles } from "./Icons";

interface DigestSection {
  title: string;
  items: BriefItem[];
}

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

/** 爆款「📑 今日精报」一屏编号速览视图：20 秒扫完今日全部大事，点任意一行直接唤起侧滑精读抽屉 */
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
  const { state, deepReadCache, setStatus, openDrawer } = useAppStore();
  const [copied, setCopied] = useState(false);
  const titleLang = state.settings.titleLang ?? "zh";

  const sections: DigestSection[] = [];
  if (must.length > 0) sections.push({ title: "今日必读", items: must });
  for (const g of groups) {
    if (g.list.length > 0) sections.push({ title: g.tag, items: g.list });
  }
  const flatProducts = productGroups.flatMap((g) => g.list);
  if (flatProducts.length > 0) {
    sections.push({ title: "官方产品直连动态", items: flatProducts });
  }

  const totalCount = sections.reduce((s, sec) => s + sec.items.length, 0);
  const { dateLine, weekday } = formatIssueBanner(issue);

  let runningIndex = 0;
  const numberedSections = sections.map((sec) => ({
    title: sec.title,
    rows: sec.items.map((item) => {
      runningIndex += 1;
      return { num: runningIndex, item };
    }),
  }));

  async function handleCopyDigest() {
    const lines: string[] = [
      `【信息早餐 · ${dateLine} ${weekday} AI日报】（共 ${totalCount} 条 · ${sections.length} 个板块）`,
      "",
    ];
    for (const sec of numberedSections) {
      lines.push(`▌ ${sec.title}`);
      for (const { num, item } of sec.rows) {
        const idx = String(num).padStart(2, "0");
        const title = displayTitleOf(item, titleLang);
        lines.push(`${idx} ${title}`);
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

  function handleRowClick(item: BriefItem) {
    if (typeof window !== "undefined" && window.getSelection()?.toString().trim()) return;
    if ((state.status[item.link] ?? "unread") === "unread") {
      setStatus(item.link, "read");
    }
    openDrawer(item);
  }

  if (totalCount === 0) return null;

  return (
    <section className="animate-rise mx-auto mt-6 max-w-4xl rounded-3xl border border-amber-200/70 bg-gradient-to-b from-amber-50/55 via-white/95 to-paper/80 p-4 shadow-soft sm:p-6">
      {/* 顶部日报头栏 */}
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
            共 {totalCount} 条 · {sections.length} 个板块 · 点击任意一行右侧展开摘要与精读
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleCopyDigest}
            className="rounded-full border border-amber-300 bg-white px-3.5 py-1.5 text-xs font-medium text-amber-800 shadow-sm transition-colors hover:bg-amber-50"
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

      {/* 按板块分卡的编号单行清单 */}
      <div className="space-y-3.5">
        {numberedSections.map((sec) => (
          <div key={sec.title} className="rounded-2xl border border-line/80 bg-white px-4 py-3.5 shadow-sm sm:px-5 sm:py-4">
            <div className="mb-2 flex items-center justify-between gap-2">
              <h3 className="text-[14px] font-bold tracking-tight text-amber-800">{sec.title}</h3>
              <span className="text-[11px] text-muted">{sec.rows.length} 条</span>
            </div>
            <ol className="divide-y divide-line/45">
              {sec.rows.map(({ num, item }) => {
                const isRead = state.status[item.link] === "read";
                const isLater = state.status[item.link] === "later";
                const hasPoints = Boolean(item.points || deepReadCache[item.link]?.points);
                const title = displayTitleOf(item, titleLang);
                return (
                  <li key={item.link}>
                    <button
                      type="button"
                      onClick={() => handleRowClick(item)}
                      className="group flex w-full items-baseline gap-2.5 py-2 text-left transition-colors hover:bg-amber-50/40 sm:px-1.5 sm:-mx-1.5 sm:rounded-lg"
                    >
                      <span className="w-6 shrink-0 font-mono text-[13px] font-bold tabular-nums text-amber-600/90">
                        {String(num).padStart(2, "0")}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span
                          className={`text-[14px] leading-6 transition-colors group-hover:text-amber-800 sm:text-[14.5px] ${
                            isRead ? "text-stone-400" : "font-medium text-ink"
                          }`}
                        >
                          {title}
                        </span>
                        {titleLang === "bilingual" && item.zh && item.zh !== item.title ? (
                          <span className="mt-0.5 block text-[11.5px] leading-4 text-muted">{item.title}</span>
                        ) : null}
                      </span>
                      <span className="hidden shrink-0 items-center gap-1.5 text-[11px] text-muted sm:inline-flex">
                        {hasPoints ? (
                          <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                            <IconSparkles className="h-2.5 w-2.5" />
                            精读
                          </span>
                        ) : null}
                        {isLater ? (
                          <span className="rounded-full bg-amber-50 px-1.5 py-0.5 text-[10px] text-amber-700">稍后读</span>
                        ) : null}
                        {item.score && item.score >= 4 ? (
                          <span className="font-mono text-[10.5px] font-semibold text-emerald-700">{item.score}分</span>
                        ) : null}
                        <span className="max-w-[110px] truncate opacity-75">
                          {item.product ? item.product : item.source.split(" · ")[0]}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </div>
        ))}
      </div>
    </section>
  );
}
