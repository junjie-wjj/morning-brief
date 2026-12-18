"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { BROWSER_AI_PRESETS } from "@/lib/deep-read";
import {
  CANONICAL_TAGS,
  DEFAULT_SETTINGS,
  WATCH_TOPICS,
  type BrowserAiConfig,
  type FilterOptions,
  type Insights,
  type Settings,
} from "@/lib/types";
import { useAppStore } from "../providers";
import SyncSection from "../components/SyncSection";

type TabId = "reading" | "tracking" | "advanced";
type MultiField = "tags" | "sources" | "products";

function Section({
  title,
  hint,
  children,
}: {
  title: string;
  hint: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-2xl border border-line bg-white p-5 shadow-soft">
      <h2 className="text-sm font-semibold tracking-tight text-ink">{title}</h2>
      <p className="mt-1 text-xs leading-5 text-muted">{hint}</p>
      <div className="mt-3">{children}</div>
    </section>
  );
}

function Chip({
  checked,
  onChange,
  children,
}: {
  checked: boolean;
  onChange: () => void;
  children: React.ReactNode;
}) {
  return (
    <label
      className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1.5 text-[13px] transition-colors ${
        checked
          ? "border-amber-300 bg-amber-50 text-amber-900"
          : "border-line bg-white text-ink-soft hover:border-amber-200 hover:bg-amber-50/40"
      }`}
    >
      <input
        type="checkbox"
        checked={checked}
        onChange={onChange}
        className="h-3.5 w-3.5 rounded border-stone-300 accent-amber-600"
      />
      {children}
    </label>
  );
}

function LocalScheduleSection() {
  const { localMode } = useAppStore();
  const [timesText, setTimesText] = useState("07:00");
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState("");

  useEffect(() => {
    if (!localMode) return;
    let active = true;
    fetch("/api/local/info", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (active && d && Array.isArray(d.scheduleTimes)) {
          setTimesText(d.scheduleTimes.join(", "));
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [localMode]);

  if (!localMode) return null;

  async function saveSchedule() {
    setSaving(true);
    setMsg("");
    try {
      const res = await fetch("/api/local/schedule", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ times: timesText }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "保存失败");
      setTimesText((data.scheduleTimes || []).join(", "));
      setMsg(
        data.scheduleTimes?.length
          ? `已生效并写入 .env：每日北京时间 ${data.scheduleTimes.join(" / ")} 自动抓取`
          : "已关闭定时自动抓取（仍可随时点首页「立即抓取更新」）",
      );
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "保存失败");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Section
      title="本地定时抓取时间（北京时间）"
      hint="支持配置多个时间段（24 小时制，逗号分隔，例如 07:00, 19:00）；留空表示关闭定时只手动抓取。"
    >
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="text"
          value={timesText}
          onChange={(e) => setTimesText(e.target.value)}
          placeholder="07:00 或 07:00, 19:00"
          className="min-w-0 flex-1 rounded-xl border border-line bg-paper/40 px-3 py-2 text-sm text-ink focus:border-amber-400 focus:outline-none"
        />
        <button
          type="button"
          disabled={saving}
          onClick={saveSchedule}
          className="shrink-0 rounded-full bg-ink px-4 py-2 text-xs font-medium text-white hover:bg-stone-700 disabled:opacity-60"
        >
          {saving ? "保存中…" : "保存抓取时间"}
        </button>
      </div>
      {msg ? <p className="mt-2 text-xs text-amber-700">{msg}</p> : null}
    </Section>
  );
}

function BrowserAiSection() {
  const { browserAiConfig, setBrowserAiConfig, localMode } = useAppStore();
  const [provider, setProvider] = useState<BrowserAiConfig["provider"]>(
    browserAiConfig?.provider ?? "openrouter",
  );
  const [apiKey, setApiKey] = useState(browserAiConfig?.apiKey ?? "");
  const [baseUrl, setBaseUrl] = useState(
    browserAiConfig?.baseUrl ?? BROWSER_AI_PRESETS.openrouter.baseUrl,
  );
  const [model, setModel] = useState(
    browserAiConfig?.model ?? BROWSER_AI_PRESETS.openrouter.model,
  );
  const [msg, setMsg] = useState("");

  function pickProvider(next: BrowserAiConfig["provider"]) {
    setProvider(next);
    const preset = BROWSER_AI_PRESETS[next];
    if (next !== "custom") {
      setBaseUrl(preset.baseUrl);
      setModel(preset.model);
    }
    setMsg("");
  }

  function saveAi(e: React.FormEvent) {
    e.preventDefault();
    if (!apiKey.trim() || !baseUrl.trim() || !model.trim()) {
      setMsg("请填完整 API Key、接口地址和模型名");
      return;
    }
    setBrowserAiConfig({ provider, apiKey: apiKey.trim(), baseUrl: baseUrl.trim(), model: model.trim() });
    setMsg("已保存到本地浏览器！现在点任意卡片的「⚡ AI 实时精读」即可使用。");
  }

  return (
    <Section
      title="按需「⚡ AI 实时精读」模型配置（可选）"
      hint={
        localMode
          ? "当前已运行在本地版模式，实时精读会自动复用你本机 .env 里的主备供应商，无需在此重复填写。"
          : "每天仅预生成 Top 3 必读精简版；填入你自己的免费 Key（仅存当前浏览器本地），即可对任意文章点「⚡ AI 实时精读」现场提炼要点。"
      }
    >
      {localMode ? (
        <p className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-800">
          ✓ 本地模式已就绪：点击任意新闻卡片即可免跨域实时精读。
        </p>
      ) : (
        <form onSubmit={saveAi} className="space-y-2.5 text-xs">
          <div className="flex flex-wrap gap-1.5">
            {(Object.keys(BROWSER_AI_PRESETS) as BrowserAiConfig["provider"][]).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => pickProvider(p)}
                className={`rounded-full border px-3 py-1 transition-colors ${
                  provider === p
                    ? "border-amber-400 bg-amber-500 text-white"
                    : "border-line bg-white text-ink-soft hover:border-amber-300"
                }`}
              >
                {BROWSER_AI_PRESETS[p].label.split("（")[0]}
              </button>
            ))}
          </div>
          <p className="text-[11px] text-muted">{BROWSER_AI_PRESETS[provider].hint}</p>
          <input
            type="password"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder="粘贴你的 API Key（仅存当前浏览器）"
            className="w-full rounded-xl border border-line bg-white px-3 py-2 text-xs text-ink outline-none focus:border-amber-400"
          />
          <div className="grid gap-2 sm:grid-cols-2">
            <input
              type="text"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder="接口 Base URL"
              className="w-full rounded-xl border border-line bg-white px-3 py-2 text-xs text-ink outline-none focus:border-amber-400"
            />
            <input
              type="text"
              value={model}
              onChange={(e) => setModel(e.target.value)}
              placeholder="模型名称"
              className="w-full rounded-xl border border-line bg-white px-3 py-2 text-xs text-ink outline-none focus:border-amber-400"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="submit"
              className="rounded-xl bg-ink px-4 py-2 text-xs font-medium text-white hover:bg-stone-700"
            >
              保存精读配置
            </button>
            {browserAiConfig ? (
              <button
                type="button"
                onClick={() => {
                  setBrowserAiConfig(null);
                  setApiKey("");
                  setMsg("已清除浏览器端精读 Key");
                }}
                className="rounded-xl border border-line bg-white px-3 py-2 text-xs text-muted hover:text-rose-600"
              >
                清除 Key
              </button>
            ) : null}
          </div>
          {msg ? <p className="text-xs text-emerald-700">{msg}</p> : null}
        </form>
      )}
    </Section>
  );
}

export default function SettingsForm({
  options,
  insights,
}: {
  options: FilterOptions;
  insights: Insights;
}) {
  const searchParams = useSearchParams();
  const initialTab = (searchParams.get("tab") as TabId) || "reading";
  const [tab, setTab] = useState<TabId>(
    initialTab === "tracking" || initialTab === "advanced" ? initialTab : "reading",
  );
  const { state, saveSettings, restoreAllDeleted, syncConfig, storageBytes } = useAppStore();
  const [toast, setToast] = useState("");

  const s = state.settings;
  const tagList = options.tags.length ? options.tags : [...CANONICAL_TAGS];

  function patchSettings(patch: Partial<Settings>) {
    saveSettings({ ...s, ...patch });
    setToast("已自动保存");
  }

  const chosen = (field: MultiField, all: string[]) => {
    const v = s[field];
    return v === null ? new Set(all) : new Set(v);
  };

  function toggle(field: MultiField, all: string[], value: string) {
    const set = chosen(field, all);
    if (set.has(value)) set.delete(value);
    else set.add(value);
    patchSettings({ [field]: set.size === all.length ? null : [...set] });
  }

  function handleRestoreDeleted() {
    const n = restoreAllDeleted();
    if (n > 0) setToast(`已恢复 ${n} 条被移除的条目`);
  }

  const parseLines = (raw: string) =>
    raw
      .split(/[\n,，]/)
      .map((k) => k.trim())
      .filter(Boolean);

  return (
    <div className="mt-5 space-y-4">
      {/* 3 分栏切换 + 即时自动保存轻提示（彻底告别遮挡视线的吸底保存条） */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
        <div className="flex gap-1.5" role="tablist" aria-label="设置分组">
          {[
            { id: "reading" as TabId, label: "阅读偏好" },
            { id: "tracking" as TabId, label: "追踪与屏蔽" },
            { id: "advanced" as TabId, label: "高级与同步" },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors ${
                tab === t.id
                  ? "bg-ink text-white shadow-sm"
                  : "border border-line bg-white text-ink-soft hover:border-amber-300"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-3 text-xs">
          {toast ? <span className="font-medium text-emerald-700">{toast}</span> : null}
          <button
            type="button"
            onClick={() => {
              if (!window.confirm("恢复全部筛选设置为默认值？（你的已读与赞踩记录不受影响）")) return;
              saveSettings(DEFAULT_SETTINGS);
              setToast("已恢复默认设置");
            }}
            className="text-muted underline underline-offset-2 hover:text-ink"
          >
            恢复默认
          </button>
        </div>
      </div>

      {/* Tab 1：阅读偏好 */}
      {tab === "reading" ? (
        <div className="space-y-4">
          <Section
            title="系统眼中的你"
            hint="根据你的 👍/👎 实时统计：立刻影响首页排序与「今日必读」；自部署并绑定 Gist 后，净赞 ≥2 的主题会在次日 07:00 自动扩搜。"
          >
            <div className="space-y-3">
              {insights.searchTerms.length > 0 ? (
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="text-muted">高偏好主题：</span>
                  {insights.searchTerms.map((t) => (
                    <span
                      key={t.kind + t.term}
                      className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-emerald-700"
                    >
                      {t.term}
                    </span>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-muted">同一主题净赞 ≥2 将自动出现于此（当前赞踩已即时影响本地排序）。</p>
              )}
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <p className="text-xs font-medium text-ink-soft">分类偏好（👍/👎）</p>
                  <div className="mt-1.5 space-y-1">
                    {insights.tags.length === 0 ? (
                      <p className="text-xs text-muted">暂无反馈</p>
                    ) : (
                      insights.tags.slice(0, 6).map((t) => {
                        const net = t.up - t.down;
                        return (
                          <div key={t.tag} className="flex items-center gap-2 text-xs">
                            <span className="w-20 shrink-0 truncate text-ink-soft">{t.tag}</span>
                            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-stone-100">
                              <div
                                className={`h-full rounded-full ${net >= 0 ? "bg-emerald-400" : "bg-rose-300"}`}
                                style={{ width: `${Math.min(100, Math.abs(net) * 8 + 8)}%` }}
                              />
                            </div>
                            <span className={`w-8 shrink-0 text-right tabular-nums ${net >= 0 ? "text-emerald-700" : "text-rose-600"}`}>
                              {net >= 0 ? "+" : ""}{net}
                            </span>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
                <div>
                  <p className="text-xs font-medium text-ink-soft">产品偏好（👍/👎）</p>
                  <div className="mt-1.5 space-y-1">
                    {insights.products.length === 0 ? (
                      <p className="text-xs text-muted">暂无反馈</p>
                    ) : (
                      insights.products.slice(0, 6).map((p) => {
                        const net = p.up - p.down;
                        return (
                          <div key={p.name} className="flex items-center gap-2 text-xs">
                            <span className="w-20 shrink-0 truncate text-ink-soft">{p.name}</span>
                            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-stone-100">
                              <div
                                className={`h-full rounded-full ${net >= 0 ? "bg-emerald-400" : "bg-rose-300"}`}
                                style={{ width: `${Math.min(100, Math.abs(net) * 8 + 8)}%` }}
                              />
                            </div>
                            <span className={`w-8 shrink-0 text-right tabular-nums ${net >= 0 ? "text-emerald-700" : "text-rose-600"}`}>
                              {net >= 0 ? "+" : ""}{net}
                            </span>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>
              <p className="border-t border-line pt-2 text-xs text-muted">
                阅读概况：全库 {insights.reading.total} 条 · 已读 {insights.reading.read} · 稍后读 {insights.reading.later} · 未读 {insights.reading.unread}
                ｜ 反馈 {insights.reading.ups} 赞 / {insights.reading.downs} 踩
              </p>
            </div>
          </Section>

          <Section title="兴趣分下限" hint="低于这个分数的资讯收进首页底部折叠区；产品追踪不受影响。">
            <div className="flex flex-wrap gap-2">
              {[
                { v: 1, label: "1 · 全部显示" },
                { v: 2, label: "2" },
                { v: 3, label: "3 · 推荐" },
                { v: 4, label: "4 · 只看高分" },
                { v: 5, label: "5 · 最高分" },
              ].map(({ v, label }) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => patchSettings({ minScore: v })}
                  aria-pressed={s.minScore === v}
                  className={`rounded-full border px-3.5 py-1.5 text-[13px] transition-colors ${
                    s.minScore === v
                      ? "border-amber-400 bg-amber-500 text-white shadow-sm"
                      : "border-line bg-white text-ink-soft hover:border-amber-300"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </Section>

          <Section title="分类筛选（6 大标准分类）" hint="全部勾选等价于不限。">
            <div className="flex flex-wrap gap-2">
              {tagList.map((tag) => (
                <Chip key={tag} checked={chosen("tags", tagList).has(tag)} onChange={() => toggle("tags", tagList, tag)}>
                  {tag}
                </Chip>
              ))}
            </div>
          </Section>

          {options.products.length > 0 ? (
            <Section title="产品追踪" hint="只关注你想盯的产品（全选等于全部保留）。">
              <div className="flex flex-wrap gap-2">
                {options.products.map((product) => (
                  <Chip
                    key={product}
                    checked={chosen("products", options.products).has(product)}
                    onChange={() => toggle("products", options.products, product)}
                  >
                    {product}
                  </Chip>
                ))}
              </div>
            </Section>
          ) : null}

          <Section title="显示开关" hint="即时作用于首页视图。">
            <div className="flex flex-col gap-3">
              <label className="flex cursor-pointer items-center gap-2.5 text-sm text-ink-soft">
                <input
                  type="checkbox"
                  checked={s.unreadOnly}
                  onChange={(e) => patchSettings({ unreadOnly: e.target.checked })}
                  className="h-4 w-4 rounded border-stone-300 accent-amber-600"
                />
                首页只显示未读
              </label>
              <label className="flex cursor-pointer items-center gap-2.5 text-sm text-ink-soft">
                <input
                  type="checkbox"
                  checked={s.hideDownvoted}
                  onChange={(e) => patchSettings({ hideDownvoted: e.target.checked })}
                  className="h-4 w-4 rounded border-stone-300 accent-amber-600"
                />
                隐藏点过「👎 不感兴趣」的条目
              </label>
            </div>
          </Section>
        </div>
      ) : null}

      {/* Tab 2：追踪与屏蔽 */}
      {tab === "tracking" ? (
        <div className="space-y-4">
          <Section
            title="自定义追踪词（如 Grok、ComfyUI）"
            hint="一行一个（最多 10 个），离开输入框自动保存。自部署并绑定 Gist（或本地版）时，每日抓取会自动按这些词定向扩搜，再交由 AI 打分过滤噪音。"
          >
            <textarea
              key={`ct-${state.settingsUpdatedAt || "0"}`}
              defaultValue={(s.customTopics ?? []).join("\n")}
              onBlur={(e) => patchSettings({ customTopics: parseLines(e.target.value).slice(0, 10) })}
              rows={3}
              placeholder={"Grok\nComfyUI\nSeedance"}
              className="w-full rounded-xl border border-line bg-white px-3 py-2 text-sm leading-6 text-ink shadow-inner outline-none placeholder:text-stone-300 focus:border-amber-400"
            />
          </Section>

          <Section title="屏蔽关键词" hint="标题包含这些词（大小写不限）的条目在首页不显示，一行一个，离开输入框自动保存。">
            <textarea
              key={`bk-${state.settingsUpdatedAt || "0"}`}
              defaultValue={s.blockedKeywords.join("\n")}
              onBlur={(e) => patchSettings({ blockedKeywords: parseLines(e.target.value) })}
              rows={3}
              placeholder={"融资\n招聘\n裁员"}
              className="w-full rounded-xl border border-line bg-white px-3 py-2 text-sm leading-6 text-ink shadow-inner outline-none placeholder:text-stone-300 focus:border-amber-400"
            />
            <div className="mt-3">
              <p className="text-xs font-medium text-ink-soft">作用范围</p>
              <div className="mt-1.5 flex flex-wrap gap-2">
                <button
                  type="button"
                  aria-pressed={s.blockMode === "hide"}
                  onClick={() => patchSettings({ blockMode: "hide" })}
                  className={`rounded-full border px-3.5 py-1.5 text-[13px] transition-colors ${
                    s.blockMode === "hide"
                      ? "border-amber-400 bg-amber-500 text-white shadow-sm"
                      : "border-line bg-white text-ink-soft hover:border-amber-300"
                  }`}
                >
                  仅隐藏（保留历史存档）
                </button>
                <button
                  type="button"
                  aria-pressed={s.blockMode === "drop"}
                  onClick={() => patchSettings({ blockMode: "drop" })}
                  className={`rounded-full border px-3.5 py-1.5 text-[13px] transition-colors ${
                    s.blockMode === "drop"
                      ? "border-rose-400 bg-rose-500 text-white shadow-sm"
                      : "border-line bg-white text-ink-soft hover:border-rose-300"
                  }`}
                >
                  彻底不抓（自部署次日省额度）
                </button>
              </div>
            </div>
          </Section>

          <Section
            title="已本地移除的条目"
            hint="点击卡片 🗑 移除的条目仅隐藏于你的本地视图，可随时一键全部恢复。"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-muted">当前已移除 {state.deleted.length} 条</span>
              <button
                type="button"
                disabled={state.deleted.length === 0}
                onClick={handleRestoreDeleted}
                className="rounded-full border border-line bg-white px-3.5 py-1.5 text-xs font-medium text-ink-soft transition-colors hover:border-amber-300 hover:text-amber-800 disabled:opacity-40"
              >
                一键恢复全部已移除条目
              </button>
            </div>
          </Section>
        </div>
      ) : null}

      {/* Tab 3：高级与同步 */}
      {tab === "advanced" ? (
        <div className="space-y-4">
          <LocalScheduleSection />
          <BrowserAiSection />

          <SyncSection />

          {options.sources.length > 0 ? (
            <Section title="资讯来源细选" hint="关闭不想看的媒体或社区源（已自动排除产品追踪里的官方源，避免重复）。">
              <div className="flex flex-wrap gap-2">
                {options.sources.map((source) => (
                  <Chip
                    key={source}
                    checked={chosen("sources", options.sources).has(source)}
                    onChange={() => toggle("sources", options.sources, source)}
                  >
                    {source}
                  </Chip>
                ))}
              </div>
            </Section>
          ) : null}

          <Section
            title="每日管线高级开关（自部署生效）"
            hint={
              syncConfig
                ? "已绑定 Gist，修改后次日 07:00 抓取自动生效。"
                : "Fork 自部署并绑定 Gist 后对次日抓取生效。"
            }
          >
            <div className="space-y-4">
              <div>
                <p className="mb-2 text-xs font-medium text-ink-soft">固定关注方向</p>
                <div className="flex flex-wrap gap-2">
                  {WATCH_TOPICS.map((topic) => {
                    const on = s.watchTopics === null || s.watchTopics.includes(topic);
                    return (
                      <Chip
                        key={topic}
                        checked={on}
                        onChange={() => {
                          const set = new Set(s.watchTopics ?? WATCH_TOPICS);
                          if (set.has(topic)) set.delete(topic);
                          else set.add(topic);
                          patchSettings({ watchTopics: set.size === WATCH_TOPICS.length ? null : [...set] });
                        }}
                      >
                        {topic}
                      </Chip>
                    );
                  })}
                </div>
              </div>

              <label className="flex cursor-pointer items-start gap-2.5 border-t border-line pt-3 text-sm text-ink-soft">
                <input
                  type="checkbox"
                  checked={s.dropLowScore}
                  onChange={(e) => patchSettings({ dropLowScore: e.target.checked })}
                  className="mt-0.5 h-4 w-4 rounded border-stone-300 accent-amber-600"
                />
                <span>
                  低分内容不入库（每日更新时兴趣分 ≤ 2 的资讯直接丢弃）
                  <span className="block text-xs text-muted">省下后续额度，产品动态与未打分条目豁免。</span>
                </span>
              </label>
            </div>
          </Section>

          <p className="px-1 text-right text-[11px] text-muted">
            当前浏览器本地数据占用：{(storageBytes / 1024).toFixed(1)} KB
          </p>
        </div>
      ) : null}
    </div>
  );
}
