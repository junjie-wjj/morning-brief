// 校验外部文章链接安全性：只放行 http:// 与 https://，防恶意 RSS 注入 javascript: 链接
export function safeHref(raw: string | null | undefined): string {
  if (typeof raw !== "string") return "#";
  const trimmed = raw.trim();
  return /^https?:\/\//i.test(trimmed) ? trimmed : "#";
}
