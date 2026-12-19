// 0 Token 纯本地 Markdown 笔记导出（供「稍后读」一键复制或下载 .md 存入 Obsidian / Notion / 飞书）
import type { BriefItem, DeepReadEntry } from "./types";

export function formatReadingListMarkdown(
  items: BriefItem[],
  deepReadCache: Record<string, DeepReadEntry> = {},
  exportedAt = new Date(),
): string {
  const day = exportedAt.toLocaleDateString("sv-SE", { timeZone: "Asia/Shanghai" });
  const lines: string[] = [
    `# ☀️ 信息早餐 · 稍后读收藏笔记`,
    "",
    `> 导出日期：${day} · 共 ${items.length} 篇`,
    "",
  ];

  items.forEach((it, idx) => {
    const title = (it.zh || it.title || "无标题").trim();
    const metaParts = [
      it.product || it.source,
      it.tag,
      it.score ? `${it.score}分` : "",
      it.issue || (it.date ? it.date.slice(0, 10) : ""),
    ].filter(Boolean);

    lines.push(`## ${idx + 1}. [${title}](${it.link})`);
    if (metaParts.length) lines.push(`- **来源与标签**：${metaParts.join(" · ")}`);
    if (it.zh && it.title && it.zh.trim() !== it.title.trim()) {
      lines.push(`- **原标题**：${it.title.trim()}`);
    }
    if (it.summary?.trim()) {
      lines.push(`- **导读摘要**：${it.summary.trim()}`);
    }
    const points = (it.points || deepReadCache[it.link]?.points || "").trim();
    if (points) {
      lines.push("- **精读要点**：");
      for (const row of points.split("\n").map((s) => s.trim()).filter(Boolean)) {
        lines.push(`  - ${row.replace(/^[·•\-*]\s*/, "")}`);
      }
    }
    lines.push("");
  });

  return lines.join("\n").trim() + "\n";
}

export function downloadTextFile(filename: string, content: string, mime = "text/markdown;charset=utf-8"): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
