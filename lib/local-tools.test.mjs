import test from "node:test";
import assert from "node:assert/strict";
import { serializeEnvUpdates, parseEnvFile } from "../scripts/setup-wizard.mjs";
import { parseScheduleTimes } from "../scripts/local-server.mjs";

test("serializeEnvUpdates：安全更新已有键并追加新键，不破坏注释与无关配置", () => {
  const src = "# header\nLLM_PROVIDER=zhipu\nLLM_API_KEY=old\nKEEP_ME=123\n";
  const out = serializeEnvUpdates(src, {
    LLM_PROVIDER: "deepseek",
    LLM_API_KEY: "sk-new",
    TAVILY_API_KEY: "tvly-abc",
  });
  const parsed = parseEnvFile(out);
  assert.equal(parsed.get("LLM_PROVIDER"), "deepseek");
  assert.equal(parsed.get("LLM_API_KEY"), "sk-new");
  assert.equal(parsed.get("KEEP_ME"), "123");
  assert.equal(parsed.get("TAVILY_API_KEY"), "tvly-abc");
  assert.match(out, /^# header/);
});

test("parseScheduleTimes：合法多时段解析与非法格式过滤", () => {
  assert.deepEqual(parseScheduleTimes("07:00, 19:30, bad, 25:00, 08:15"), ["07:00", "19:30", "08:15"]);
  assert.deepEqual(parseScheduleTimes(""), []);
});
