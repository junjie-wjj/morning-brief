// 点对点私有 GitHub Gist 同步客户端：数据直接在用户浏览器与用户自己的私有 Gist 间传输，
// 不经过任何中间服务器，也不触碰站长数据。
import { normalizeUserState } from "./client-filters";
import type { UserState } from "./types";

export const GIST_FILENAME = "morning-brief-state.json";

function headers(token: string) {
  return {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${token.trim()}`,
    "Content-Type": "application/json",
  };
}

/** 用用户的 GitHub Token（需 gist 权限）新建一个私有 Gist，返回 gistId */
export async function createPrivateGist(token: string, state: UserState): Promise<string> {
  const res = await fetch("https://api.github.com/gists", {
    method: "POST",
    headers: headers(token),
    body: JSON.stringify({
      description: "morning-brief 个人阅读状态与偏好同步（自动维护，请勿公开）",
      public: false,
      files: {
        [GIST_FILENAME]: { content: JSON.stringify(state, null, 2) },
      },
    }),
  });
  if (!res.ok) {
    throw new Error(`创建私有 Gist 失败（HTTP ${res.status}），请确认 Token 具备 gist 权限`);
  }
  const data = (await res.json()) as { id?: string };
  if (!data.id) throw new Error("GitHub 未返回 Gist ID");
  return data.id;
}

/** 从指定私有 Gist 拉取远端 UserState */
export async function pullGistState(token: string, gistId: string): Promise<UserState | null> {
  const res = await fetch(`https://api.github.com/gists/${encodeURIComponent(gistId.trim())}`, {
    headers: headers(token),
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(`读取 Gist 失败（HTTP ${res.status}），请检查 Gist ID 与 Token`);
  }
  const gist = (await res.json()) as {
    files?: Record<string, { content?: string; truncated?: boolean; raw_url?: string }>;
  };
  const file = gist.files?.[GIST_FILENAME];
  if (!file) return null;
  let raw = file.content ?? "";
  if (file.truncated && file.raw_url) {
    const r2 = await fetch(file.raw_url, { headers: headers(token), cache: "no-store" });
    if (!r2.ok) throw new Error(`拉取 Gist 原文失败（HTTP ${r2.status}）`);
    raw = await r2.text();
  }
  if (!raw.trim()) return null;
  return normalizeUserState(JSON.parse(raw));
}

/** 将合并后的 UserState 写回私有 Gist */
export async function pushGistState(token: string, gistId: string, state: UserState): Promise<void> {
  const res = await fetch(`https://api.github.com/gists/${encodeURIComponent(gistId.trim())}`, {
    method: "PATCH",
    headers: headers(token),
    body: JSON.stringify({
      files: {
        [GIST_FILENAME]: { content: JSON.stringify(state, null, 2) },
      },
    }),
  });
  if (!res.ok) {
    throw new Error(`写入 Gist 失败（HTTP ${res.status}）`);
  }
}
