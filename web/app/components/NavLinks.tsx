"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAppStore } from "../providers";
import ThemeToggle from "./ThemeToggle";

const ITEMS = [
  { href: "/", label: "首页" },
  { href: "/weekly", label: "周报" },
  { href: "/later", label: "稍后读" },
  { href: "/archive", label: "历史" },
  { href: "/settings", label: "设置" },
];

export default function NavLinks() {
  const pathname = usePathname() || "/";
  const { hydrated, state } = useAppStore();

  const laterCount = hydrated
    ? Object.entries(state.status).filter(([link, st]) => st === "later" && !state.deleted.includes(link)).length
    : 0;

  return (
    <div className="flex items-center gap-1.5 sm:gap-2">
      <nav className="no-scrollbar flex items-center gap-0.5 overflow-x-auto sm:gap-1" aria-label="主导航">
        {ITEMS.map((item) => {
          const active = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
          const showBadge = item.href === "/later" && laterCount > 0;
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? "page" : undefined}
              className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-1.5 text-[12.5px] font-medium transition-colors sm:px-3.5 sm:text-sm ${
                active
                  ? "bg-ink text-white shadow-sm"
                  : "text-muted hover:bg-paper-deep hover:text-ink"
              }`}
            >
              <span>{item.label}</span>
              {showBadge ? (
                <span
                  className={`rounded-full px-1.5 py-0.2 text-[10px] font-semibold tabular-nums ${
                    active ? "bg-white/20 text-white" : "bg-amber-100 text-amber-800"
                  }`}
                >
                  {laterCount}
                </span>
              ) : null}
            </Link>
          );
        })}
      </nav>
      <ThemeToggle />
    </div>
  );
}
