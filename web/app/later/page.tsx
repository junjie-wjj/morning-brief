"use client";

import { useEffect, useMemo, useState } from "react";
import { fetchLatest, fetchManifest, fetchMonthShard, getCachedLatest, getCachedMonths } from "@/lib/data-client";
import type { BriefItem } from "@/lib/types";
import { useAppStore } from "../providers";
import ItemCard from "../components/ItemCard";
import { IconCalendar, IconNewspaper } from "../components/Icons";

export default function LaterPage() {
  const { state, dataVersion } = useAppStore();
  const [pool, setPool] = useState<Map<string, BriefItem>>(() => {
    const m = new Map<string, BriefItem>();
    for (const it of getCachedLatest()?.items ?? []) m.set(it.link, it);
    for (const list of getCachedMonths().values()) {
      for (const it of list) m.set(it.link, it);
    }
    return m;
  });
  const [loading, setLoading] = useState(false);

  const laterLinks = useMemo(() => {
    const deleted = new Set(state.deleted);
    return Object.entries(state.status)
      .filter(([link, st]) => st === "later" && !deleted.has(link))
      .map(([link]) => link);
  }, [state.status, state.deleted]);

  // 若有「稍后读」链接不在已缓存数据中，按需逐月拉取历史分片补齐
  useEffect(() => {
    let active = true;
    const missing = laterLinks.filter((l) => !pool.has(l));
    if (!missing.length) return;

    (async () => {
      setLoading(true);
      try {
        const nextPool = new Map(pool);
        const latest = await fetchLatest(dataVersion > 0);
        for (const it of latest.items) nextPool.set(it.link, it);

        if (laterLinks.some((l) => !nextPool.has(l))) {
          const manifest = await fetchManifest(dataVersion > 0);
          for (const { month } of manifest.months) {
            const list = await fetchMonthShard(month);
            for (const it of list) nextPool.set(it.link, it);
            if (!laterLinks.some((l) => !nextPool.has(l))) break;
          }
        }
        if (active) setPool(nextPool);
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [laterLinks, dataVersion, pool]);

  const items = useMemo(() => {
    return laterLinks
      .map((l) => pool.get(l))
      .filter((it): it is BriefItem => Boolean(it))
      .sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
  }, [laterLinks, pool]);

  return (
    <div className="max-w-2xl">
      <header className="border-b border-line pb-4">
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
