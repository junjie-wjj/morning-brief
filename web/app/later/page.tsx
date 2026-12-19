"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { applyLocalTranslation } from "@/lib/client-filters";
import { fetchLatest, fetchManifest, fetchMonthShard, getCachedLatest, getCachedMonths } from "@/lib/data-client";
import { downloadTextFile, formatReadingListMarkdown } from "@/lib/export-markdown";
import type { BriefItem } from "@/lib/types";
import { useAppStore } from "../providers";
import ItemCard from "../components/ItemCard";
import { IconCalendar, IconNewspaper } from "../components/Icons";

export default function LaterPage() {
  const { state, dataVersion, clearReadLater, deepReadCache, localTranslations } = useAppStore();
  const [copiedMd, setCopiedMd] = useState(false);
  const [pool, setPool] = useState<Map<string, BriefItem>>(() => {
    const m = new Map<string, BriefItem>();
    for (const it of getCachedLatest()?.items ?? []) m.set(it.link, it);
    for (const list of getCachedMonths().values()) {
      for (const it of list) m.set(it.link, it);
    }
    return m;
  });
  const [loading, setLoading] = useState(false);
  // 记录已扫描全部分片的 dataVersion，彻底杜绝历史中已删链接触发无限死循环
  const scannedVersionRef = useRef<number>(-1);
  const poolRef = useRef(pool);

  const laterLinks = useMemo(() => {
    const deleted = new Set(state.deleted);
    return Object.entries(state.status)
      .filter(([link, st]) => st === "later" && !deleted.has(link))
      .map(([link]) => link);
  }, [state.status, state.deleted]);

  useEffect(() => {
    poolRef.current = pool;
  }, [pool]);

  useEffect(() => {
    let active = true;
    const missing = laterLinks.filter((l) => !poolRef.current.has(l));
    const versionChanged = dataVersion > 0 && scannedVersionRef.current !== dataVersion;
    if (!laterLinks.length) return;
    if (!missing.length && !versionChanged) return;
    if (scannedVersionRef.current === dataVersion) return;

    (async () => {
      setLoading(true);
      try {
        const nextPool = new Map(poolRef.current);
        const [latest, manifest] = await Promise.all([
          fetchLatest(dataVersion > 0).catch(() => null),
          fetchManifest(dataVersion > 0).catch(() => null),
        ]);
        for (const it of latest?.items ?? []) nextPool.set(it.link, it);

        if (manifest && (versionChanged || laterLinks.some((l) => !nextPool.has(l)))) {
          const settled = await Promise.allSettled(
            manifest.months.map((m) => fetchMonthShard(m.month, dataVersion > 0)),
          );
          for (const res of settled) {
            if (res.status === "fulfilled") {
              for (const it of res.value) nextPool.set(it.link, it);
            }
          }
        }
        scannedVersionRef.current = dataVersion;
        if (active && (versionChanged || nextPool.size !== poolRef.current.size)) {
          setPool(nextPool);
        }
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [laterLinks, dataVersion]);

  const items = useMemo(() => {
    return laterLinks
      .map((l) => pool.get(l))
      .filter((it): it is BriefItem => Boolean(it))
      .map((it) => applyLocalTranslation(it, localTranslations[it.link]))
      .sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
  }, [laterLinks, pool, localTranslations]);

  async function handleCopyMarkdown() {
    if (!items.length) return;
    const md = formatReadingListMarkdown(items, deepReadCache);
    try {
      await navigator.clipboard.writeText(md);
      setCopiedMd(true);
      setTimeout(() => setCopiedMd(false), 2500);
    } catch {
      /* 忽略剪贴板受限 */
    }
  }

  function handleDownloadMarkdown() {
    if (!items.length) return;
    const md = formatReadingListMarkdown(items, deepReadCache);
    const day = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Shanghai" });
    downloadTextFile(`ai-brief-later-${day}.md`, md);
  }

  function handleClear() {
    if (!window.confirm(`把全部 ${items.length} 条「稍后读」标为已读并清空列表？`)) return;
    clearReadLater();
  }

  return (
    <div className="mx-auto max-w-3xl">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-line pb-4">
        <div>
          <p className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.22em] text-amber-700">
            <IconCalendar className="h-4 w-4" />
            Reading List
          </p>
          <h1 className="mt-1 font-serif text-2xl font-semibold tracking-tight text-ink">
            稍后读
            <span className="ml-2 align-middle font-sans text-xs font-normal text-muted">
              {items.length} 条{loading ? "（加载历史中…）" : ""}
            </span>
          </h1>
        </div>
        {items.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleCopyMarkdown}
              className="rounded-full border border-amber-300 bg-white px-3 py-1.5 text-xs font-medium text-amber-800 transition-colors hover:bg-amber-50"
              title="0 Token 复制标准 Markdown 笔记（含已看过的精读要点）"
            >
              {copiedMd ? "✓ 已复制 Markdown" : "📋 复制 Markdown"}
            </button>
            <button
              type="button"
              onClick={handleDownloadMarkdown}
              className="rounded-full border border-line bg-white px-3 py-1.5 text-xs text-ink-soft transition-colors hover:border-amber-300 hover:text-amber-800"
              title="0 Token 下载为 .md 笔记文件"
            >
              ⬇ 下载 .md
            </button>
            <button
              type="button"
              onClick={handleClear}
              className="rounded-full border border-line bg-white px-3 py-1.5 text-xs text-ink-soft transition-colors hover:border-emerald-300 hover:text-emerald-700"
            >
              全部标为已读并清空
            </button>
          </div>
        ) : null}
      </header>
      {items.length === 0 && !loading && (
        <div className="mt-8 rounded-2xl border border-dashed border-line bg-white/60 px-6 py-12 text-center">
          <IconNewspaper className="mx-auto h-8 w-8 text-stone-300" />
          <p className="mt-3 text-sm text-muted">空空如也。在首页或历史页点「稍后读」就会出现在这里。</p>
        </div>
      )}
      <div className="mt-6 grid gap-4">
        {items.map((it) => (
          <ItemCard key={it.link} item={it} />
        ))}
      </div>
    </div>
  );
}
