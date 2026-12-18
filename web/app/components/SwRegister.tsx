"use client";

import { useEffect } from "react";
import { withBase } from "@/lib/base-path";

// 注册 Stale-While-Revalidate Service Worker（兼顾 PWA 可安装 + 二次打开 0ms 秒开）
export default function SwRegister() {
  useEffect(() => {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register(withBase("/sw.js"), { scope: withBase("/") }).catch(() => {
      /* 注册失败不影响站点正常使用 */
    });
  }, []);
  return null;
}
