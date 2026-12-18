"use client";

import { useSyncExternalStore } from "react";

const THEME_KEY = "morning-brief:theme";
const listeners = new Set<() => void>();

function readTheme(): "light" | "dark" {
  if (typeof document === "undefined") return "light";
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

function toggleTheme() {
  const next = readTheme() === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  try {
    localStorage.setItem(THEME_KEY, next);
  } catch {
    // 忽略无痕模式写入错误
  }
  for (const cb of listeners) cb();
}

export default function ThemeToggle() {
  const theme = useSyncExternalStore(subscribe, readTheme, () => "light");
  const isDark = theme === "dark";

  return (
    <button
      type="button"
      onClick={toggleTheme}
      title={isDark ? "切换为纸感亮色模式" : "切换为护眼暗色模式"}
      aria-label={isDark ? "切换为亮色模式" : "切换为护眼暗色模式"}
      className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-line bg-white text-sm text-ink-soft transition-colors hover:border-amber-300 hover:text-amber-700"
    >
      {isDark ? "☀️" : "🌙"}
    </button>
  );
}
