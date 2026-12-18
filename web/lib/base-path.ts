// 统一拼接静态部署子路径（如 GitHub Pages 的 /morning-brief）
export const BASE_PATH = (process.env.NEXT_PUBLIC_BASE_PATH ?? "").replace(/\/+$/, "");

export function withBase(p: string): string {
  const normalized = p.startsWith("/") ? p : `/${p}`;
  return `${BASE_PATH}${normalized}`;
}
