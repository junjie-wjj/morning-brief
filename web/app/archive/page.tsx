"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { itemStatusOf, titleMatchesBlocklist } from "@/lib/client-filters";
import { fetchManifest, fetchMonthShard, getCachedManifest, getCachedMonths } from "@/lib/data-client";
import type { BriefItem, ManifestPayload } from "@/lib/types";
import { useAppStore } from "../providers";
import ItemCard from "../components/ItemCard";
import MarkAllReadButton from "../components/MarkAllReadButton";
import DeleteDownvotedButton from "../components/DeleteDownvotedButton";
import Loading from "../loading";
import { IconCalendar, IconChevronDown, IconSearch } from "../components/Icons";

const PAGE_SIZE = 40;

function ArchiveContent() {
  const router = useRouter();
  const params = useSearchParams();
  const { state, dataVersion } = useAppStore();

  const q = (params.get("q") ?? "").trim().slice(0, 80);
  const sort = params.get("sort") === "relevance" ? "relevance" : "time";
  const hideDown = params.get("nodown") === "1";
  const hideBlock = params.get("noblock") === "1";
  const rawIssue = params.get("issue") ?? "";
  const issueSel = /^\d{4}-\d{2}-\d{2}$/.test(rawIssue) ? rawIssue : "";
  const page = Math.max(1, Number(params.get("page")) || 1);

  const [manifest, setManifest] = useState<ManifestPayload | null>(() => getCachedManifest());
  const [loadedMonths, setLoadedMonths] = useState<Map<string, BriefItem[]>>(() => new Map(getCachedMonths()));
  const [loadingMonths, setLoadingMonths] = useState(false);
  const [error, setError] = useState("");

  const ensureMonths = useCallback(async (months: string[], force = false) => {
    const needed = months.filter((m) => force || !getCachedMonths().has(m));
    if (!needed.length) {
      setLoadedMonths(new Map(getCachedMonths()));
      return;
    }
    setLoadingMonths(true);
    try {
      await Promise.all(needed.map((m) => fetchMonthShard(m, force)));
      setLoadedMonths(new Map(getCachedMonths()));
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载历史分片失败");
    } finally {
      setLoadingMonths(false);
    }
  }, []);

  // 初始化：先拉 1KB manifest，再按需加载目标月份（仅拉最新 1 个月或指定日期所在月）
  useEffect(() => {
    let active = true;
    fetchManifest(dataVersion > 0)
      .then(async (m) => {
        if (!active) return;
        setManifest(m);
        const targetMonth = issueSel ? issueSel.slice(0, 7) : m.months[0]?.month;
        if (targetMonth) {
          await ensureMonths([targetMonth], dataVersion > 0);
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "加载历史目录失败");
      });
    return () => {
      active = false;
    };
  }, [issueSel, dataVersion, ensureMonths]);

  // 翻页触达已加载末尾时自动预加载下一个更早月份
  const loadedMonthCount = manifest
    ? manifest.months.filter((m) => loadedMonths.has(m.month)).length
    : 0;
  const hasUnloadedMonths = Boolean(manifest && loadedMonthCount < manifest.months.length);

  const loadAllMonths = useCallback(async () => {
    if (!manifest) return;
    await ensureMonths(manifest.months.map((m) => m.month));
  }, [manifest, ensureMonths]);

  const loadMoreMonth = useCallback(async () => {
    if (!manifest) return;
    const next = manifest.months.find((m) => !loadedMonths.has(m.month));
    if (next) await ensureMonths([next.month]);
  }, [manifest, loadedMonths, ensureMonths]);

  const withParams = useCallback(
    (patch: Record<string, string | null>) => {
      const next = new URLSearchParams();
      if (q) next.set("q", q);
      if (sort === "relevance") next.set("sort", "relevance");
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
    [q, sort, issueSel, hideDown, hideBlock, page],
  );

  const deletedSet = useMemo(() => new Set(state.deleted), [state.deleted]);

  const allLoadedItems = useMemo(() => {
    const map = new Map<string, BriefItem>();
    for (const list of loadedMonths.values()) {
      for (const it of list) {
        if (!it.dupOf && !deletedSet.has(it.link)) map.set(it.link, it);
      }
    }
    return [...map.values()];
  }, [loadedMonths, deletedSet]);

  const filtered = useMemo(() => {
    const needle = q.toLowerCase();
    const list = allLoadedItems.filter((it) => {
      if (issueSel && it.issue !== issueSel) return false;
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
  }, [allLoadedItems, issueSel, hideDown, hideBlock, q, sort, state.feedback, state.settings.blockedKeywords]);

  const offset = (page - 1) * PAGE_SIZE;
  const pageItems = filtered.slice(offset, offset + PAGE_SIZE);
  const hasOlderInLoaded = page * PAGE_SIZE < filtered.length;

  // 若用户在当前已加载页翻到最后一页且还有更早月份未加载，自动再拉一个月
  useEffect(() => {
    if (!manifest || issueSel || hasOlderInLoaded || !hasUnloadedMonths || page <= 1) return;
    const next = manifest.months.find((m) => !getCachedMonths().has(m.month));
    if (!next) return;
    let active = true;
    fetchMonthShard(next.month)
      .then(() => {
        if (active) setLoadedMonths(new Map(getCachedMonths()));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [manifest, issueSel, hasOlderInLoaded, hasUnloadedMonths, page]);

  const unreadLinks = useMemo(
    () =>
      filtered
        .filter((it) => itemStatusOf(it.link, state.status) === "unread")
        .map((it) => it.link),
    [filtered, state.status],
  );

  const downedLinks = useMemo(
    () =>
      allLoadedItems
        .filter((it) => state.feedback[it.link]?.verdict === "down")
        .map((it) => it.link),
    [allLoadedItems, state.feedback],
  );

  const entries = useMemo(() => {
    const groups = new Map<string, BriefItem[]>();
    for (const it of pageItems) {
      const key = it.issue ?? "更早";
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(it);
    }
    return [...groups.entries()].sort((a, b) => (a[0] > b[0] ? -1 : 1));
  }, [pageItems]);

  if (!manifest && !error) return <Loading />;

  function onSearchSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const val = String(new FormData(e.currentTarget).get("q") ?? "").trim();
    router.push(withParams({ q: val || null, page: null }));
  }

  return (
    <div>
      <header className="border-b border-line pb-4">
        <p className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.22em] text-amber-700">
          <IconCalendar className="h-4 w-4" />
          Archive
        </p>
        <h1 className="mt-1 font-serif text-2xl font-semibold tracking-tight text-ink">
          历史
          <span className="ml-2 align-middle font-sans text-xs font-normal text-muted">
            {q ? (
              <>与「{q}」相关 · 已加载 {filtered.length} 条{filtered.length > PAGE_SIZE ? ` · 第 ${page} 页` : ""}</>
            ) : issueSel ? (
              <>{issueSel} 期 · {filtered.length} 条</>
            ) : (
              <>
                第 {page} 页 · 已加载 {filtered.length} 条
                {manifest && manifest.totalItems > filtered.length ? `（全库共 ${manifest.totalItems} 条）` : ""}
              </>
            )}
          </span>
        </h1>

        {!q && manifest && manifest.issues.length > 0 && (
          <nav aria-label="按期号浏览" className="-mx-1 mt-3 flex gap-1.5 overflow-x-auto px-1 pb-1">
            <Link
              href={withParams({ issue: null, page: null })}
              className={`shrink-0 rounded-full px-3 py-1.5 text-xs transition-colors ${
                issueSel
                  ? "border border-line bg-white text-ink-soft hover:border-amber-300"
                  : "bg-ink text-paper"
              }`}
            >
              全部
            </Link>
            {manifest.issues.map(({ issue, count }) => (
              <Link
                key={issue}
                href={withParams({ issue, page: null })}
                className={`shrink-0 rounded-full px-3 py-1.5 text-xs transition-colors ${
                  issueSel === issue
                    ? "bg-ink text-paper"
                    : "border border-line bg-white text-ink-soft hover:border-amber-300 hover:text-amber-800"
                }`}
              >
                {issue.slice(5).replace("-", "/")}
                <span className="ml-1 opacity-60">{count}</span>
              </Link>
            ))}
          </nav>
        )}

        <form onSubmit={onSearchSubmit} className="mt-3 flex gap-2">
          <div className="relative flex-1">
            <IconSearch className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
            <input
              key={q}
              type="search"
              name="q"
              defaultValue={q}
              placeholder="本地毫秒级搜索标题、摘要或原文精简版，如 Kimi、免费额度、Claude"
              aria-label="搜索历史条目"
              className="w-full rounded-full border border-line bg-white py-2 pl-9 pr-3 text-sm text-ink outline-none placeholder:text-muted/70 focus:border-amber-400 focus:ring-2 focus:ring-amber-100"
            />
          </div>
          <button
            type="submit"
            className="shrink-0 rounded-full bg-ink px-4 py-2 text-sm font-medium text-paper transition-colors hover:bg-ink-soft"
          >
            搜索
          </button>
        </form>

        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted">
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
              {hasUnloadedMonths ? (
                <button
                  type="button"
                  disabled={loadingMonths}
                  onClick={loadAllMonths}
                  className="rounded-full border border-amber-300 bg-amber-50 px-2.5 py-1 text-amber-800 hover:bg-amber-100"
                >
                  {loadingMonths ? "加载中…" : `加载全部 ${manifest?.months.length} 个月分片全库搜索`}
                </button>
              ) : null}
              <Link href="/archive" className="text-amber-800 underline underline-offset-2 hover:text-amber-900">
                清除搜索
              </Link>
            </>
          ) : (
            <>
              {unreadLinks.length > 0 ? (
                <MarkAllReadButton
                  links={unreadLinks}
                  scopeLabel={issueSel ? `${issueSel} 期` : "当前已加载范围"}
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
                {hideDown ? "已隐藏点踩条目 ✓" : "隐藏点踩条目"}
              </Link>
              <Link
                href={withParams({ noblock: hideBlock ? null : "1", page: null })}
                className={`rounded-full border px-2.5 py-1 transition-colors ${
                  hideBlock
                    ? "border-rose-200 bg-rose-50 text-rose-700"
                    : "border-line bg-white text-ink-soft hover:border-amber-300 hover:text-amber-800"
                }`}
              >
                {hideBlock ? "已隐藏屏蔽词条目 ✓" : "屏蔽词也隐藏"}
              </Link>
              <DeleteDownvotedButton links={downedLinks} />
              {hasUnloadedMonths && !issueSel ? (
                <button
                  type="button"
                  disabled={loadingMonths}
                  onClick={loadAllMonths}
                  className="rounded-full border border-line bg-white px-2.5 py-1 text-ink-soft hover:border-amber-300 hover:text-amber-800"
                >
                  {loadingMonths ? "加载更早月份…" : `加载全部月份（已载 ${loadedMonthCount}/${manifest?.months.length}）`}
                </button>
              ) : null}
              {issueSel ? (
                <Link href="/archive" className="text-amber-800 underline underline-offset-2 hover:text-amber-900">
                  查看全部
                </Link>
              ) : null}
            </>
          )}
        </div>
      </header>

      {error ? <p className="mt-4 text-sm text-rose-600">{error}</p> : null}

      {pageItems.length === 0 && !loadingMonths && (
        <p className="mt-6 text-sm text-muted">
          {q ? <>没有在已加载月份中找到与「{q}」相关的条目。</> : <>还没有历史数据。</>}
        </p>
      )}

      {entries.map(([issue, list]) => (
        <section key={issue} className="mt-8">
          {!issueSel && (
            <div className="sticky top-[61px] z-30 -mx-1 flex items-baseline gap-3 border-b border-line bg-paper/90 px-1 py-2.5 backdrop-blur">
              <h2 className="font-serif text-lg font-semibold tracking-tight text-ink">
                {issue === "更早" ? "更早（未分期）" : issue}
              </h2>
              <span className="text-[11px] text-muted">本页 {list.length} 条</span>
            </div>
          )}
          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            {list.map((it) => (
              <ItemCard key={it.link} item={it} highlight={q || undefined} />
            ))}
          </div>
        </section>
      ))}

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
        {hasOlderInLoaded ? (
          <Link
            href={withParams({ page: String(page + 1) })}
            className="inline-flex items-center gap-1 rounded-full border border-line bg-white px-4 py-2 text-ink-soft hover:border-amber-300 hover:text-amber-800"
          >
            更早的一页
            <IconChevronDown className="h-4 w-4 -rotate-90" />
          </Link>
        ) : hasUnloadedMonths && !issueSel ? (
          <button
            type="button"
            disabled={loadingMonths}
            onClick={loadMoreMonth}
            className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-4 py-2 text-amber-800 hover:bg-amber-100"
          >
            {loadingMonths ? "加载更早月份中…" : "加载更早月份"}
          </button>
        ) : (
          <span className="text-xs text-muted">已经是最后一页</span>
        )}
      </nav>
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
