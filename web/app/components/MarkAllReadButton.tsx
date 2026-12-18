"use client";

import { useAppStore } from "../providers";
import { IconCheck } from "./Icons";

export default function MarkAllReadButton({
  links,
  scopeLabel,
  label = "全部已读",
}: {
  links: string[];
  scopeLabel: string;
  label?: string;
}) {
  const { markAllRead } = useAppStore();
  if (links.length <= 0) return null;

  function handleClick() {
    if (!window.confirm(`确定把${scopeLabel}的 ${links.length} 条未读标为已读？`)) return;
    markAllRead(links);
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      title={`把${scopeLabel}的未读全部标为已读`}
      className="inline-flex items-center gap-1 rounded-full border border-line bg-white px-2.5 py-1 text-xs text-ink-soft transition-colors hover:border-emerald-300 hover:text-emerald-700"
    >
      <IconCheck className="h-3.5 w-3.5" />
      {label}
    </button>
  );
}
