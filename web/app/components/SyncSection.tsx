"use client";

import { useRef, useState } from "react";
import { useAppStore } from "../providers";

/** 跨设备同步（可选 · 私有 GitHub Gist 点对点直连）+ 本地 JSON 一键导入导出 */
export default function SyncSection() {
  const {
    syncConfig,
    syncPhase,
    syncMessage,
    connectGist,
    syncNow,
    disconnectGist,
    exportStateJson,
    importStateJson,
  } = useAppStore();

  const [token, setToken] = useState("");
  const [gistId, setGistId] = useState("");
  const [note, setNote] = useState("");
  const [err, setErr] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  async function handleConnect(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    setNote("");
    const res = await connectGist(token, gistId);
    if (!res.ok) {
      setErr(res.error ?? "绑定失败");
      return;
    }
    setToken("");
    setGistId("");
    setNote(`绑定成功！Gist ID：${res.gistId}（请记下此 ID，换新设备时填入即可双向同步）`);
  }

  async function handleSyncNow() {
    setErr("");
    setNote("");
    const res = await syncNow();
    if (!res.ok) setErr(res.error ?? "同步失败");
    else setNote("双向合并同步完成");
  }

  function handleExport() {
    const json = exportStateJson();
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `morning-brief-state-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleImportFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setErr("");
    setNote("");
    const text = await file.text();
    const res = importStateJson(text);
    if (!res.ok) setErr(`导入失败：${res.error}`);
    else setNote("已合并导入本地阅读记录与偏好");
    e.target.value = "";
  }

  return (
    <section className="rounded-2xl border border-line bg-white p-5 shadow-soft">
      <h2 className="text-sm font-semibold tracking-tight text-ink">数据备份与跨设备同步（可选）</h2>
      <p className="mt-1 text-xs leading-5 text-muted">
        默认情况下，你的已读、稍后读、👍/👎 与设置全部保存在<strong>当前浏览器本地</strong>，互不干扰。
        如需手机与电脑同步（或把偏好回流给你自己 Fork 的次日抓取），可绑定<strong>你自己的私有 GitHub Gist</strong>
        ——数据直接由你的浏览器与 GitHub 通信，不经过任何第三方服务器。
      </p>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={handleExport}
          className="rounded-full border border-line bg-white px-3.5 py-1.5 text-xs font-medium text-ink-soft transition-colors hover:border-amber-300 hover:text-amber-800"
        >
          导出本地备份（JSON）
        </button>
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="rounded-full border border-line bg-white px-3.5 py-1.5 text-xs font-medium text-ink-soft transition-colors hover:border-amber-300 hover:text-amber-800"
        >
          导入合并备份
        </button>
        <input ref={fileRef} type="file" accept="application/json,.json" onChange={handleImportFile} className="hidden" />
      </div>

      <div className="mt-4 border-t border-line pt-4">
        {syncConfig ? (
          <div className="space-y-3 text-xs">
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 text-emerald-900">
              <p className="font-medium">已连接私有 GitHub Gist</p>
              <p className="mt-1 break-all text-[11px] text-emerald-800">
                Gist ID：<code className="rounded bg-white/80 px-1.5 py-0.5">{syncConfig.gistId}</code>
              </p>
              {syncConfig.lastSyncedAt ? (
                <p className="mt-1 text-[11px] text-emerald-700">
                  最近同步：{new Date(syncConfig.lastSyncedAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })}
                </p>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={syncPhase === "syncing"}
                onClick={handleSyncNow}
                className="rounded-full bg-ink px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-stone-700 disabled:opacity-60"
              >
                {syncPhase === "syncing" ? "同步中…" : "立即双向同步"}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (window.confirm("断开私有 Gist 同步？（本地数据不受影响）")) disconnectGist();
                }}
                className="rounded-full border border-line bg-white px-3.5 py-1.5 text-xs text-muted hover:border-rose-300 hover:text-rose-600"
              >
                断开连接
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleConnect} className="space-y-2.5">
            <p className="text-xs font-medium text-ink-soft">绑定你的私有 GitHub Gist</p>
            <input
              type="password"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder="GitHub Personal Access Token（勾选 gist 权限即可）"
              className="w-full rounded-xl border border-line bg-white px-3 py-2 text-xs text-ink outline-none placeholder:text-stone-400 focus:border-amber-400"
            />
            <input
              type="text"
              value={gistId}
              onChange={(e) => setGistId(e.target.value)}
              placeholder="已有 Gist ID（首次绑定可留空，系统会自动新建一个私有 Gist）"
              className="w-full rounded-xl border border-line bg-white px-3 py-2 text-xs text-ink outline-none placeholder:text-stone-400 focus:border-amber-400"
            />
            <button
              type="submit"
              disabled={!token.trim() || syncPhase === "syncing"}
              className="rounded-xl bg-ink px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-stone-700 disabled:opacity-50"
            >
              {syncPhase === "syncing" ? "连接中…" : gistId.trim() ? "绑定并合并同步" : "新建私有 Gist 并同步"}
            </button>
          </form>
        )}

        {syncMessage && !err && !note ? (
          <p className={`mt-2 text-xs ${syncPhase === "error" ? "text-rose-600" : "text-muted"}`}>
            {syncMessage}
          </p>
        ) : null}
        {note ? <p className="mt-2 text-xs text-emerald-700">{note}</p> : null}
        {err ? <p className="mt-2 text-xs text-rose-600">{err}</p> : null}
      </div>
    </section>
  );
}
