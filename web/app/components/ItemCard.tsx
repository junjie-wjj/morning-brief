"use client";

import { applyLocalTranslation } from "@/lib/client-filters";
import type { BriefItem } from "@/lib/types";
import { safeHref } from "@/lib/url-safety";
import { useAppStore } from "../providers";
import {
  IconBookmark,
  IconCheck,
  IconExternal,
  IconSparkles,
  IconThumbsDown,
  IconThumbsUp,
  IconTrash,
} from "./Icons";

type Variant = "default" | "featured" | "compact";

const TAG_TONES: Record<string, string> = {
  模型发布: "border-sky-100 bg-sky-50 text-sky-700",
  产品动态: "border-violet-100 bg-violet-50 text-violet-700",
  开源工具: "border-teal-100 bg-teal-50 text-teal-700",
  研究进展: "border-cyan-100 bg-cyan-50 text-cyan-700",
  福利资源: "border-emerald-100 bg-emerald-50 text-emerald-700",
  行业动态: "border-amber-100 bg-amber-50 text-amber-800",
  其他: "border-stone-200 bg-stone-100 text-stone-600",
};

const TAG_TOP_ACCENT: Record<string, string> = {
  模型发布: "border-t-sky-400",
  产品动态: "border-t-violet-400",
  开源工具: "border-t-teal-400",
  研究进展: "border-t-cyan-400",
  福利资源: "border-t-emerald-400",
  行业动态: "border-t-amber-400",
  其他: "border-t-stone-300",
};

function tagTone(tag: string) {
  return TAG_TONES[tag] ?? "border-stone-200 bg-stone-100 text-stone-600";
}

function tagTopAccent(tag: string | null) {
  return (tag && TAG_TOP_ACCENT[tag]) || "border-t-amber-300";
}

const BEIJING_PARTS = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function getBeijingParts(d: Date) {
  const map: Record<string, string> = {};
  for (const p of BEIJING_PARTS.formatToParts(d)) map[p.type] = p.value;
  return map;
}

function formatDate(iso: string, hydrated: boolean): { label: string; full: string } {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { label: "", full: "" };
  const p = getBeijingParts(d);
  const mmdd = p.month && p.day ? `${p.month}.${p.day}` : "";
  const hhmm = p.hour && p.minute ? `${p.hour}:${p.minute}` : "";
  const full = p.year && mmdd ? `${p.year}-${p.month}-${p.day} ${hhmm} 北京时间` : mmdd;
  if (!hydrated) return { label: mmdd, full };

  const diffMs = Date.now() - d.getTime();
  if (diffMs >= 0 && diffMs < 60 * 60_000) return { label: "刚刚", full };
  if (diffMs >= 0 && diffMs < 6 * 3600_000) return { label: `${Math.floor(diffMs / 3600_000)} 小时前`, full };

  const nowP = getBeijingParts(new Date());
  const itemDayKey = `${p.year}-${p.month}-${p.day}`;
  const todayKey = `${nowP.year}-${nowP.month}-${nowP.day}`;
  if (itemDayKey === todayKey) return { label: hhmm ? `今天 ${hhmm}` : "今天", full };

  const yestP = getBeijingParts(new Date(Date.now() - 86_400_000));
  const yestKey = `${yestP.year}-${yestP.month}-${yestP.day}`;
  if (itemDayKey === yestKey) {
    const h = Number(p.hour);
    const prefix = Number.isFinite(h) && h >= 18 ? "昨晚" : "昨天";
    return { label: hhmm ? `${prefix} ${hhmm}` : prefix, full };
  }
  return { label: mmdd, full };
}

