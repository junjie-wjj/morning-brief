import type { MetadataRoute } from "next";
import { withBase } from "@/lib/base-path";

// Next.js 静态导出模式（output: "export"）要求显式声明 force-static
export const dynamic = "force-static";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "信息早餐 · AI Daily Brief",
    short_name: "信息早餐",
    description: "每天早上 7 点自动生成的个人 AI 资讯早餐",
    start_url: withBase("/"),
    scope: withBase("/"),
    display: "standalone",
    background_color: "#FFFAF0",
    theme_color: "#F59E0B",
    icons: [
      { src: withBase("/icon-192.png"), sizes: "192x192", type: "image/png" },
      { src: withBase("/icon-512.png"), sizes: "512x512", type: "image/png" },
    ],
  };
}
