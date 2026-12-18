import type { NextConfig } from "next";

// GitHub Pages 项目站点部署在 /<repo> 子路径下，CI 通过 NEXT_PUBLIC_BASE_PATH 自动注入；
// 本地开发或自定义根目录域名时留空即可。
const basePath = (process.env.NEXT_PUBLIC_BASE_PATH ?? "").replace(/\/+$/, "");

const nextConfig: NextConfig = {
  output: "export",
  trailingSlash: true,
  basePath: basePath || undefined,
  images: { unoptimized: true },
  turbopack: {
    root: process.cwd(),
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