function ScoreBadge({ score }: { score: number }) {
  const tone = score >= 5
    ? "border-amber-300 bg-amber-50 text-amber-800"
    : score >= 4
      ? "border-emerald-200 bg-emerald-50 text-emerald-700"
      : score >= 3
        ? "border-line bg-paper text-stone-600"
        : "border-line bg-white text-muted";
  return (
    <span
      title={`兴趣分 ${score}/5`}
      className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-medium whitespace-nowrap ${tone}`}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-current" />
      {score} 分
    </span>
  );
}

function ActionIcon({
  label,
  active,
  activeClass,
  compact,
  onClick,
  children,
}: {
  label: string;
  active: boolean;
  activeClass: string;
  compact?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      onClick={onClick}
      className={`grid place-items-center rounded-full border transition-colors ${
        compact ? "h-8 w-8 sm:h-7 sm:w-7" : "h-9 w-9 sm:h-8 sm:w-8"
      } ${
        active
          ? activeClass
          : "border-transparent text-stone-400 hover:bg-paper-deep hover:text-ink"
      }`}
    >
      {children}
    </button>
  );
}

function Highlighted({ text, q }: { text: string; q?: string }) {
  if (!q || !q.trim()) return <>{text}</>;
  const needle = q.trim();
  const parts = text.split(new RegExp(`(${needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "gi"));
  return (
    <>
      {parts.map((p, i) =>
        p.toLowerCase() === needle.toLowerCase() ? (
          <mark key={i} className="rounded-sm bg-amber-200/80 px-0.5 text-inherit">
            {p}
          </mark>
        ) : (
          <span key={i}>{p}</span>
        ),
      )}
    </>
  );
}

/** 0ms Local-First 资讯卡片：安全外链 + 划选防误触 + 侧滑抽屉精读与「⚡ AI 实时精读」 */
export default function ItemCard({
  item,
  variant = "default",
  rank,
  highlight,
}: {
  item: BriefItem;
  variant?: Variant;
  rank?: number;
  highlight?: string;
}) {
  const { hydrated, state, deepReadCache, localTranslations, setStatus, setFeedback, deleteItem, openDrawer } =
    useAppStore();

  const localStatus = state.status[item.link] ?? "unread";
  const localVerdict = state.feedback[item.link]?.verdict ?? null;
  const related = item.related ?? [];

  const isRead = localStatus === "read";
  const isLater = localStatus === "later";
  const viewItem = applyLocalTranslation(item, localTranslations[item.link]);
  const zhTitle = viewItem.zh;
  const effectiveSummary = viewItem.summary;
  const titleLang = state.settings.titleLang ?? "zh";
  const title = titleLang === "en" ? viewItem.title : (zhTitle ?? viewItem.title);
  const showOriginalSub = titleLang === "bilingual" && Boolean(zhTitle) && zhTitle !== viewItem.title;
  const hasReadyPoints = Boolean(viewItem.points || deepReadCache[viewItem.link]?.points);
  const isFeatured = variant === "featured";
  const isCompact = variant === "compact";
  const href = safeHref(item.link);

  function markReadOnOpen() {
    if (isRead || isLater) return;
    setStatus(item.link, "read");
  }

  function handleOpenDrawer() {
    // 防止用户拖鼠标划选复制文字时误触弹出抽屉
    if (typeof window !== "undefined" && window.getSelection()?.toString().trim()) return;
    markReadOnOpen();
    openDrawer(item);
  }

  function handleDelete() {
    if (!window.confirm(`在本地移除「${title.slice(0, 30)}」？（赞踩偏好记录保留，设置页可一键恢复）`)) return;
    deleteItem(item.link);
  }

  const articleClass = isFeatured
    ? "group flex h-full min-w-0 flex-col rounded-2xl border border-amber-200/80 border-t-[3px] border-t-amber-400 bg-gradient-to-b from-amber-50/75 via-white to-white shadow-soft transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lift"
    : isCompact
      ? "group min-w-0 py-3 transition-colors"
      : `group flex h-full min-w-0 flex-col rounded-2xl border border-line border-t-[3px] ${tagTopAccent(viewItem.tag)} bg-white shadow-soft transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lift`;

  return (
    <article
      onClick={!isCompact ? handleOpenDrawer : undefined}
      className={`${articleClass} ${!isCompact ? "cursor-pointer" : ""}`}
      title={!isCompact ? (hasReadyPoints ? "点击空白处打开精读抽屉" : "点击空白处打开实时精读抽屉") : undefined}
    >
      <div className={isCompact ? "min-w-0" : "flex min-w-0 flex-1 flex-col p-4 sm:p-5"}>
        <div className="flex items-start gap-2.5">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              {isFeatured && rank ? (
                <span className="inline-flex items-center rounded-md bg-gradient-to-br from-amber-400 to-orange-500 px-1.5 py-0.5 font-mono text-[11px] font-bold leading-none text-white shadow-xs">
                  TOP {String(rank).padStart(2, "0")}
                </span>
              ) : null}
              {viewItem.tag ? (
                <span className={`rounded-full border px-2 py-0.5 text-[10.5px] font-medium whitespace-nowrap ${tagTone(viewItem.tag)}`}>
                  {viewItem.tag}
                </span>
              ) : null}
              {isRead ? (
                <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[10.5px] text-stone-500 whitespace-nowrap">已读</span>
              ) : null}
              {isLater ? (
                <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10.5px] text-amber-700 whitespace-nowrap">稍后读</span>
              ) : null}
            </div>

            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => {
                e.stopPropagation();
                markReadOnOpen();
              }}
              className={`block font-semibold tracking-tight transition-colors ${
                isFeatured
                  ? "mt-2 text-[16.5px] leading-snug hover:text-amber-800 sm:text-[17.5px]"
                  : isCompact
                    ? "mt-1 text-[14px] leading-5 hover:text-amber-800"
                    : "mt-2 text-[15px] leading-6 hover:text-amber-800"
              } ${isRead ? "text-stone-400 hover:text-stone-600" : "text-ink"}`}
            >
              {highlight ? <Highlighted text={title} q={highlight} /> : title}
            </a>

            {showOriginalSub ? (
              <p className="mt-0.5 text-[12px] leading-5 text-muted">
                {highlight ? <Highlighted text={item.title} q={highlight} /> : item.title}
              </p>
            ) : null}

            {effectiveSummary ? (
              <p
                className={
                  isCompact
                    ? "mt-1 line-clamp-2 text-[12px] leading-5 text-muted"
                    : "mt-1.5 text-[13.5px] leading-6 text-ink-soft"
                }
              >
                {highlight ? <Highlighted text={effectiveSummary} q={highlight} /> : effectiveSummary}
              </p>
            ) : null}

            {related.length > 0 ? (
              <div
                className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted"
                onClick={(e) => e.stopPropagation()}
              >
                <span className="font-medium text-stone-500">相关报道</span>
                {related.map((r, i) => (
                  <span key={r.link} className="inline-flex items-center gap-1.5">
                    {i > 0 ? <span className="text-line">·</span> : null}
                    <a
                      href={safeHref(r.link)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-0.5 text-amber-700 underline decoration-amber-200 underline-offset-2 hover:decoration-amber-500"
                    >
                      {r.source}
                      <IconExternal className="h-3 w-3" />
                    </a>
                  </span>
                ))}
              </div>
            ) : null}
            {!isCompact ? (
              <div className="mt-2.5 flex items-center gap-1.5 text-[11px] text-muted">
                <span className="truncate font-medium text-ink-soft/80">{item.source}</span>
                {item.date
                  ? (() => {
                      const dt = formatDate(item.date, hydrated);
                      return dt.label ? (
                        <>
                          <span className="text-line">·</span>
                          <span className="shrink-0 tabular-nums" title={dt.full}>{dt.label}</span>
                        </>
                      ) : null;
                    })()
                  : null}
              </div>
            ) : null}
          </div>

          {viewItem.score !== null && viewItem.score !== undefined ? <ScoreBadge score={viewItem.score} /> : null}
        </div>
      </div>

      <div
        className={
          isCompact
            ? "mt-1.5 flex items-center justify-between gap-2"
            : "flex items-center justify-between gap-2 border-t border-line/65 bg-paper/25 px-4 py-2 sm:px-5"
        }
      >
        {isCompact ? (
          <span className="flex min-w-0 flex-1 items-center gap-1.5 text-[10.5px] text-muted">
            <span className="truncate">{item.source}</span>
            {item.date
              ? (() => {
                  const dt = formatDate(item.date, hydrated);
                  return dt.label ? (
                    <>
                      <span className="text-line">·</span>
                      <span className="shrink-0" title={dt.full}>{dt.label}</span>
                    </>
                  ) : null;
                })()
              : null}
          </span>
        ) : (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handleOpenDrawer();
            }}
            className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
              hasReadyPoints
                ? "border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100"
                : "border-line bg-white text-ink-soft hover:border-amber-300 hover:text-amber-800"
            }`}
          >
            <IconSparkles className="h-3 w-3" />
            {hasReadyPoints ? "研报精简版" : "⚡ 实时精读"}
          </button>
        )}

        <div className="flex shrink-0 items-center gap-0.5" onClick={(e) => e.stopPropagation()}>
          <ActionIcon
            label="有用，多推这类"
            compact={isCompact}
            active={localVerdict === "up"}
            activeClass="border-emerald-200 bg-emerald-50 text-emerald-700"
            onClick={() => setFeedback(item, localVerdict === "up" ? null : "up")}
          >
            <IconThumbsUp className={isCompact ? "h-3.5 w-3.5" : "h-4 w-4"} />
          </ActionIcon>
          <ActionIcon
            label="不感兴趣，少推这类"
            compact={isCompact}
            active={localVerdict === "down"}
            activeClass="border-rose-200 bg-rose-50 text-rose-700"
            onClick={() => setFeedback(item, localVerdict === "down" ? null : "down")}
          >
            <IconThumbsDown className={isCompact ? "h-3.5 w-3.5" : "h-4 w-4"} />
          </ActionIcon>

          <span className="mx-0.5 h-3.5 w-px bg-line" />

          <button
            type="button"
            onClick={() => setStatus(item.link, isRead ? "unread" : "read")}
            title={isRead ? "撤销已读" : "标为已读"}
            aria-label={isRead ? "撤销已读" : "标为已读"}
            className={`grid place-items-center rounded-full transition-colors ${
              isCompact ? "h-8 w-8 sm:h-7 sm:w-7" : "h-9 w-9 sm:h-8 sm:w-8"
            } ${isRead ? "text-emerald-700 hover:bg-emerald-50" : "text-stone-400 hover:bg-paper-deep hover:text-ink"}`}
          >
            <IconCheck className={isCompact ? "h-3.5 w-3.5" : "h-4 w-4"} />
          </button>
          <button
            type="button"
            onClick={() => setStatus(item.link, isLater ? "unread" : "later")}
            title={isLater ? "取消稍后读" : "稍后读"}
            aria-label={isLater ? "取消稍后读" : "稍后读"}
            className={`grid place-items-center rounded-full transition-colors ${
              isCompact ? "h-8 w-8 sm:h-7 sm:w-7" : "h-9 w-9 sm:h-8 sm:w-8"
            } ${isLater ? "text-amber-700 hover:bg-amber-50" : "text-stone-400 hover:bg-paper-deep hover:text-ink"}`}
          >
            <IconBookmark className={isCompact ? "h-3.5 w-3.5" : "h-4 w-4"} />
          </button>
          {!isCompact ? (
            <button
              type="button"
              onClick={handleDelete}
              title="在本地移除这条（设置页可恢复）"
              aria-label="移除这条"
              className="grid h-9 w-9 place-items-center rounded-full text-stone-400 transition-colors hover:bg-rose-50 hover:text-rose-600 sm:h-8 sm:w-8"
            >
              <IconTrash className="h-4 w-4" />
            </button>
          ) : null}
        </div>
      </div>
    </article>
  );
}
