"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { applyLocalTranslation } from "@/lib/client-filters";
import { runOnDemandDeepRead } from "@/lib/deep-read";
import type { BriefItem } from "@/lib/types";
import { safeHref } from "@/lib/url-safety";
import { useAppStore } from "../providers";
import { IconExternal, IconSparkles, IconTrash } from "./Icons";

interface StructuredPoints {
  conclusion: string;
  facts: string[];
  numbers: string[];
  risks: string[];
}

/** 将「结论 / · 要点 / 数字 / 风险」文本解析为 4 块研报级可视化结构 */
function parseStructuredPoints(text: string): StructuredPoints {
  const out: StructuredPoints = { conclusion: "", facts: [], numbers: [], risks: [] };
  for (const raw of text.split("\n").map((s) => s.trim()).filter(Boolean)) {
    if (/^(?:结论|核心结论)[：:]/.test(raw)) {
      const val = raw.replace(/^(?:结论|核心结论)[：:]\s*/, "").trim();
      if (val) out.conclusion = out.conclusion ? `${out.conclusion} ${val}` : val;
    } else if (/^(?:数字|关键数字)[：:]/.test(raw)) {
      const val = raw.replace(/^(?:数字|关键数字)[：:]\s*/, "").trim();
      if (val) out.numbers.push(...val.split(/[；;]+/).map((x) => x.trim()).filter(Boolean));
    } else if (/^(?:风险|局限|注意)[：:]/.test(raw)) {
      const val = raw.replace(/^(?:风险|局限|注意)[：:]\s*/, "").trim();
      if (val) out.risks.push(...val.split(/[；;]+/).map((x) => x.trim()).filter(Boolean));
    } else {
      out.facts.push(raw.replace(/^[·•\-*]\s*/, "").trim());
    }
  }
  return out;
}

function FactLine({ line }: { line: string }) {
  // 支持「短小标题：具体内容」自动将小标题加粗高亮，3 秒扫清重点
  const m = line.match(/^([^：:]{2,14})[：:]\s*(.+)$/);
  if (!m) return <span>{line}</span>;
  return (
    <span>
      <strong className="font-semibold text-ink">{m[1]}：</strong>
      <span>{m[2]}</span>
    </span>
  );
}

/** 侧滑精读抽屉：支持预生成「原文精简版」与按需「⚡ AI 实时精读」，研报级 4 块清晰排版 */
export default function DeepReadDrawer() {
  const { activeDrawerItem, closeDrawer } = useAppStore();

  useEffect(() => {
    if (!activeDrawerItem) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeDrawer();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activeDrawerItem, closeDrawer]);

  if (!activeDrawerItem) return null;

  return <DeepReadDrawerBody key={activeDrawerItem.link} item={activeDrawerItem} />;
}

