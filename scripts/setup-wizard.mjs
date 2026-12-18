#!/usr/bin/env node
/**
 * 交互式本地配置向导（零额外依赖）：
 * 1. 选择主 AI 供应商（8 大预设 + 支持 OpenAI/Gemini/Anthropic 三大协议）并填入 Key
 * 2. 2 秒实时探测连通性并给出中文诊断
 * 3. 可选配置跨供应商备用 Key（含自定义协议/地址/模型校验）、Tavily、自定义定时与本地端口
 * 4. 安全写入/更新项目根目录 .env 文件（显式空串如 SCHEDULE_TIMES= 也会落盘持久化）
 */
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { fileURLToPath } from "node:url";
import { LLM_PROVIDERS, probeEndpoint } from "../lib/llm.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ENV_PATH = path.join(ROOT, ".env");

const PROVIDER_MENU = [
  { key: "deepseek", label: "DeepSeek（推荐：中文摘要强、极便宜、稳定）", needsKey: true },
  { key: "openrouter", label: "OpenRouter（推荐免费：聚合多家免费模型）", needsKey: true },
  { key: "siliconflow", label: "硅基流动 SiliconFlow（国内直连，有免费模型）", needsKey: true },
  { key: "zhipu", label: "智谱清言 Zhipu（glm-4.5-flash 免费档）", needsKey: true },
  { key: "gemini", label: "Google Gemini（免费层额度高，原生 /v1beta 协议）", needsKey: true },
  { key: "anthropic", label: "Anthropic Claude（原生 /messages 协议）", needsKey: true },
  { key: "kimi", label: "月之暗面 Kimi / Moonshot", needsKey: true },
  { key: "ollama", label: "本地 Ollama（完全免费离线，需先启动 Ollama）", needsKey: false },
  { key: "custom", label: "自定义接口（支持 4 大标准协议，本地网关可不填 Key）", needsKey: false },
];

export function parseEnvFile(text) {
  const map = new Map();
  for (const rawLine of String(text || "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const k = line.slice(0, eq).trim();
    const v = line.slice(eq + 1).trim();
    map.set(k, v);
  }
  return map;
}

/** 仅跳过 undefined/null；允许显式传入空串 "" 写出 KEY=（用于持久化关闭定时等配置） */
export function serializeEnvUpdates(existingText, updates) {
  const lines = String(existingText || "").split(/\r?\n/);
  const seen = new Set();
  const out = [];
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    const eq = trimmed.indexOf("=");
    if (trimmed && !trimmed.startsWith("#") && eq > 0) {
      const k = trimmed.slice(0, eq).trim();
      if (Object.prototype.hasOwnProperty.call(updates, k)) {
        seen.add(k);
        if (updates[k] !== undefined && updates[k] !== null) {
          out.push(`${k}=${updates[k]}`);
        }
        continue;
      }
    }
    out.push(rawLine);
  }
  const appended = [];
  for (const [k, v] of Object.entries(updates)) {
    if (seen.has(k) || v === undefined || v === null) continue;
    appended.push(`${k}=${v}`);
  }
  if (appended.length) {
    if (out.length && out[out.length - 1] !== "") out.push("");
    out.push("# 由本地配置向导写入");
    out.push(...appended);
  }
  return out.join("\n").replace(/\n+$/, "\n");
}

function isValidSchedule(str) {
  if (!str) return true;
  return str
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .every((s) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s));
}

async function promptCustomDetails(rl, defaultProto = "openai", defaultBase = "", defaultModel = "") {
  const pRaw = (
    await rl.question(`接口协议（1=OpenAI Chat / 2=OpenAI Responses / 3=Gemini / 4=Anthropic，回车默认 ${defaultProto}）: `)
  ).trim();
  const protocol =
    pRaw === "2"
      ? "openai-responses"
      : pRaw === "3"
        ? "gemini"
        : pRaw === "4"
          ? "anthropic"
          : pRaw === "1"
            ? "openai"
            : defaultProto;

  let baseUrl = defaultBase;
  while (true) {
    const ans = (await rl.question(`API Base URL${defaultBase ? `（回车默认 ${defaultBase}）` : "（必填，如 https://example.com/v1）"}: `)).trim();
    if (ans) baseUrl = ans.replace(/\/+$/, "");
    if (baseUrl) break;
    console.log("⚠️  Base URL 不能为空，请输入完整地址。");
  }

  let model = defaultModel;
  while (true) {
    const ans = (await rl.question(`模型名称${defaultModel ? `（回车默认 ${defaultModel}）` : "（必填，如 deepseek-chat）"}: `)).trim();
    if (ans) model = ans;
    if (model) break;
    console.log("⚠️  模型名称不能为空。");
  }

  return { protocol, baseUrl, model };
}

