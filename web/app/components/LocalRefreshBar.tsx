"use client";

import { useEffect, useRef, useState } from "react";
import { useAppStore } from "../providers";

interface LocalInfo {
  localMode: boolean;
  provider: string;
  model: string;
  hasFallback: boolean;
  hasTavily: boolean;
  refreshing: boolean;
  lastRunAt: string | null;
  lastRunOk: boolean | null;
  lastRunError: string;
  logTail: string[];
  scheduleTimes: string[];
}

/** 仅在本地一键启动版 / Docker 环境下展示：支持随时「立即抓取更新」与查看实时日志 */
export default function LocalRefreshBar() {
  const { localMode, bumpDataVersion } = useAppStore();
  const [info, setInfo] = useState<LocalInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const wasRefreshing = useRef(false);

  useEffect(() => {
    if (!localMode) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const poll = async () => {
      try {
        const res = await fetch("/api/local/info", { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as LocalInfo;
        if (!active) return;
        setInfo(data);
        if (wasRefreshing.current && !data.refreshing) {
          if (data.lastRunOk) {
            setNotice("抓取完成，已自动刷新最新简报！");
            bumpDataVersion();
          } else if (data.lastRunError) {
            setNotice(`抓取未完成：${data.lastRunError}`);
          }
        }
        wasRefreshing.current = data.refreshing;
        if (data.refreshing) {
          timer = setTimeout(poll, 2500);
        }
      } catch {
        // 静默忽略
      }
    };

    poll();
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, [localMode, busy, bumpDataVersion]);

  if (!localMode) return null;

  async function triggerRefresh() {
    setBusy(true);
    setNotice("");
    try {
      const res = await fetch("/api/local/refresh", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice(data?.error || `触发抓取失败（HTTP ${res.status}）`);
        return;
      }
      if (data.message) setNotice(data.message);
      wasRefreshing.current = true;
    } catch {
      setNotice("无法连接本地服务，请确认一键启动窗口仍在运行");
    } finally {
      setBusy(false);
    }
  }

  const refreshing = Boolean(info?.refreshing);
  const lastLog = info?.logTail?.length ? info.logTail[info.logTail.length - 1] : "";

  return (
    <div className="mt-3 flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-amber-200/80 bg-white px-4 py-2.5 text-xs shadow-soft">
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex flex-wrap items-center gap-2 text-ink-soft">
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
            ● 本地模式
          </span>
          {info ? (
            <span className="text-muted">
              AI：{info.provider}
              {info.hasFallback ? "（已配双保险备源）" : ""}
              {info.hasTavily ? " · Tavily 已开启" : ""}
              {info.scheduleTimes.length ? ` · 每日 ${info.scheduleTimes.join("/")} 自动抓` : " · 手动模式"}
            </span>
          ) : null}
        </div>
        {refreshing && lastLog ? (
          <p className="truncate text-[11px] text-amber-700">⏳ {lastLog}</p>
        ) : notice ? (
          <p className="text-[11px] text-amber-700">{notice}</p>
        ) : null}
      </div>

      <button
        type="button"
        disabled={refreshing || busy}
        onClick={triggerRefresh}
        className="shrink-0 rounded-full bg-ink px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-stone-700 disabled:opacity-60"
      >
        {refreshing ? "正在抓取最新资讯…" : "🔄 立即抓取更新"}
      </button>
    </div>
  );
}
