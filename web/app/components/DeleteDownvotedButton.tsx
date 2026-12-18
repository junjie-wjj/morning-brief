"use client";

import { useAppStore } from "../providers";
import { IconTrash } from "./Icons";

export default function DeleteDownvotedButton({ links }: { links: string[] }) {
  const { deleteDownvoted } = useAppStore();
  if (links.length <= 0) return null;

  function purge() {
    if (!window.confirm(`确定在本地移除 ${links.length} 条点过「踩」的条目？（赞踩记录保留，继续用于排序）`)) return;
    deleteDownvoted(links);
  }

  return (
    <button
      type="button"
      onClick={purge}
      className="inline-flex items-center gap-1 rounded-full border border-line bg-white px-2.5 py-1 text-xs text-ink-soft transition-colors hover:border-rose-300 hover:text-rose-700"
    >
      <IconTrash className="h-3.5 w-3.5" />
      移除全部点踩条目（{links.length}）
    </button>
  );
}
