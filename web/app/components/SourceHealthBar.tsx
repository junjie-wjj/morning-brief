"use client";

import { useState } from "react";
import type { SourceHealthItem } from "@/lib/types";
import { IconChevronDown } from "./Icons";

/** 信源健康状态紧凑栏：一眼看出今日各源抓回条数、报错与连续 0 条金丝雀告警 */
export default function SourceHealthBar({ items }: { items?: SourceHealthItem[] }) {
  const [open, setOpen] = useState(false);
  if (!items || items.length === 0) return null;

  const okCount = items.filter((x) => x.status === "ok").length;
  const warnCount = items.filter((x) => x.status === "warn").length;
  const errCount = items.filter((x) => x.status === "error").length;

  const dotClass =
    errCount > 0 ? "bg-rose-500" : warnCount > 0 ? "bg-amber-500" : "bg-emerald-500";

  return (
    <section className="mt-10 rounded-2xl border border-line bg-white/75 shadow-soft">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left text-xs text-muted hover:text-ink"
      >
        <span className="flex items-center gap-2">
          <span className={`h-2 w-2 rounded-full ${dotClass}`} />
          <span className="font-medium text-ink-soft">
            今日信源健康：{okCount}/{items.length} 正常
          </span>
          {warnCount > 0 ? (
            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10.5px] text-amber-800">
              {warnCount} 疑似失效
            </span>
          ) : null}
          {errCount > 0 ? (
            <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10.5px] text-rose-700">
              {errCount} 抓取失败
            </span>
          ) : null}
        </span>
        <span className="inline-flex items-center gap-1 text-[11px]">
          {open ? "收起明细" : "查看明细"}
          <IconChevronDown className={`h-3.5 w-3.5 transition-transform ${open ? "rotate-180" : ""}`} />
        </span>
      </button>

      {open ? (
        <div className="grid gap-2 border-t border-line/70 px-4 py-3 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((h) => (
            <div
              key={h.name}
              className="flex items-start justify-between gap-2 rounded-xl border border-line/70 bg-paper/50 px-3 py-2 text-xs"
            >
              <div className="min-w-0">
                <p className="flex items-center gap-1.5 font-medium text-ink">
                  <span
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                      h.status === "ok"
                        ? "bg-emerald-500"
                        : h.status === "warn"
                          ? "bg-amber-500"
                          : "bg-rose-500"
                    }`}
                  />
                  <span className="truncate">{h.name}</span>
                </p>
                {h.error ? (
                  <p className="mt-0.5 text-[11px] leading-4 text-rose-600">{h.error}</p>
                ) : null}
              </div>
              <span className="shrink-0 tabular-nums text-[11px] text-muted">{h.count} 条</span>
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}
