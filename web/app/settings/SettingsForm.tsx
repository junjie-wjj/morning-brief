"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  AI_PROTOCOLS,
  BROWSER_AI_PRESETS,
  fetchBrowserModels,
  probeBrowserAi,
  resolveProtocol,
} from "@/lib/deep-read";
import {
  CANONICAL_TAGS,
  DEFAULT_SETTINGS,
  WATCH_TOPICS,
  type AiProtocol,
  type BrowserAiConfig,
  type FilterOptions,
  type Insights,
  type Settings,
  type SourceStatItem,
  type TitleLang,
} from "@/lib/types";
import { useAppStore } from "../providers";
import SyncSection from "../components/SyncSection";

type TabId = "reading" | "tracking" | "advanced";
type MultiField = "tags" | "sources" | "products";

const SYNTHETIC_SOURCE_RE = /^(固定搜索|偏好搜索|自定义追踪|OpenRouter)/;

function Section({
  title,
  hint,
  badge,
  children,
}: {
  title: string;
  hint: string;
  badge?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-2xl border border-line bg-white p-5 shadow-soft sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-serif text-base font-semibold tracking-tight text-ink">{title}</h2>
        {badge}
      </div>
      <p className="mt-1 text-xs leading-5 text-muted">{hint}</p>
      <div className="mt-4">{children}</div>
    </section>
  );
}

function Chip({
  checked,
  onChange,
  prefix,
  children,
}: {
  checked: boolean;
  onChange: () => void;
  prefix?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <label
      className={`inline-flex cursor-pointer select-none items-center gap-1.5 rounded-full border px-3 py-1.5 text-[13px] transition-colors ${
        checked
          ? "border-amber-300 bg-amber-50 text-amber-900"
          : "border-line bg-white text-ink-soft hover:border-stone-300"
      }`}
    >
      <input
        type="checkbox"
        checked={checked}
        onChange={onChange}
        className="h-3.5 w-3.5 rounded border-stone-300 accent-amber-600"
      />
      {prefix}
      <span>{children}</span>
    </label>
  );
}