async function runWizard() {
  const rl = readline.createInterface({ input, output });
  try {
    console.log("\n======================================================");
    console.log("  ☀️  信息早餐 morning-brief · 本地首次配置向导");
    console.log("======================================================\n");
    console.log("只需 1 分钟填好 AI 密钥，即可在本地一键运行并自动打开网页。");
    console.log("所有配置仅保存在本机 .env 文件中，不会上传到任何第三方。\n");

    console.log("请选择你的主 AI 供应商：");
    PROVIDER_MENU.forEach((p, idx) => console.log(`  [${idx + 1}] ${p.label}`));

    let chosen = PROVIDER_MENU[0];
    while (true) {
      const raw = (await rl.question(`\n请输入序号 (1-${PROVIDER_MENU.length}，直接回车默认选 1 DeepSeek): `)).trim();
      if (!raw) {
        chosen = PROVIDER_MENU[0];
        break;
      }
      const n = Number(raw);
      if (Number.isInteger(n) && n >= 1 && n <= PROVIDER_MENU.length) {
        chosen = PROVIDER_MENU[n - 1];
        break;
      }
      console.log("输入无效，请输入 1 到 8 之间的数字。");
    }

    const preset = LLM_PROVIDERS[chosen.key] || LLM_PROVIDERS.custom;
    let protocol = preset.protocol || "openai";
    let baseUrl = preset.baseUrl;
    let model = preset.defaultModel;
    let apiKey = chosen.key === "ollama" ? "ollama" : "";

    if (chosen.key === "custom" || chosen.key === "ollama") {
      const custom = await promptCustomDetails(rl, protocol, baseUrl, model);
      protocol = custom.protocol;
      baseUrl = custom.baseUrl;
      model = custom.model;
    }

    while (true) {
      if (chosen.needsKey || chosen.key === "custom") {
        const hint = chosen.needsKey
          ? (apiKey ? "（直接回车沿用上次）" : "")
          : "（本地无鉴权网关可直接回车留空）";
        const keyInput = (await rl.question(`请输入 ${preset.name} 的 API Key${hint}: `)).trim();
        if (keyInput) apiKey = keyInput;
        if (chosen.needsKey && !apiKey) {
          console.log("⚠️  API Key 不能为空，请重新粘贴。");
          continue;
        }
      }

      console.log(`\n⏳ 正在实时测试连通性（${preset.name} · ${protocol} · ${model}）...`);
      const probe = await probeEndpoint({
        provider: chosen.key,
        protocol,
        label: preset.name,
        baseUrl,
        apiKey,
        model,
      });

      if (probe.ok) {
        console.log(`✅ ${probe.diagnosis}\n`);
        break;
      }

      console.log(`❌ 测试未通过：${probe.diagnosis}`);
      const retry = (await rl.question("是否重新配置并重测？(Y 修改重试 / n 忽略并继续): ")).trim().toLowerCase();
      if (retry === "n" || retry === "no") {
        console.log("⚠️  已跳过连通性校验，稍后可在 .env 中随时修改。\n");
        break;
      }
      if (chosen.key === "custom" || chosen.key === "ollama") {
        const updated = await promptCustomDetails(rl, protocol, baseUrl, model);
        protocol = updated.protocol;
        baseUrl = updated.baseUrl;
        model = updated.model;
      } else {
        const nextModel = (await rl.question(`如需更换模型名称请输入（回车保持 ${model}）: `)).trim();
        if (nextModel) model = nextModel;
      }
    }

    // 可选：跨供应商备用 Key（若选择不配，显式清空旧 .env 中的 LLM_FALLBACK_* 防误用残留）
    let fallbackUpdates = {
      LLM_FALLBACK_PROVIDER: "",
      LLM_FALLBACK_PROTOCOL: "",
      LLM_FALLBACK_API_KEY: "",
      LLM_FALLBACK_BASE_URL: "",
      LLM_FALLBACK_MODEL: "",
    };
    const wantFallback = (await rl.question("是否顺手配置【备用 AI 供应商】以防主模型限流？(y/N): "))
      .trim()
      .toLowerCase();
    if (wantFallback === "y" || wantFallback === "yes") {
      PROVIDER_MENU.forEach((p, idx) => console.log(`  [${idx + 1}] ${p.label}`));
      const fbIdx = Number((await rl.question(`请选择备用供应商序号 (1-${PROVIDER_MENU.length}): `)).trim());
      if (Number.isInteger(fbIdx) && fbIdx >= 1 && fbIdx <= PROVIDER_MENU.length) {
        const fb = PROVIDER_MENU[fbIdx - 1];
        const fbPreset = LLM_PROVIDERS[fb.key] || LLM_PROVIDERS.custom;
        let fbProto = fbPreset.protocol || "openai";
        let fbBase = fbPreset.baseUrl;
        let fbModel = fbPreset.defaultModel;
        if (fb.key === "custom" || fb.key === "ollama") {
          const customFb = await promptCustomDetails(rl, fbProto, fbBase, fbModel);
          fbProto = customFb.protocol;
          fbBase = customFb.baseUrl;
          fbModel = customFb.model;
        }
        const fbKey = fb.needsKey
          ? (await rl.question(`请输入备用供应商 ${fbPreset.name} 的 API Key: `)).trim()
          : "ollama";
        if (fbKey || !fb.needsKey) {
          fallbackUpdates = {
            LLM_FALLBACK_PROVIDER: fb.key,
            LLM_FALLBACK_PROTOCOL: fbProto,
            LLM_FALLBACK_API_KEY: fbKey,
            ...(fbBase ? { LLM_FALLBACK_BASE_URL: fbBase } : {}),
            ...(fbModel ? { LLM_FALLBACK_MODEL: fbModel } : {}),
          };
        }
      }
    }

    // 可选：Tavily 免费搜索 Key
    const tavilyKey = (
      await rl.question("可选：Tavily 搜索 API Key（每月免费 1000 次，直接回车跳过）: ")
    ).trim();

    // 可选：定时抓取时间
    let scheduleTimes = "07:00";
    while (true) {
      const schedInput = (
        await rl.question("每日自动抓取时间（北京时间 24 小时制，多时段用逗号分隔如 07:00,19:00，回车默认 07:00，填 off 关闭）: ")
      ).trim();
      if (!schedInput) {
        scheduleTimes = "07:00";
        break;
      }
      if (schedInput.toLowerCase() === "off" || schedInput === "0") {
        scheduleTimes = "";
        break;
      }
      if (isValidSchedule(schedInput)) {
        scheduleTimes = schedInput;
        break;
      }
      console.log("⚠️  格式应为 HH:MM（如 07:30 或 07:00,20:00），请重试。");
    }

    // 可选：本地端口
    let localPort = "3789";
    const portInput = (await rl.question("本地网页端口（回车默认 3789，如被占用会自动顺延）: ")).trim();
    if (/^\d{4,5}$/.test(portInput) && Number(portInput) >= 1024 && Number(portInput) <= 65535) {
      localPort = portInput;
    }

    const existing = fs.existsSync(ENV_PATH) ? fs.readFileSync(ENV_PATH, "utf8") : "";
    const updates = {
      LLM_PROVIDER: chosen.key,
      LLM_PROTOCOL: protocol,
      LLM_API_KEY: apiKey,
      LLM_BASE_URL: baseUrl,
      LLM_MODEL: model,
      LOCAL_PORT: localPort,
      SCHEDULE_TIMES: scheduleTimes,
      AUTO_OPEN_BROWSER: "1",
      ...fallbackUpdates,
      ...(tavilyKey ? { TAVILY_API_KEY: tavilyKey } : {}),
    };

    fs.writeFileSync(ENV_PATH, serializeEnvUpdates(existing, updates), "utf8");
    console.log(`\n🎉 配置已保存至 ${ENV_PATH}`);
    console.log("接下来将自动启动本地服务并打开浏览器...\n");
  } finally {
    rl.close();
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  runWizard().catch((err) => {
    console.error("配置向导异常退出:", err);
    process.exit(1);
  });
}
