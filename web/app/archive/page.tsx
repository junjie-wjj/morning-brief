"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { applyLocalTranslation, itemStatusOf, titleMatchesBlocklist } from "@/lib/client-filters";
import { fetchManifest, fetchMonthShard, getCachedManifest, getCachedMonths } from "@/lib/data-client";
import type { BriefItem, ManifestPayload } from "@/lib/types";
import { useAppStore } from "../providers";
import ItemCard from "../components/ItemCard";
import MarkAllReadButton from "../components/MarkAllReadButton";
import DeleteDownvotedButton from "../components/DeleteDownvotedButton";
import Loading from "../loading";
import { IconCalendar, IconChevronDown, IconSearch, IconTrash } from "../components/Icons";

const PAGE_SIZE = 40;

function ArchiveContent() {
  const router = useRouter();
  const params = useSearchParams();
  const { state, dataVersion, localTranslations, deleteItems } = useAppStore();

  const q = (params.get("q") ?? "").trim().slice(0, 80);
  const sort = params.get("sort") === "relevance" ? "relevance" : "time";
  const hideDown = params.get("nodown") === "1";
  const hideBlock = params.get("noblock") === "1";
  const rawIssue = params.get("issue") ?? "";
  const issueSel = /^\d{4}-\d{2}-\d{2}$/.test(rawIssue) || rawIssue === "legacy" ? rawIssue : "";
  const rawMonth = params.get("month") ?? "";
  const page = Math.max(1, Number(params.get("page")) || 1);

  const [manifest, setManifest] = useState<ManifestPayload | null>(() => getCachedManifest());
  const [loadedMonths, setLoadedMonths] = useState<Map<string, BriefItem[]>>(() => new Map(getCachedMonths()));
  const [loadingMonths, setLoadingMonths] = useState(false);
  const [error, setError] = useState("");
  const reqIdRef = useRef(0);

  const activeMonth = useMemo(() => {
    if (issueSel && issueSel !== "legacy") return issueSel.slice(0, 7);
    if (rawMonth && manifest?.months.some((m) => m.month === rawMonth)) return rawMonth;
    return manifest?.months[0]?.month ?? "";
  }, [issueSel, rawMonth, manifest]);

  const ensureMonths = useCallback(async (months: string[], force = false) => {
    const reqId = ++reqIdRef.current;
    const needed = months.filter((m) => m && (force || !getCachedMonths().has(m)));
    if (!needed.length) {
      setLoadedMonths(new Map(getCachedMonths()));
      setError("");
      return;
    }
    setLoadingMonths(true);
    try {
      const settled = await Promise.allSettled(needed.map((m) => fetchMonthShard(m, force)));
      if (reqId !== reqIdRef.current) return;
      const failedCount = settled.filter((r) => r.status === "rejected").length;
      setLoadedMonths(new Map(getCachedMonths()));
      if (failedCount > 0 && failedCount === needed.length) {
        setError("加载历史数据失败，请稍后重试");
      } else if (failedCount > 0) {
        setError(`部分月份分片（${failedCount} 个）加载失败，已展示其余已成功加载的历史`);
      } else {
        setError("");
      }
    } finally {
      if (reqId === reqIdRef.current) setLoadingMonths(false);
    }
  }, []);

  // 初始化 + 搜索词自动并发拉齐全库（按有效月份校验，拒绝非法 ?month= 报 404）
  useEffect(() => {
    let active = true;
    fetchManifest(dataVersion > 0)
      .then(async (m) => {
        if (!active) return;
        setManifest(m);
        if (q || issueSel === "legacy") {
          await ensureMonths(m.months.map((x) => x.month), dataVersion > 0);
        } else {
          const validMonths = new Set(m.months.map((x) => x.month));
          const candidate = issueSel && issueSel !== "legacy" ? issueSel.slice(0, 7) : rawMonth;
          const target = (candidate && validMonths.has(candidate) ? candidate : m.months[0]?.month) ?? "";
          if (target) await ensureMonths([target], dataVersion > 0);
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "加载历史目录失败");
      });
    return () => {
      active = false;
    };
  }, [q, issueSel, rawMonth, dataVersion, ensureMonths]);

  const withParams = useCallback(
    (patch: Record<string, string | null>) => {
      const next = new URLSearchParams();
      if (q) next.set("q", q);
      if (sort === "relevance") next.set("sort", "relevance");
      if (rawMonth) next.set("month", rawMonth);
      if (issueSel) next.set("issue", issueSel);
      if (hideDown) next.set("nodown", "1");
      if (hideBlock) next.set("noblock", "1");
      if (page > 1) next.set("page", String(page));
      for (const [k, v] of Object.entries(patch)) {
        if (v === null) next.delete(k);
        else next.set(k, v);
      }
      const s = next.toString();
      return s ? `/archive?${s}` : "/archive";
    },
    [q, sort, rawMonth, issueSel, hideDown, hideBlock, page],
  );

  const deletedSet = useMemo(() => new Set(state.deleted), [state.deleted]);

  // 决定当前视图作用域：搜索/查看更早时查全库，平时只看当前选中月份（丝滑不卡顿）
  const scopedItems = useMemo(() => {
    const map = new Map<string, BriefItem>();
    const sourceLists = q || issueSel === "legacy"
      ? [...loadedMonths.values()]
      : activeMonth && loadedMonths.has(activeMonth)
        ? [loadedMonths.get(activeMonth)!]
        : [];
    for (const list of sourceLists) {
      for (const it of list) {
        if (!it.dupOf && !deletedSet.has(it.link)) {
          map.set(it.link, applyLocalTranslation(it, localTranslations[it.link]));
        }
      }
    }
    return [...map.values()];
  }, [loadedMonths, deletedSet, q, issueSel, activeMonth, localTranslations]);

  const filtered = useMemo(() => {
    const needle = q.toLowerCase();
    const list = scopedItems.filter((it) => {
      if (issueSel === "legacy") {
        if (it.issue) return false;
      } else if (issueSel && it.issue !== issueSel) {
        return false;
      }
      if (hideDown && state.feedback[it.link]?.verdict === "down") return false;
      if (hideBlock && titleMatchesBlocklist(it, state.settings.blockedKeywords)) return false;
      if (needle) {
        const inTitle = (it.zh ?? "").toLowerCase().includes(needle) || it.title.toLowerCase().includes(needle);
        const inSummary = (it.summary ?? "").toLowerCase().includes(needle);
        const inPoints = (it.points ?? "").toLowerCase().includes(needle);
        if (!inTitle && !inSummary && !inPoints) return false;
      }
      return true;
    });

    if (sort === "relevance" && needle) {
      const titleHit = (it: BriefItem) =>
        (it.zh ?? "").toLowerCase().includes(needle) || it.title.toLowerCase().includes(needle);
      list.sort((a, b) =>
        (titleHit(b) ? 1 : 0) - (titleHit(a) ? 1 : 0) ||
        (b.score ?? 0) - (a.score ?? 0) ||
        (b.date ?? "").localeCompare(a.date ?? ""),
      );
    } else {
      list.sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "") || b.link.localeCompare(a.link));
    }
    return list;
  }, [scopedItems, issueSel, hideDown, hideBlock, q, sort, state.feedback, state.settings.blockedKeywords]);

  const offset = (page - 1) * PAGE_SIZE;
  const pageItems = filtered.slice(offset, offset + PAGE_SIZE);
  const hasOlder = page * PAGE_SIZE < filtered.length;

  const unreadLinks = useMemo(
    () => filtered.filter((it) => itemStatusOf(it.link, state.status) === "unread").map((it) => it.link),
    [filtered, state.status],
  );
  const downedLinks = useMemo(
    () => scopedItems.filter((it) => state.feedback[it.link]?.verdict === "down").map((it) => it.link),
    [scopedItems, state.feedback],
  );

  // 已加载月份的实时未删统计（修复删除单条/整天后，月份与日期胶囊数字不扣减的 Bug）
  const { liveMonthCounts, liveIssueCounts } = useMemo(() => {
    const mCounts = new Map<string, number>();
    const iCounts = new Map<string, number>();
    for (const [month, list] of loadedMonths.entries()) {
      let mc = 0;
      for (const it of list) {
        if (it.dupOf || deletedSet.has(it.link)) continue;
        mc += 1;
        if (it.issue) iCounts.set(it.issue, (iCounts.get(it.issue) ?? 0) + 1);
      }
      mCounts.set(month, mc);
    }
    return { liveMonthCounts: mCounts, liveIssueCounts: iCounts };
  }, [loadedMonths, deletedSet]);

  // 当前月份下的日期胶囊（实时扣减已删条目，删光整天后自动隐藏该日胶囊）
  const monthIssues = useMemo(() => {
    if (!manifest || !activeMonth) return [];
    const monthLoaded = loadedMonths.has(activeMonth);
    return manifest.issues
      .filter((x) => x.month === activeMonth)
      .map((x) => ({
        ...x,
        liveCount: monthLoaded ? (liveIssueCounts.get(x.issue) ?? 0) : x.count,
      }))
      .filter((x) => x.liveCount > 0 || x.issue === issueSel);
  }, [manifest, activeMonth, loadedMonths, liveIssueCounts, issueSel]);

  const liveTotalItems = useMemo(() => {
    if (!manifest) return 0;
    let total = 0;
    for (const { month, count } of manifest.months) {
      total += loadedMonths.has(month) ? (liveMonthCounts.get(month) ?? 0) : count;
    }
    return total;
  }, [manifest, loadedMonths, liveMonthCounts]);

  const handleDeleteIssue = useCallback(
    (targetIssue: string) => {
      const targetLinks = scopedItems
        .filter((it) => (targetIssue === "更早" || targetIssue === "legacy" ? !it.issue : it.issue === targetIssue))
        .map((it) => it.link);
      if (!targetLinks.length) return;
      const label = targetIssue === "更早" || targetIssue === "legacy" ? "更早（未分期）" : `${targetIssue} 全天`;
      if (!window.confirm(`确定在本地移除「${label}」的全部 ${targetLinks.length} 条历史记录？（移除后可点底部撤销或去设置页恢复）`)) {
        return;
      }
      deleteItems(targetLinks, `${label}（${targetLinks.length} 条）`);
      if (issueSel && (issueSel === targetIssue || (issueSel === "legacy" && targetIssue === "更早"))) {
        router.push(withParams({ issue: null, page: null }));
      }
    },
    [scopedItems, deleteItems, issueSel, router, withParams],
  );

  const legacyCount = useMemo(() => {
    if (!manifest) return 0;
    const datedSum = manifest.issues.reduce((s, x) => s + x.count, 0);
    return Math.max(0, manifest.totalItems - datedSum);
  }, [manifest]);

  const entries = useMemo(() => {
    const groups = new Map<string, BriefItem[]>();
    for (const it of pageItems) {
      const key = it.issue ?? "更早";
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(it);
    }
    return [...groups.entries()].sort((a, b) => {
      if (a[0] === "更早") return 1;
      if (b[0] === "更早") return -1;
      return a[0] > b[0] ? -1 : 1;
    });
  }, [pageItems]);

  if (!manifest && !error) return <Loading />;

  function onSearchSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const val = String(new FormData(e.currentTarget).get("q") ?? "").trim();
    router.push(withParams({ q: val || null, issue: null, page: null }));
  }

  return (
    <div>
      <header className="border-b border-line pb-4">
        <p className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.22em] text-amber-700">
          <IconCalendar className="h-4 w-4" />
          Archive
        </p>
        <h1 className="mt-1 font-serif text-2xl font-semibold tracking-tight text-ink">
          历史合订本
          <span className="ml-2 align-middle font-sans text-xs font-normal text-muted">
            {q ? (
              <>全库搜到「{q}」共 {filtered.length} 条{loadingMonths ? "（检索中…）" : ""}</>
            ) : issueSel === "legacy" ? (
              <>更早未分期 · {filtered.length} 条</>
            ) : issueSel ? (
              <>{issueSel} 期 · {filtered.length} 条</>
            ) : (
              <>{activeMonth} · {filtered.length} 条（全库共 {liveTotalItems} 条）</>
            )}
          </span>
        </h1>

        <form onSubmit={onSearchSubmit} className="mt-3 flex gap-2">
          <div className="relative flex-1">
            <IconSearch className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
            <input
              key={q}
              type="search"
              name="q"
              defaultValue={q}
              placeholder="全库毫秒搜索标题、摘要或精简版，如 Kimi、免费额度、Claude"
              aria-label="搜索全部历史条目"
              className="w-full rounded-full border border-line bg-white py-2 pl-9 pr-3 text-sm text-ink outline-none placeholder:text-muted/70 focus:border-amber-400 focus:ring-2 focus:ring-amber-100"
            />
          </div>
          <button
            type="submit"
            className="shrink-0 rounded-full bg-ink px-4 py-2 text-sm font-medium text-paper transition-colors hover:bg-ink-soft"
          >
            全库搜索
          </button>
        </form>

        {/* 按月一级导航 + 当月日期胶囊（干净直观，支持 270 条早期未分期数据直达） */}
        {!q && manifest && manifest.months.length > 0 ? (
          <div className="mt-3 space-y-2">
            <nav aria-label="按月份浏览" className="flex flex-wrap items-center gap-1.5">
              {manifest.months.map(({ month, count }) => {
                const isActive = issueSel !== "legacy" && activeMonth === month;
                const shownMonthCount = loadedMonths.has(month) ? (liveMonthCounts.get(month) ?? 0) : count;
                return (
                  <Link
                    key={month}
                    href={withParams({ month, issue: null, page: null })}
                    className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                      isActive
                        ? "bg-amber-500 text-white shadow-sm"
                        : "border border-line bg-white text-ink-soft hover:border-amber-300 hover:text-amber-800"
                    }`}
                  >
                    {month}
                    <span className="ml-1 opacity-75">{shownMonthCount}</span>
                  </Link>
                );
              })}
              {legacyCount > 0 ? (
                <Link
                  href={withParams({ issue: "legacy", month: null, page: null })}
                  className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                    issueSel === "legacy"
                      ? "bg-amber-500 text-white shadow-sm"
                      : "border border-line bg-white text-ink-soft hover:border-amber-300 hover:text-amber-800"
                  }`}
                >
                  更早未分期
                  <span className="ml-1 opacity-75">{legacyCount}</span>
                </Link>
              ) : null}
            </nav>

            {issueSel !== "legacy" && monthIssues.length > 0 ? (
              <nav aria-label="按日期浏览" className="flex flex-wrap gap-1.5">
                <Link
                  href={withParams({ issue: null, month: activeMonth, page: null })}
                  className={`rounded-full px-2.5 py-1 text-xs transition-colors ${
                    !issueSel
                      ? "bg-ink text-paper"
                      : "border border-line bg-white text-ink-soft hover:border-amber-300"
                  }`}
                >
                  全月
                </Link>
                {monthIssues.map(({ issue, liveCount }) => (
                  <Link
                    key={issue}
                    href={withParams({ issue, month: activeMonth, page: null })}
                    className={`rounded-full px-2.5 py-1 text-xs transition-colors ${
                      issueSel === issue
                        ? "bg-ink text-paper"
                        : "border border-line bg-white text-ink-soft hover:border-amber-300 hover:text-amber-800"
                    }`}
                  >
                    {issue.slice(8)}日
                    <span className="ml-0.5 opacity-60">{liveCount}</span>
                  </Link>
                ))}
              </nav>
            ) : null}
          </div>
        ) : null}

        {/* 统一筛选工具条：搜索态也保留隐藏点踩/屏蔽词开关 */}
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted">
          {q ? (
            <>
              <span className="inline-flex overflow-hidden rounded-full border border-line">
                <Link
                  href={withParams({ sort: null, page: null })}
                  className={`px-2.5 py-1 ${sort === "time" ? "bg-ink text-paper" : "bg-white text-ink-soft hover:text-amber-800"}`}
                >
                  按时间
                </Link>
                <Link
                  href={withParams({ sort: "relevance", page: null })}
                  className={`px-2.5 py-1 ${sort === "relevance" ? "bg-ink text-paper" : "bg-white text-ink-soft hover:text-amber-800"}`}
                >
                  按相关度
                </Link>
              </span>
              <Link href="/archive" className="text-amber-800 underline underline-offset-2 hover:text-amber-900">
                清除搜索
              </Link>
            </>
          ) : unreadLinks.length > 0 ? (
            <MarkAllReadButton
              links={unreadLinks}
              scopeLabel={
                issueSel === "legacy"
                  ? "更早未分期"
                  : issueSel
                    ? `${issueSel} 期`
                    : `${activeMonth} 月`
              }
            />
          ) : null}

          <Link
            href={withParams({ nodown: hideDown ? null : "1", page: null })}
            className={`rounded-full border px-2.5 py-1 transition-colors ${
              hideDown
                ? "border-rose-200 bg-rose-50 text-rose-700"
                : "border-line bg-white text-ink-soft hover:border-amber-300 hover:text-amber-800"
            }`}
          >
            {hideDown ? "已隐藏点踩 ✓" : "隐藏点踩"}
          </Link>
          <Link
            href={withParams({ noblock: hideBlock ? null : "1", page: null })}
            className={`rounded-full border px-2.5 py-1 transition-colors ${
              hideBlock
                ? "border-rose-200 bg-rose-50 text-rose-700"
                : "border-line bg-white text-ink-soft hover:border-amber-300 hover:text-amber-800"
            }`}
          >
            {hideBlock ? "已隐藏屏蔽词 ✓" : "屏蔽词也隐藏"}
          </Link>
          {!q ? <DeleteDownvotedButton links={downedLinks} /> : null}
          {!q && issueSel && filtered.length > 0 ? (
            <button
              type="button"
              onClick={() => handleDeleteIssue(issueSel)}
              className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50/70 px-2.5 py-1 text-xs font-medium text-rose-700 transition-colors hover:bg-rose-100"
            >
              <IconTrash className="h-3.5 w-3.5" />
              删除 {issueSel === "legacy" ? "更早未分期" : `${issueSel} 全天`}（{filtered.length}）
            </button>
          ) : null}
        </div>
      </header>

      {error ? <p className="mt-4 text-sm text-rose-600">{error}</p> : null}

      {loadingMonths && pageItems.length === 0 ? (
        <div className="mt-6">
          <Loading />
        </div>
      ) : null}

      {pageItems.length === 0 && !loadingMonths && (
        <p className="mt-6 text-sm text-muted">
          {q ? <>全库没有找到与「{q}」相关的条目，换个关键词试试？</> : <>当前范围暂无历史条目。</>}
        </p>
      )}

      {entries.map(([issue, list]) => (
        <section key={issue} className="mt-8">
          {(!issueSel || issueSel === "legacy") && (
            <div className="sticky top-[61px] z-30 -mx-1 flex items-center justify-between gap-3 border-b border-line bg-paper/90 px-1 py-2.5 backdrop-blur">
              <div className="flex items-baseline gap-3">
                <h2 className="font-serif text-lg font-semibold tracking-tight text-ink">
                  {issue === "更早" ? "更早（未分期）" : issue}
                </h2>
                <span className="text-[11px] text-muted">
                  {!q && issue !== "更早" && liveIssueCounts.has(issue)
                    ? `当天共 ${liveIssueCounts.get(issue)} 条`
                    : `本页 ${list.length} 条`}
                </span>
              </div>
              {!q ? (
                <button
                  type="button"
                  onClick={() => handleDeleteIssue(issue)}
                  className="inline-flex items-center gap-1 rounded-full border border-line bg-white px-2.5 py-1 text-[11px] text-muted transition-colors hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700"
                  title={`删除 ${issue === "更早" ? "更早未分期" : `${issue} 这一整天`} 的全部历史记录`}
                >
                  <IconTrash className="h-3 w-3" />
                  删除当天
                </button>
              ) : null}
            </div>
          )}
          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            {list.map((it) => (
              <ItemCard key={it.link} item={it} highlight={q || undefined} />
            ))}
          </div>
        </section>
      ))}

      {filtered.length > PAGE_SIZE ? (
        <nav className="mt-10 flex items-center justify-between gap-3 border-t border-line pt-4 text-sm">
          {page > 1 ? (
            <Link
              href={withParams({ page: String(page - 1) })}
              className="inline-flex items-center gap-1 rounded-full border border-line bg-white px-4 py-2 text-ink-soft hover:border-amber-300 hover:text-amber-800"
            >
              <IconChevronDown className="h-4 w-4 rotate-90" />
              较新的一页
            </Link>
          ) : (
            <span />
          )}
          <span className="text-xs text-muted">
            第 {page} / {Math.ceil(filtered.length / PAGE_SIZE)} 页
          </span>
          {hasOlder ? (
            <Link
              href={withParams({ page: String(page + 1) })}
              className="inline-flex items-center gap-1 rounded-full border border-line bg-white px-4 py-2 text-ink-soft hover:border-amber-300 hover:text-amber-800"
            >
              更早的一页
              <IconChevronDown className="h-4 w-4 -rotate-90" />
            </Link>
          ) : (
            <span className="text-xs text-muted">已是末页</span>
          )}
        </nav>
      ) : null}
    </div>
  );
}

export default function ArchivePage() {
  return (
    <Suspense fallback={<Loading />}>
      <ArchiveContent />
    </Suspense>
  );
}