function SourceRateBadge({ stat }: { stat?: SourceStatItem }) {
  if (!stat || stat.totalDays === 0) {
    return (
      <span
        title="尚无 V2 历史运行记录，下次管线跑完后自动显示近 14 天真实成功率"
        className="rounded-full bg-stone-100 px-1.5 py-0.5 text-[10px] font-medium text-muted"
      >
        待统计
      </span>
    );
  }
  const tone =
    stat.rate >= 90
      ? "bg-emerald-50 text-emerald-700"
      : stat.rate >= 60
        ? "bg-amber-100 text-amber-800"
        : "bg-rose-100 text-rose-700";
  return (
    <span
      title={`近 ${stat.totalDays} 次真实抓取成功 ${stat.okDays} 次（上次产出 ${stat.lastCount} 条）`}
      className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${tone}`}
    >
      {stat.rate}%
    </span>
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
          ? `已持久化生效：每日北京时间 ${data.scheduleTimes.join(" / ")} 自动抓取`
          : "已关闭定时自动抓取并持久化（重启也不会恢复；仍可随时点首页「立即抓取更新」）",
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
      badge={<span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700">✓ 本地版生效</span>}
    >
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="text"
          value={timesText}
          onChange={(e) => setTimesText(e.target.value)}
          placeholder="07:00 或 07:00, 19:00（留空关闭）"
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
  const { browserAiConfig, setBrowserAiConfig, localMode, hydrated } = useAppStore();
  // 通过 key 区分 SSR 首帧与水合后，避免直达 /settings?tab=advanced 时表单显示空白
  return (
    <BrowserAiSectionInner
      key={hydrated ? "hydrated" : "ssr"}
      browserAiConfig={browserAiConfig}
      setBrowserAiConfig={setBrowserAiConfig}
      localMode={localMode}
    />
  );
}

function BrowserAiSectionInner({
  browserAiConfig,
  setBrowserAiConfig,
  localMode,
}: {
  browserAiConfig: BrowserAiConfig | null;
  setBrowserAiConfig: (cfg: BrowserAiConfig | null) => void;
  localMode: boolean;
}) {
  const [provider, setProvider] = useState<BrowserAiConfig["provider"]>(browserAiConfig?.provider ?? "openrouter");
  const [protocol, setProtocol] = useState<AiProtocol>(
    browserAiConfig ? resolveProtocol(browserAiConfig) : BROWSER_AI_PRESETS.openrouter.protocol,
  );
  const [apiKey, setApiKey] = useState(browserAiConfig?.apiKey ?? "");
  const [showKey, setShowKey] = useState(false);
  const [baseUrl, setBaseUrl] = useState(browserAiConfig?.baseUrl ?? BROWSER_AI_PRESETS.openrouter.baseUrl);
  const [model, setModel] = useState(browserAiConfig?.model ?? BROWSER_AI_PRESETS.openrouter.model);
  const [notice, setNotice] = useState("");
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [modelList, setModelList] = useState<string[]>([]);

  function switchProvider(next: BrowserAiConfig["provider"]) {
    setProvider(next);
    setTestResult(null);
    setModelList([]);
    const p = BROWSER_AI_PRESETS[next];
    if (next !== "custom") {
      setProtocol(p.protocol);
      setBaseUrl(p.baseUrl);
      setModel(p.model);
    }
  }

  function currentDraft(): BrowserAiConfig {
    return {
      provider,
      protocol,
      apiKey: apiKey.trim(),
      baseUrl: baseUrl.trim().replace(/\/+$/, ""),
      model: model.trim(),
    };
  }

  function handleSave() {
    const draft = currentDraft();
    if (!draft.apiKey || !draft.baseUrl || !draft.model) {
      setNotice("请完整填写 API Key、接口地址与模型名称。");
      return;
    }
    setBrowserAiConfig(draft);
    setNotice("已保存到本地浏览器！现在可点「测试连接」，或直接去首页使用「⚡ AI 实时精读」与一键补译。");
  }

  async function handleTest() {
    const draft = currentDraft();
    if (!draft.baseUrl || !draft.model) {
      setTestResult({ ok: false, text: "请先填写接口地址与模型名称。" });
      return;
    }
    setTesting(true);
    setTestResult(null);
    try {
      const res = await probeBrowserAi(draft, localMode);
      setTestResult({ ok: res.ok, text: res.diagnosis });
    } catch (err) {
      setTestResult({ ok: false, text: err instanceof Error ? err.message : "测试失败" });
    } finally {
      setTesting(false);
    }
  }

  async function handleFetchModels() {
    const draft = currentDraft();
    if (!draft.baseUrl) {
      setTestResult({ ok: false, text: "请先填写接口 Base URL 再拉取模型列表。" });
      return;
    }
    setFetchingModels(true);
    setTestResult(null);
    setModelList([]);
    try {
      const list = await fetchBrowserModels(draft, localMode);
      setModelList(list);
      if (!list.length) {
        setTestResult({ ok: false, text: "接口成功返回但模型列表为空，请手动输入模型 ID。" });
      } else {
        setTestResult({ ok: true, text: `已拉取 ${list.length} 个可用模型，点击下方标签即可填入。` });
      }
    } catch (err) {
      setModelList([]);
      setTestResult({ ok: false, text: err instanceof Error ? err.message : "拉取模型失败" });
    } finally {
      setFetchingModels(false);
    }
  }

  return (
    <Section
      title="AI 实时精读与降级补译 · 模型配置（支持 OpenAI / Gemini / Anthropic 三大协议）"
      hint={
        localMode
          ? "当前为本地模式：默认直接复用 .env 主备模型；如在此填写自定义配置，将通过本机服务零跨域代理转发，支持任意中转站。"
          : "填入你的免费或中转站 Key（仅存当前浏览器本地），即可使用任意文章的「⚡ AI 实时精读」与降级日一键补译。注：公开站浏览器直连需目标接口允许 CORS，若遇拦截建议用 OpenRouter/DeepSeek 或本地版。"
      }
      badge={
        localMode ? (
          <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700">
            ✓ 本机零跨域代理
          </span>
        ) : undefined
      }
    >
      <div className="space-y-3">
        {/* 1. 供应商快速预设 */}
        <div className="flex flex-wrap gap-1.5">
          {(Object.keys(BROWSER_AI_PRESETS) as BrowserAiConfig["provider"][]).map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => switchProvider(k)}
              className={`rounded-full border px-3 py-1 text-xs transition-colors ${
                provider === k
                  ? "border-amber-400 bg-amber-500 text-white"
                  : "border-line bg-white text-ink-soft hover:border-amber-300"
              }`}
            >
              {BROWSER_AI_PRESETS[k].label}
            </button>
          ))}
        </div>

        {/* 2. 协议选择（对齐专业多协议中转站，如 Gemini /v1beta、Anthropic /messages、OpenAI /v1） */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-medium text-muted">接口协议：</span>
          {AI_PROTOCOLS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => {
                setProtocol(p.id);
                setTestResult(null);
              }}
              className={`rounded-lg border px-2.5 py-1 text-[11.5px] transition-colors ${
                protocol === p.id
                  ? "border-ink bg-ink text-white"
                  : "border-line bg-paper/40 text-ink-soft hover:border-amber-300"
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>

        <p className="text-[11.5px] text-muted">{BROWSER_AI_PRESETS[provider].hint}</p>

        <div className="relative">
          <input
            type={showKey ? "text" : "password"}
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder="API Key（sk-... / AIza...，切换供应商后请核对是否换成对应的 Key）"
            className="w-full rounded-xl border border-line bg-paper/40 py-2 pl-3 pr-16 text-sm text-ink focus:border-amber-400 focus:outline-none"
          />
          <button
            type="button"
            onClick={() => setShowKey((v) => !v)}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md px-2 py-0.5 text-[11px] text-muted hover:text-ink"
          >
            {showKey ? "隐藏" : "显示"}
          </button>
        </div>

        <div className="grid gap-2 sm:grid-cols-2">
          <input
            type="text"
            value={baseUrl}
            onChange={(e) => {
              const v = e.target.value;
              setBaseUrl(v);
              // 输入 /v1beta 自动切 Gemini 协议，减少填错协议导致 401/404
              if (/\/v1beta(?:\/|$)/i.test(v) && !/\/openai/i.test(v)) setProtocol("gemini");
              else if (/api\.anthropic\.com/i.test(v)) setProtocol("anthropic");
            }}
            placeholder={AI_PROTOCOLS.find((p) => p.id === protocol)?.exampleUrl || "https://example.com/v1"}
            className="w-full rounded-xl border border-line bg-paper/40 px-3 py-2 text-xs text-ink focus:border-amber-400 focus:outline-none"
          />
          <input
            type="text"
            value={model}
            onChange={(e) => setModel(e.target.value)}
            placeholder="模型 ID（如 deepseek-chat / gemini-2.5-flash）"
            className="w-full rounded-xl border border-line bg-paper/40 px-3 py-2 text-xs text-ink focus:border-amber-400 focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleSave}
            className="rounded-full bg-ink px-4 py-1.5 text-xs font-medium text-white hover:bg-stone-700"
          >
            保存配置
          </button>
          <button
            type="button"
            disabled={testing}
            onClick={handleTest}
            className="rounded-full border border-amber-300 bg-amber-50 px-3.5 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-100 disabled:opacity-60"
          >
            {testing ? "正在测试连通性…" : "🧪 测试连接"}
          </button>
          <button
            type="button"
            disabled={fetchingModels}
            onClick={handleFetchModels}
            className="rounded-full border border-line bg-white px-3.5 py-1.5 text-xs text-ink-soft hover:border-amber-300 hover:text-ink disabled:opacity-60"
          >
            {fetchingModels ? "拉取中…" : "📥 拉取模型列表"}
          </button>
          {browserAiConfig ? (
            <button
              type="button"
              onClick={() => {
                setBrowserAiConfig(null);
                setApiKey("");
                setTestResult(null);
                setModelList([]);
                setNotice("已清除本地保存的 Key。");
              }}
              className="rounded-full border border-line bg-white px-3 py-1.5 text-xs text-muted hover:border-rose-300 hover:text-rose-700"
            >
              清除 Key
            </button>
          ) : null}
        </div>

        {testResult ? (
          <p
            className={`rounded-xl border px-3 py-2 text-xs leading-5 ${
              testResult.ok
                ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                : "border-rose-200 bg-rose-50 text-rose-700"
            }`}
          >
            {testResult.ok ? "✅ " : "❌ "}
            {testResult.text}
          </p>
        ) : null}

        {modelList.length > 0 ? (
          <div className="max-h-36 overflow-y-auto rounded-xl border border-line bg-paper/40 p-2.5">
            <p className="mb-1.5 text-[11px] text-muted">点击模型 ID 直接填入（共 {modelList.length} 个）：</p>
            <div className="flex flex-wrap gap-1.5">
              {modelList.slice(0, 60).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setModel(m)}
                  className={`rounded-md border px-2 py-0.5 text-[11px] transition-colors ${
                    model === m
                      ? "border-amber-400 bg-amber-500 text-white"
                      : "border-line bg-white text-ink-soft hover:border-amber-300"
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {notice ? <p className="text-xs text-amber-700">{notice}</p> : null}
      </div>
    </Section>
  );
}

/** 独立编辑区组件：彻底消除双 textarea 共享 key 导致的切换失焦，同时响应 SSR 水合与外部同步更新 */
function KeywordTextarea({
  initialLines,
  syncSignature,
  placeholder,
  rows,
  onCommit,
}: {
  initialLines: string[];
  syncSignature: string;
  placeholder: string;
  rows: number;
  onCommit: (items: string[]) => void;
}) {
  const [text, setText] = useState(() => initialLines.join("\n"));
  const [sig, setSig] = useState(syncSignature);

  if (sig !== syncSignature) {
    setSig(syncSignature);
    setText(initialLines.join("\n"));
  }

  return (
    <textarea
      value={text}
      rows={rows}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        const list = [
          ...new Set(
            text
              .split(/[\n,，]+/)
              .map((w) => w.trim())
              .filter(Boolean),
          ),
        ];
        onCommit(list);
      }}
      placeholder={placeholder}
      className="w-full rounded-xl border border-line bg-paper/40 px-3 py-2 text-sm text-ink placeholder:text-stone-400 focus:border-amber-400 focus:bg-white focus:outline-none"
    />
  );
}

/** 0ms 即时自动保存设置表单：三标签分栏 + 明确区分「眼前显示筛选」与「后台抓取控制」 */
export default function SettingsForm({
  options,
  insights,
  sourceStats,
}: {
  options: FilterOptions;
  insights: Insights;
  sourceStats?: Record<string, SourceStatItem>;
}) {
  const searchParams = useSearchParams();
  const initialTab = ((): TabId => {
    const t = searchParams.get("tab");
    if (t === "tracking" || t === "advanced") return t;
    return "reading";
  })();

  const {
    hydrated,
    state,
    saveSettings,
    syncConfig,
    localMode,
    restoreAllDeleted,
    storageBytes,
  } = useAppStore();

  const [tab, setTab] = useState<TabId>(initialTab);
  const [toast, setToast] = useState("");
  const [resetEpoch, setResetEpoch] = useState(0);

  const s = state.settings;
  const tagList = [...CANONICAL_TAGS];

  const primarySources = options.sources.filter((src) => !SYNTHETIC_SOURCE_RE.test(src));
  const syntheticSources = options.sources.filter((src) => SYNTHETIC_SOURCE_RE.test(src));

  function showToast(msg: string) {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? "" : cur)), 2500);
  }

  function patchSettings(patch: Partial<Settings>) {
    saveSettings({ ...s, ...patch });
    showToast("已自动生效");
  }

  function chosen(field: MultiField, all: string[]) {
    const raw = s[field];
    if (!raw) return new Set(all);
    // 与当前有效可选项求交集，彻底避免历史已下架项把全选恢复 null 卡死
    const allow = new Set(all);
    return new Set(raw.filter((v) => allow.has(v)));
  }

  function toggle(field: MultiField, all: string[], value: string) {
    const set = chosen(field, all);
    if (set.has(value)) set.delete(value);
    else set.add(value);
    patchSettings({ [field]: set.size === all.length ? null : [...set] });
  }

  function resetAll() {
    if (!window.confirm("恢复全部筛选与追踪设置为默认值？（不影响你的已读与赞踩记录）")) return;
    saveSettings(DEFAULT_SETTINGS);
    setResetEpoch((n) => n + 1);
    showToast("已恢复默认设置");
  }

  function handleRestoreDeleted() {
    const n = restoreAllDeleted();
    showToast(n > 0 ? `已恢复 ${n} 条此前移除的条目` : "当前没有已移除条目");
  }

  const pipelineActive = localMode || Boolean(syncConfig);
  const titleLang = s.titleLang ?? "zh";

  return (
    <div className="mt-6 space-y-5">
      {/* 顶部三标签导航 + 自动保存反馈 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-full border border-line bg-white p-1 shadow-soft" role="tablist">
          {(
            [
              { id: "reading", label: "阅读与显示" },
              { id: "tracking", label: "追踪与屏蔽" },
              { id: "advanced", label: "AI 模型与高级" },
            ] as { id: TabId; label: string }[]
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              onClick={() => setTab(item.id)}
              className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors sm:text-[13px] ${
                tab === item.id ? "bg-ink text-white shadow-sm" : "text-muted hover:text-ink"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 text-xs">
          {toast ? <span className="font-medium text-emerald-700">✓ {toast}</span> : null}
          <button
            type="button"
            onClick={resetAll}
            className="rounded-full border border-line bg-white px-3 py-1 text-muted transition-colors hover:border-amber-300 hover:text-ink"
          >
            恢复默认
          </button>
        </div>
      </div>

      {/* Tab 1：阅读与显示（纯眼前展示过滤，不改后台爬虫） */}
      {tab === "reading" ? (
        <div className="space-y-4">
          <div className="rounded-2xl border border-amber-200/70 bg-amber-50/60 px-4 py-2.5 text-xs text-amber-900">
            <strong>本页只控制「眼前看什么」</strong>：所有勾选项 0ms 即时保存在你自己的浏览器本地，只隐藏/排序你屏幕上的内容，随时可取消恢复，不会影响他人或消耗任何 AI 额度。
          </div>

          <Section
            title="系统眼中的你"
            hint="根据你的 👍/👎 实时统计的本地画像，立刻影响首页排序与「今日必读」；在本地版或绑定 Gist 时，净赞 ≥ 2 的主题还会驱动次日自动扩搜。"
          >
            <div className="space-y-3 text-sm">
              {insights.searchTerms.length > 0 ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-xs text-muted">高偏好主题：</span>
                  {insights.searchTerms.map((t) => (
                    <span
                      key={`${t.kind}:${t.term}`}
                      className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs text-amber-900"
                    >
                      {t.label}
                    </span>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-muted">
                  同一主题净赞 ≥ 2 将自动出现于此（当前点赞已即时影响本地排序）。
                </p>
              )}

              <div className="grid gap-4 sm:grid-cols-2">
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

          <Section
            title="标题显示语言（0 Token 秒切）"
            hint="每条新闻已同时保存中文标题与英文原题，切换仅改变展示方式，不消耗任何 AI 额度。"
          >
            <div className="flex flex-wrap gap-2">
              {(
                [
                  { id: "zh", label: "中文优先（推荐）" },
                  { id: "bilingual", label: "中英双语对照" },
                  { id: "en", label: "仅显示原文标题" },
                ] as { id: TitleLang; label: string }[]
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => patchSettings({ titleLang: opt.id })}
                  aria-pressed={titleLang === opt.id}
                  className={`rounded-full border px-3.5 py-1.5 text-[13px] transition-colors ${
                    titleLang === opt.id
                      ? "border-amber-400 bg-amber-500 text-white shadow-sm"
                      : "border-line bg-white text-ink-soft hover:border-amber-300"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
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

          <Section
            title="分类筛选（7 大标准分类）"
            hint="按内容性质筛选眼前看到的文章（新增「开源工具」独立承载 MCP / Agent 框架 / 编程插件）；全部勾选等价于不限。"
          >
            <div className="flex flex-wrap gap-2">
              {tagList.map((tag) => (
                <Chip key={tag} checked={chosen("tags", tagList).has(tag)} onChange={() => toggle("tags", tagList, tag)}>
                  {tag}
                </Chip>
              ))}
            </div>
          </Section>

          {options.products.length > 0 ? (
            <Section
              title="官方产品直连追踪"
              hint="直连厂商官方 GitHub Releases / Hugging Face / 博客一手发布（含 OpenAI、Claude、Gemini、xAI/Grok、DeepSeek、Llama、Ollama 等）；想补追其他热词请去「追踪与屏蔽 → 自定义追踪主题」。"
            >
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
            title="自定义追踪主题（全网补充搜索）"
            hint={
              localMode
                ? "已直连本机服务（免 Gist）：填入任意你想盯的新词（如 Grok、ComfyUI、Sora、MCP），点击首页「立即抓取更新」立刻生效！"
                : "每行一个（最多 10 个，如 Grok、ComfyUI、Sora）。在公开站会提升匹配条目排序；Fork 自部署绑定 Gist 后每日自动全网定向扩搜。"
            }
          >
            <KeywordTextarea
              initialLines={s.customTopics}
              syncSignature={`${hydrated ? 1 : 0}:${resetEpoch}:${s.customTopics.join("|")}`}
              rows={4}
              placeholder={"每行一个关键词，例如：\nGrok\nComfyUI\nMCP"}
              onCommit={(list) => patchSettings({ customTopics: list.slice(0, 10) })}
            />
          </Section>

          <Section
            title="屏蔽关键词"
            hint="标题包含这些词（大小写不限）的条目不会在首页出现，一行一个（或逗号分隔），失焦自动生效。"
          >
            <KeywordTextarea
              initialLines={s.blockedKeywords}
              syncSignature={`${hydrated ? 1 : 0}:${resetEpoch}:${s.blockedKeywords.join("|")}`}
              rows={4}
              placeholder={"融资\n收购\n裁员"}
              onCommit={(list) => patchSettings({ blockedKeywords: list })}
            />

            <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
              <span className="text-muted">作用范围：</span>
              <button
                type="button"
                onClick={() => patchSettings({ blockMode: "hide" })}
                className={`rounded-full border px-3 py-1 transition-colors ${
                  s.blockMode === "hide"
                    ? "border-amber-400 bg-amber-500 text-white shadow-sm"
                    : "border-line bg-white text-ink-soft hover:border-amber-300"
                }`}
              >
                仅隐藏（保留存档）
              </button>
              <button
                type="button"
                onClick={() => patchSettings({ blockMode: "drop" })}
                className={`rounded-full border px-3 py-1 transition-colors ${
                  s.blockMode === "drop"
                    ? "border-rose-400 bg-rose-600 text-white shadow-sm"
                    : "border-line bg-white text-ink-soft hover:border-rose-300"
                }`}
              >
                彻底不抓（{localMode ? "本地版立即生效" : "自部署次日省额度"}）
              </button>
            </div>
          </Section>

          <Section
            title="已手动移除的条目"
            hint="点击卡片垃圾桶图标仅在当前浏览器隐藏，不会删除云端数据；随时可以一键全部找回。"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
              <span className="text-xs text-muted">
                当前已移除 <strong className="text-ink">{state.deleted.length}</strong> 条
              </span>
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

      {/* Tab 3：AI 模型与高级 */}
      {tab === "advanced" ? (
        <div className="space-y-4">
          <LocalScheduleSection />
          <BrowserAiSection />
          <SyncSection />

          {options.sources.length > 0 ? (
            <Section
              title="资讯来源细选（附近 14 天真实抓取成功率）"
              hint="只控制你在屏幕上显示哪些来源。标签前的百分比来自后台 pipeline-state 真实运行记录（绝不造假）；新版本未跑满前显示「待统计」。"
            >
              <div className="space-y-4">
                {primarySources.length > 0 ? (
                  <div>
                    <p className="mb-2 text-xs font-medium text-ink-soft">一手媒体、论文与技术社区</p>
                    <div className="flex flex-wrap gap-2">
                      {primarySources.map((source) => (
                        <Chip
                          key={source}
                          checked={chosen("sources", options.sources).has(source)}
                          onChange={() => toggle("sources", options.sources, source)}
                          prefix={<SourceRateBadge stat={sourceStats?.[source]} />}
                        >
                          {source}
                        </Chip>
                      ))}
                    </div>
                  </div>
                ) : null}

                {syntheticSources.length > 0 ? (
                  <div className="border-t border-line pt-3">
                    <p className="mb-2 text-xs font-medium text-ink-soft">
                      合成搜索与免费模型监控通道
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {syntheticSources.map((source) => (
                        <Chip
                          key={source}
                          checked={chosen("sources", options.sources).has(source)}
                          onChange={() => toggle("sources", options.sources, source)}
                          prefix={<SourceRateBadge stat={sourceStats?.[source]} />}
                        >
                          {source}
                        </Chip>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>
            </Section>
          ) : null}

          {/* 后台抓取控制：清晰区分于「眼前显示筛选」，公开访客默认折叠避免困惑 */}
          <details
            open={pipelineActive}
            className="rounded-2xl border border-line bg-white p-5 shadow-soft sm:p-6"
          >
            <summary className="flex cursor-pointer select-none flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-serif text-base font-semibold tracking-tight text-ink">
                  后台抓取控制（决定机器人明天抓什么，与「分类筛选」不同）
                </h2>
                <p className="mt-1 text-xs leading-5 text-muted">
                  「分类筛选」只隐藏你屏幕上的内容；这里控制后台定时机器人去不去抓、入不入库，用来省 AI 额度。
                </p>
              </div>
              <span
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                  pipelineActive
                    ? "bg-emerald-50 text-emerald-700"
                    : "bg-stone-100 text-muted"
                }`}
              >
                {localMode
                  ? "✓ 已直连本机（免 Gist 生效）"
                  : syncConfig
                    ? "✓ 已绑定 Gist（次日生效）"
                    : "仅本地版 / Fork 自部署生效（公开站只读）"}
              </span>
            </summary>

            <div className="mt-4 space-y-4 border-t border-line pt-4">
              <div>
                <p className="mb-2 text-xs font-medium text-ink-soft">
                  后台固定搜索方向（全部取消表示全部关闭）
                </p>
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
                  低分内容不入库（每日抓取时兴趣分 ≤ 2 的资讯直接丢弃并冷却 14 天）
                  <span className="block text-xs text-muted">大幅节省 AI 额度，产品追踪与未打分条目豁免。</span>
                </span>
              </label>
            </div>
          </details>

          <p className="px-1 text-right text-[11px] text-muted">
            当前浏览器本地状态占用：{(storageBytes / 1024).toFixed(1)} KB（新闻历史存云端/本地目录，不占浏览器配额）
          </p>
        </div>
      ) : null}
    </div>
  );
}
