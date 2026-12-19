// 0 Token 纯浏览器 Canvas 2D 高清杂志日报长图导出器（1080px Retina 2× PNG，零外部依赖）

export interface PosterRow {
  num: number;
  title: string;
  source: string;
  score?: number | null;
}

export interface PosterSection {
  title: string;
  accentHex: string;
  badgeBgHex: string;
  badgeTextHex: string;
  rows: PosterRow[];
}

export interface DigestPosterPayload {
  issue: string | null;
  dateLine: string;
  weekday: string;
  totalCount: number;
  sections: PosterSection[];
}

const FONT_SANS = '"PingFang SC", "Microsoft YaHei", "Hiragino Sans GB", system-ui, -apple-system, sans-serif';
const FONT_SERIF = '"Songti SC", "Noto Serif SC", "Source Han Serif SC", Georgia, serif';
const FONT_MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines = 2): string[] {
  const chars = [...String(text ?? "").trim()];
  if (!chars.length) return [];
  const lines: string[] = [];
  let cur = "";

  for (let i = 0; i < chars.length; i++) {
    const next = cur + chars[i];
    if (ctx.measureText(next).width <= maxWidth) {
      cur = next;
    } else {
      if (lines.length + 1 >= maxLines) {
        let trimmed = cur;
        while (trimmed.length > 1 && ctx.measureText(`${trimmed}…`).width > maxWidth) {
          trimmed = trimmed.slice(0, -1);
        }
        lines.push(`${trimmed}…`);
        return lines;
      }
      lines.push(cur || chars[i]);
      cur = cur ? chars[i] : "";
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

function drawRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

/** 将当前每日精报绘制为 1080px 宽高清 2× PNG 长图并触发下载 */
export async function exportDigestAsPng(payload: DigestPosterPayload): Promise<void> {
  const DPR = 2;
  const W = 540; // 逻辑宽度 540 × 2 DPR = 1080px 高清图，微信/小红书竖屏浏览最清晰
  const PAD = 24;
  const CARD_W = W - PAD * 2;
  const CARD_PAD_X = 18;
  const TITLE_MAX_W = CARD_W - CARD_PAD_X * 2 - 34;

  // 1. 预测量每行排版高度，精确计算画布总高
  const measureCanvas = document.createElement("canvas");
  const mCtx = measureCanvas.getContext("2d");
  if (!mCtx) throw new Error("当前浏览器不支持 Canvas 绘图");
  mCtx.font = `600 14.5px ${FONT_SANS}`;

  const measuredSections = payload.sections.map((sec) => {
    const rows = sec.rows.map((row) => {
      const lines = wrapText(mCtx, row.title, TITLE_MAX_W, 2);
      const rowH = Math.max(28, lines.length * 20 + 10);
      return { row, lines, rowH };
    });
    const headerH = 38;
    const bodyH = rows.reduce((sum, r) => sum + r.rowH, 0) + 14;
    return { sec, rows, cardH: headerH + bodyH };
  });

  const HEADER_H = 122;
  const FOOTER_H = 54;
  const SECTION_GAP = 14;
  const totalCardsH = measuredSections.reduce((sum, s) => sum + s.cardH, 0)
    + Math.max(0, measuredSections.length - 1) * SECTION_GAP;
  const H = HEADER_H + totalCardsH + FOOTER_H;

  // 2. 正式 2× 高清绘制
  const canvas = document.createElement("canvas");
  canvas.width = W * DPR;
  canvas.height = H * DPR;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 初始化失败");
  ctx.scale(DPR, DPR);
  ctx.textBaseline = "top";

  // 柔和晨光渐变背景
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, "#eaf6fd");
  bg.addColorStop(0.45, "#f7f4ee");
  bg.addColorStop(1, "#fff8eb");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // 顶部装饰微光
  const glow = ctx.createRadialGradient(W * 0.85, 30, 10, W * 0.85, 30, 220);
  glow.addColorStop(0, "rgba(245, 158, 11, 0.14)");
  glow.addColorStop(1, "rgba(245, 158, 11, 0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, 240);

  // 顶部日期标题区
  ctx.fillStyle = "#b45309";
  ctx.font = `600 11px ${FONT_SANS}`;
  ctx.fillText("● 今日目录 · 信息早餐 AI DAILY BRIEF", PAD, 24);

  ctx.fillStyle = "#1c1917";
  ctx.font = `700 26px ${FONT_SERIF}`;
  ctx.fillText(`${payload.dateLine} ${payload.weekday} AI日报`.trim(), PAD, 45);

  ctx.fillStyle = "#78716c";
  ctx.font = `500 12px ${FONT_SANS}`;
  ctx.fillText(`精选 ${payload.totalCount} 条 · ${payload.sections.length} 个板块`, PAD, 84);

  // 逐板块渲染圆角白卡片
  let y = HEADER_H;
  for (const { sec, rows, cardH } of measuredSections) {
    // 卡片柔和投影与白底
    ctx.save();
    ctx.shadowColor = "rgba(28, 25, 23, 0.06)";
    ctx.shadowBlur = 16;
    ctx.shadowOffsetY = 4;
    drawRoundRect(ctx, PAD, y, CARD_W, cardH, 16);
    ctx.fillStyle = "#ffffff";
    ctx.fill();
    ctx.restore();

    drawRoundRect(ctx, PAD, y, CARD_W, cardH, 16);
    ctx.strokeStyle = "rgba(214, 211, 209, 0.7)";
    ctx.lineWidth = 1;
    ctx.stroke();

    // 板块头：左侧色条 + 板块名 + 右侧条数
    drawRoundRect(ctx, PAD + CARD_PAD_X, y + 12, 4, 15, 2);
    ctx.fillStyle = sec.accentHex;
    ctx.fill();

    ctx.fillStyle = sec.accentHex;
    ctx.font = `700 14px ${FONT_SANS}`;
    ctx.fillText(sec.title, PAD + CARD_PAD_X + 10, y + 12);

    ctx.fillStyle = "#a8a29e";
    ctx.font = `500 11px ${FONT_SANS}`;
    const countLabel = `${rows.length} 条`;
    const cw = ctx.measureText(countLabel).width;
    ctx.fillText(countLabel, PAD + CARD_W - CARD_PAD_X - cw, y + 14);

    // 板块头分割线
    ctx.strokeStyle = "rgba(231, 229, 228, 0.8)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(PAD + CARD_PAD_X, y + 36);
    ctx.lineTo(PAD + CARD_W - CARD_PAD_X, y + 36);
    ctx.stroke();

    // 逐行编号清单
    let rowY = y + 44;
    for (const { row, lines, rowH } of rows) {
      // 编号胶囊
      drawRoundRect(ctx, PAD + CARD_PAD_X, rowY + 1, 24, 18, 5);
      ctx.fillStyle = sec.badgeBgHex;
      ctx.fill();

      ctx.fillStyle = sec.badgeTextHex;
      ctx.font = `700 11px ${FONT_MONO}`;
      const numStr = String(row.num).padStart(2, "0");
      const nw = ctx.measureText(numStr).width;
      ctx.fillText(numStr, PAD + CARD_PAD_X + (24 - nw) / 2, rowY + 4);

      // 标题（1-2 行）
      ctx.fillStyle = "#1c1917";
      ctx.font = `600 14.5px ${FONT_SANS}`;
      lines.forEach((line, idx) => {
        ctx.fillText(line, PAD + CARD_PAD_X + 32, rowY + idx * 20);
      });

      rowY += rowH;
    }

    y += cardH + SECTION_GAP;
  }

  // 底部水印落款
  ctx.fillStyle = "#a8a29e";
  ctx.font = `500 11px ${FONT_SANS}`;
  ctx.fillText("由 信息早餐 morning-brief 自动整理 · 仅供参考，以原文为准", PAD, H - 30);

  // 导出 PNG 并下载
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("生成 PNG 图片失败");
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `ai-brief-${payload.issue || new Date().toISOString().slice(0, 10)}.png`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