function DeepReadDrawerBody({ item: rawItem }: { item: BriefItem }) {
  const { state, closeDrawer, deleteItem, deepReadCache, localTranslations, saveDeepRead, browserAiConfig, localMode } =
    useAppStore();

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [needsKey, setNeedsKey] = useState(false);

  const item = applyLocalTranslation(rawItem, localTranslations[rawItem.link]);
  const cached = deepReadCache[item.link];
  const pointsText = item.points || cached?.points || "";
  const structured = pointsText ? parseStructuredPoints(pointsText) : null;
  const bodyChars = item.points ? item.bodyChars : cached?.bodyChars;
  const bodyVia = item.points ? item.bodyVia : cached?.bodyVia;
  const modelUsed = item.points ? "每日管线预生成" : cached?.model;
  const titleLang = state.settings.titleLang ?? "zh";
  const title = titleLang === "en" ? item.title : (item.zh ?? item.title);
  const href = safeHref(item.link);

  async function triggerDeepRead() {
    setLoading(true);
    setError("");
    setNeedsKey(false);
    try {
      const entry = await runOnDemandDeepRead(item, browserAiConfig, localMode);
      saveDeepRead(item.link, entry);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "实时精读失败";
      if (msg === "NEEDS_KEY") {
        setNeedsKey(true);
      } else {
        setError(msg);
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label="原文精读">
      <div className="fixed inset-0 bg-stone-900/25 backdrop-blur-[2px]" onClick={closeDrawer} />

      <aside className="relative z-10 flex h-full w-full max-w-xl flex-col border-l border-line bg-paper shadow-2xl">
        <header className="flex items-start justify-between gap-3 border-b border-line bg-white/90 px-5 py-4 backdrop-blur">
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.18em] text-amber-700">
              <IconSparkles className="h-3.5 w-3.5" />
              {pointsText ? "研报级原文精读" : "AI 按需实时精读"}
            </p>
            <h2 className="mt-1 font-serif text-lg font-semibold leading-snug text-ink">{title}</h2>
            <p className="mt-1 text-xs text-muted">
              {item.source}
              {item.tag ? ` · ${item.tag}` : ""}
              {item.score ? ` · ${item.score} 分` : ""}
            </p>
          </div>
          <button
            type="button"
            onClick={closeDrawer}
            aria-label="关闭精读面板"
            className="shrink-0 rounded-full border border-line bg-white px-3 py-1 text-xs text-muted transition-colors hover:border-amber-300 hover:text-ink"
          >
            关闭
          </button>
        </header>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-5">
          {item.summary ? (
            <div className="rounded-2xl border border-line bg-white p-4">
              <p className="text-[11px] font-semibold text-muted">导读摘要</p>
              <p className="mt-1.5 text-sm leading-6 text-ink-soft">{item.summary}</p>
            </div>
          ) : null}

          {structured ? (
            <div className="space-y-3.5">
              {/* 区块 1：核心结论高亮置顶卡 */}
              {structured.conclusion ? (
                <div className="rounded-2xl border border-amber-300/80 bg-gradient-to-br from-amber-50/90 via-amber-50/50 to-white p-4 shadow-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-amber-800">
                      <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                      一句话核心结论
                    </span>
                    {modelUsed ? <span className="text-[10.5px] text-amber-700/80">{modelUsed}</span> : null}
                  </div>
                  <p className="mt-2 text-[14.5px] font-semibold leading-6 text-ink">{structured.conclusion}</p>
                </div>
              ) : null}

              {/* 区块 2：编号核心事实列表 */}
              {structured.facts.length > 0 ? (
                <div className="rounded-2xl border border-line bg-white p-4 shadow-sm">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-soft">
                      核心事实要点（{structured.facts.length} 条）
                    </p>
                    {!structured.conclusion && modelUsed ? (
                      <span className="text-[10.5px] text-muted">{modelUsed}</span>
                    ) : null}
                  </div>
                  <ol className="mt-3 space-y-2.5">
                    {structured.facts.map((line, i) => (
                      <li key={i} className="flex items-start gap-2.5 text-[13.5px] leading-6 text-ink-soft">
                        <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-md bg-amber-100 font-mono text-[11px] font-bold text-amber-800">
                          {i + 1}
                        </span>
                        <div className="min-w-0 flex-1">
                          <FactLine line={line} />
                        </div>
                      </li>
                    ))}
                  </ol>
                </div>
              ) : null}

              {/* 区块 3：关键数字指标条 */}
              {structured.numbers.length > 0 ? (
                <div className="rounded-2xl border border-sky-200/80 bg-sky-50/70 p-3.5">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-sky-700">
                    📊 关键数字与规格
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {structured.numbers.map((num, i) => (
                      <span
                        key={i}
                        className="rounded-lg border border-sky-200/80 bg-white/90 px-2.5 py-1 text-xs leading-5 text-ink"
                      >
                        {num}
                      </span>
                    ))}
                  </div>
                </div>
              ) : null}

              {/* 区块 4：局限与风险警示条 */}
              {structured.risks.length > 0 ? (
                <div className="rounded-2xl border border-rose-200/80 bg-rose-50/70 p-3.5">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-rose-700">
                    ⚠ 局限与注意
                  </p>
                  <ul className="mt-1.5 space-y-1 text-xs leading-5 text-ink-soft">
                    {structured.risks.map((rk, i) => (
                      <li key={i} className="flex gap-1.5">
                        <span className="text-rose-500">·</span>
                        <span>{rk}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              <p className="px-1 text-[11px] text-muted">
                {bodyChars ? `已处理正文 ${bodyChars} 字` : ""}
                {bodyVia ? ` · 来源 ${bodyVia}` : ""}
                {item.pointsReason ? ` · ${item.pointsReason}` : ""}
                {!item.points && cached ? " · 已缓存在本地浏览器，下次 0ms 秒开" : ""}
              </p>
            </div>
          ) : (
            <div className="rounded-2xl border border-dashed border-amber-300/80 bg-white p-5 text-center">
              <IconSparkles className="mx-auto h-7 w-7 text-amber-500" />
              <p className="mt-2 text-sm font-medium text-ink">这篇还没有预生成精简版</p>
              <p className="mt-1 text-xs leading-5 text-muted">
                {localMode
                  ? "当前为本地模式，点击下方按钮将通过本机服务实时抓正文并用你的 AI 供应商提炼 4 块研报级要点（零跨域限制）。"
                  : "点击下方按钮，将使用你在设置页填写的个人免费 API Key 现场抓正文并提炼 4 块研报级要点（约 5–10 秒，结果自动缓存本地）。"}
              </p>
              <button
                type="button"
                disabled={loading}
                onClick={triggerDeepRead}
                className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-ink px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-stone-700 disabled:opacity-60"
              >
                <IconSparkles className="h-4 w-4 text-current" />
                {loading ? "正在抓取正文并提炼研报要点（约 5–10 秒）…" : "⚡ AI 实时精读这篇文章"}
              </button>
            </div>
          )}

          {/* 错误与缺 Key 提示置于公共区，避免点击底部「重新精读」报错时静默吞错 */}
          {needsKey ? (
            <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-left text-xs leading-5 text-amber-900">
              <p className="font-medium">尚未配置浏览器端精读 Key</p>
              <p className="mt-1 text-amber-800">
                为了不消耗站长公共额度，公开站按需实时精读需填入你自己的免费 Key（推荐 OpenRouter 或 DeepSeek，仅保存在你的浏览器本地）。
              </p>
              <Link
                href="/settings?tab=advanced"
                onClick={closeDrawer}
                className="mt-2 inline-block font-medium text-amber-900 underline underline-offset-2"
              >
                前往「设置 → AI 模型与高级」配置 Key →
              </Link>
            </div>
          ) : null}

          {error ? (
            <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-left text-xs leading-5 text-rose-700">
              ❌ {error}
            </p>
          ) : null}

          {item.zh && item.zh !== item.title ? (
            <p className="text-xs text-muted">原标题：{item.title}</p>
          ) : null}
        </div>

        <footer className="flex items-center justify-between gap-3 border-t border-line bg-white/90 px-5 py-3">
          <div className="flex items-center gap-3">
            {pointsText && !item.points ? (
              <button
                type="button"
                disabled={loading}
                onClick={triggerDeepRead}
                className="text-xs text-muted underline underline-offset-2 hover:text-ink disabled:opacity-60"
              >
                {loading ? "重新提炼中…" : "重新精读"}
              </button>
            ) : (
              <span className="text-[11px] text-muted">可自由划选复制要点</span>
            )}
            <button
              type="button"
              onClick={() => {
                deleteItem(item.link, title.slice(0, 18));
                closeDrawer();
              }}
              className="inline-flex items-center gap-1 rounded-full border border-line px-2.5 py-1 text-[11px] text-muted transition-colors hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700"
              title="在本地移除此条目（支持 4 秒撤销）"
            >
              <IconTrash className="h-3 w-3" />
              移除
            </button>
          </div>
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 rounded-full bg-amber-500 px-4 py-1.5 text-xs font-medium text-white shadow-sm transition-colors hover:bg-amber-600"
          >
            阅读原文
            <IconExternal className="h-3.5 w-3.5" />
          </a>
        </footer>
      </aside>
    </div>
  );
}
