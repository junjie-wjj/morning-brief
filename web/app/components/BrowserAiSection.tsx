"use client";

import { useMemo, useState } from "react";
import {
  AI_PROTOCOLS,
  BROWSER_AI_PRESETS,
  fetchBrowserModels,
  probeBrowserAi,
  resolveProtocol,
} from "@/lib/deep-read";
import type { AiProtocol, BrowserAiConfig } from "@/lib/types";
import { useAppStore } from "../providers";

const MAX_RENDERED_MODELS = 200;

export default function BrowserAiSection() {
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
  const [modelFilter, setModelFilter] = useState("");

  function switchProvider(next: BrowserAiConfig["provider"]) {
    setProvider(next);
    setTestResult(null);
    setNotice("");
    setModelList([]);
    setModelFilter("");
    const p = BROWSER_AI_PRESETS[next];
    if (next !== "custom") {
      setProtocol(p.protocol);
      setBaseUrl(p.baseUrl);
      setModel(p.model);
    }
  }

  function handleProtocolPick(nextProto: AiProtocol) {
    setProtocol(nextProto);
    setTestResult(null);
    setNotice("");
    // 如果手动改了协议且与当前预设不一致，自动切到「自定义中转站 / 网关」避免预设标签误导
    if (provider !== "custom" && BROWSER_AI_PRESETS[provider].protocol !== nextProto) {
      setProvider("custom");
    }
  }

  function handleBaseUrlChange(v: string) {
    setBaseUrl(v);
    setNotice("");
    const trimmed = v.trim().replace(/\/+$/, "");
    if (provider !== "custom" && trimmed && trimmed !== BROWSER_AI_PRESETS[provider].baseUrl) {
      setProvider("custom");
    }
    // 按 URL 特征自动识别协议，减少选错协议导致 401/404
    if (/\/responses(?:\/|$)/i.test(trimmed)) setProtocol("openai-responses");
    else if (/\/v1beta(?:\/|$)/i.test(trimmed) && !/\/openai/i.test(trimmed)) setProtocol("gemini");
    else if (/api\.anthropic\.com|\/messages(?:\/|$)/i.test(trimmed)) setProtocol("anthropic");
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
    const needsKey = BROWSER_AI_PRESETS[draft.provider]?.needsKey ?? true;
    if (!draft.baseUrl || !draft.model || (needsKey && !draft.apiKey)) {
      setNotice(
        needsKey
          ? "请完整填写 API Key、接口地址与模型名称。"
          : "请填写接口地址与模型名称（本地无密钥网关如 Ollama 可留空 API Key）。",
      );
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
    setModelFilter("");
    try {
      const list = await fetchBrowserModels(draft, localMode);
      setModelList(list);
      if (!list.length) {
        setTestResult({ ok: false, text: "接口成功返回但模型列表为空，请手动输入模型 ID。" });
      } else {
        setTestResult({ ok: true, text: `已拉取 ${list.length} 个可用模型，可搜索或直接点击下方标签填入。` });
      }
    } catch (err) {
      setModelList([]);
      setTestResult({ ok: false, text: err instanceof Error ? err.message : "拉取模型失败" });
    } finally {
      setFetchingModels(false);
    }
  }

  const filteredModels = useMemo(() => {
    const q = modelFilter.trim().toLowerCase();
    if (!q) return modelList;
    return modelList.filter((m) => m.toLowerCase().includes(q));
  }, [modelList, modelFilter]);

  return (
    <section className="rounded-2xl border border-line bg-white p-5 shadow-soft sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-serif text-base font-semibold tracking-tight text-ink">
          AI 实时精读与降级补译 · 模型配置（支持四大标准协议）
        </h2>
        {localMode ? (
          <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700">
            ✓ 本机零跨域代理
          </span>
        ) : null}
      </div>
      <p className="mt-1 text-xs leading-5 text-muted">
        {localMode
          ? "当前为本地模式：默认直接复用 .env 主备模型；如在此填写自定义配置，将通过本机服务零跨域转发，支持任意中转站或 Ollama。"
          : "填入你的免费或中转站 Key（仅存当前浏览器本地），即可使用任意文章的「⚡ AI 实时精读」与降级日一键补译。公开站浏览器直连需目标接口允许 CORS，若遇拦截建议用 OpenRouter/DeepSeek 或本地版。"}
      </p>

      <div className="mt-4 space-y-3">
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

        {/* 2. 四大协议选择（OpenAI Chat / OpenAI Responses / Gemini / Anthropic） */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-medium text-muted">接口协议：</span>
          {AI_PROTOCOLS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => handleProtocolPick(p.id)}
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
            placeholder={
              provider === "custom"
                ? "API Key（sk-... / AIza...；本地无密钥网关如 Ollama 可留空）"
                : "API Key（sk-... / AIza...，切换供应商后请核对是否换成对应的 Key）"
            }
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
            onChange={(e) => handleBaseUrlChange(e.target.value)}
            placeholder={AI_PROTOCOLS.find((p) => p.id === protocol)?.exampleUrl || "https://example.com/v1"}
            className="w-full rounded-xl border border-line bg-paper/40 px-3 py-2 text-xs text-ink focus:border-amber-400 focus:outline-none"
          />
          <input
            type="text"
            value={model}
            onChange={(e) => setModel(e.target.value)}
            placeholder="模型 ID（如 deepseek-chat / gemini-2.5-flash / gpt-4.1-mini）"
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
                setModelFilter("");
                setNotice("已清除本地保存的配置。");
              }}
              className="rounded-full border border-line bg-white px-3 py-1.5 text-xs text-muted hover:border-rose-300 hover:text-rose-700"
            >
              清除配置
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
          <div className="rounded-xl border border-line bg-paper/40 p-2.5">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <p className="text-[11px] text-muted">
                点击模型 ID 直接填入（匹配 {filteredModels.length} / 共 {modelList.length} 个）：
              </p>
              <input
                type="search"
                value={modelFilter}
                onChange={(e) => setModelFilter(e.target.value)}
                placeholder="筛选模型（如 deepseek / gemini / claude）"
                className="w-56 max-w-full rounded-lg border border-line bg-white px-2.5 py-1 text-[11px] text-ink focus:border-amber-400 focus:outline-none"
              />
            </div>
            <div className="max-h-40 overflow-y-auto">
              <div className="flex flex-wrap gap-1.5">
                {filteredModels.slice(0, MAX_RENDERED_MODELS).map((m) => (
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
                {filteredModels.length === 0 ? (
                  <p className="text-[11px] text-muted">没有匹配的模型，试试换个关键词。</p>
                ) : null}
              </div>
              {filteredModels.length > MAX_RENDERED_MODELS ? (
                <p className="mt-1.5 text-[10.5px] text-muted">
                  仅展示前 {MAX_RENDERED_MODELS} 个，请输入关键词精准过滤其余 {filteredModels.length - MAX_RENDERED_MODELS} 个模型。
                </p>
              ) : null}
            </div>
          </div>
        ) : null}

        {notice ? <p className="text-xs text-amber-700">{notice}</p> : null}
      </div>
    </section>
  );
}
