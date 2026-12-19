"use client";

import { useAppStore } from "../providers";

/** 全局底部 4.5 秒删除撤销浮动条（单条删除 / 整天删除 / 批量清理均支持一键后悔） */
export default function UndoDeleteToast() {
  const { undoDeleteToast, restoreItems, dismissUndoToast } = useAppStore();
  if (!undoDeleteToast || undoDeleteToast.links.length === 0) return null;

  function handleUndo() {
    if (!undoDeleteToast) return;
    restoreItems(undoDeleteToast.links);
    dismissUndoToast();
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-5 left-1/2 z-50 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-3 rounded-full border border-stone-700/80 bg-stone-900/95 px-4 py-2.5 text-xs text-stone-100 shadow-lift backdrop-blur"
    >
      <span className="truncate">
        已移除 <strong className="font-semibold text-white">{undoDeleteToast.label}</strong>
      </span>
      <button
        type="button"
        onClick={handleUndo}
        className="shrink-0 rounded-full bg-amber-500 px-2.5 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-amber-400"
      >
        撤销
      </button>
      <button
        type="button"
        onClick={dismissUndoToast}
        aria-label="关闭提示"
        className="shrink-0 text-stone-400 transition-colors hover:text-white"
      >
        ✕
      </button>
    </div>
  );
}
