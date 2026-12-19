import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { BASE_PATH, withBase } from "@/lib/base-path";
import NavLinks from "./components/NavLinks";
import SwRegister from "./components/SwRegister";
import DeepReadDrawer from "./components/DeepReadDrawer";
import UndoDeleteToast from "./components/UndoDeleteToast";
import { IconSun } from "./components/Icons";
import { AppStoreProvider } from "./providers";
import "./globals.css";

export const metadata: Metadata = {
  title: "信息早餐",
  description: "每天早上 7 点自动生成的 AI 领域中文简报",
  manifest: withBase("/manifest.webmanifest"),
  icons: { apple: withBase("/icon-180.png") },
};

export const viewport: Viewport = {
  themeColor: "#F59E0B",
};

// 内联首屏并行预加载 + 零闪烁护眼暗色主题初始化脚本
const PRELOAD_SCRIPT = `(function(){try{var t=localStorage.getItem('morning-brief:theme');if(t==='dark'||(!t&&window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches)){document.documentElement.dataset.theme='dark';}}catch(e){}})();window.__MB_LATEST__=fetch(${JSON.stringify(
  `${BASE_PATH}/data/latest.json`,
)}).then(function(r){return r.ok?r.json():null}).catch(function(){return null});`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN" className="h-full antialiased" suppressHydrationWarning>
      <head>
        <link rel="preload" href={withBase("/data/latest.json")} as="fetch" crossOrigin="anonymous" />
        <link rel="alternate" type="application/rss+xml" title="信息早餐 · AI 每日精选简报" href={withBase("/data/feed.xml")} />
        <script dangerouslySetInnerHTML={{ __html: PRELOAD_SCRIPT }} />
      </head>
      <body className="flex min-h-full flex-col">
        <AppStoreProvider>
          <header className="sticky top-0 z-40 border-b border-line/70 bg-paper/80 backdrop-blur-xl">
            <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-3 sm:px-6">
              <Link href="/" className="flex shrink-0 items-center gap-2.5">
                <span className="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-amber-400 to-orange-600 text-white shadow-sm">
                  <IconSun className="h-5 w-5" />
                </span>
                <span className="leading-tight">
                  <span className="block font-serif text-[17px] font-semibold tracking-tight text-ink">
                    信息早餐
                  </span>
                  <span className="hidden text-[9px] uppercase tracking-[0.2em] text-muted sm:block">
                    AI Daily Brief
                  </span>
                </span>
              </Link>
              <div className="ml-auto min-w-0">
                <NavLinks />
              </div>
            </div>
          </header>

          <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 sm:py-10">
            {children}
          </main>

          <footer className="border-t border-line/70">
            <div className="mx-auto flex max-w-6xl flex-col gap-1 px-4 py-6 text-xs text-muted sm:flex-row sm:items-center sm:justify-between sm:px-6">
              <p>摘要由 LLM 生成，仅供导读，以原文为准；你的已读与偏好保存在本地浏览器。</p>
              <p className="flex items-center gap-3">
                <a href={withBase("/data/feed.xml")} target="_blank" rel="noopener noreferrer" className="hover:text-amber-700 hover:underline">
                  RSS 订阅
                </a>
                <span>·</span>
                <span>morning-brief · 纯静态零成本架构 · 每日自动更新</span>
              </p>
            </div>
          </footer>
          <DeepReadDrawer />
          <UndoDeleteToast />
          <SwRegister />
        </AppStoreProvider>
      </body>
    </html>
  );
}
