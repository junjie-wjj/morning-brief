"use client";

import { useEffect, useMemo, useState } from "react";
import { computeInsights } from "@/lib/client-filters";
import { fetchLatest, fetchManifest, getCachedLatest, getCachedManifest } from "@/lib/data-client";
import type { FilterOptions, LatestPayload, ManifestPayload } from "@/lib/types";
import { useAppStore } from "../providers";
import SettingsForm from "./SettingsForm";
import { IconSliders } from "../components/Icons";

const EMPTY_OPTIONS: FilterOptions = { tags: [], sources: [], products: [] };

export default function SettingsPage() {
  const { hydrated, state, dataVersion } = useAppStore();
  const [latest, setLatest] = useState<LatestPayload | null>(() => getCachedLatest());
  const [manifest, setManifest] = useState<ManifestPayload | null>(() => getCachedManifest());

  useEffect(() => {
    let active = true;
    Promise.all([fetchLatest(dataVersion > 0).catch(() => null), fetchManifest(dataVersion > 0).catch(() => null)]).then(
      ([l, m]) => {
        if (!active) return;
        if (l) setLatest(l);
        if (m) setManifest(m);
      },
    );
    return () => {
      active = false;
    };
  }, [dataVersion]);

  const options = manifest?.filterOptions ?? latest?.filterOptions ?? EMPTY_OPTIONS;
  const insights = useMemo(
    () => computeInsights(latest?.items ?? [], state, manifest?.totalItems ?? latest?.items.length),
    [latest, state, manifest],
  );

  return (
    <div className="max-w-2xl">
      <header>
        <p className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.22em] text-amber-700">
          <IconSliders className="h-4 w-4" />
          Preferences
        </p>
        <h1 className="mt-1 font-serif text-2xl font-semibold tracking-tight text-ink">筛选设置</h1>
        <p className="mt-2 text-sm leading-6 text-muted">
          设置实时保存在你的浏览器本地，只影响你自己的视图，不会干扰他人；开启私有 Gist 同步后可跨设备一致。
        </p>
      </header>
      <SettingsForm
        key={`${hydrated ? "h" : "s"}-${state.settingsUpdatedAt || "0"}`}
        initial={state.settings}
        options={options}
        insights={insights}
      />
    </div>
  );
}
