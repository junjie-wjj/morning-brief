"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { computeInsights } from "@/lib/client-filters";
import { fetchLatest, fetchManifest, getCachedLatest, getCachedManifest } from "@/lib/data-client";
import type { FilterOptions, LatestPayload, ManifestPayload } from "@/lib/types";
import { useAppStore } from "../providers";
import SettingsForm from "./SettingsForm";
import Loading from "../loading";
import { IconSliders } from "../components/Icons";

const EMPTY_OPTIONS: FilterOptions = { tags: [], sources: [], products: [] };

function SettingsInner() {
  const { state, dataVersion } = useAppStore();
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
    <div className="mx-auto max-w-3xl">
      <header>
        <p className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.22em] text-amber-700">
          <IconSliders className="h-4 w-4" />
          Preferences
        </p>
        <h1 className="mt-1 font-serif text-2xl font-semibold tracking-tight text-ink">偏好与设置</h1>
        <p className="mt-1.5 text-sm leading-6 text-muted">
          所有改动 0ms 即时自动保存在本地浏览器，无需点保存、互不干扰他人。
        </p>
      </header>
      <SettingsForm
        options={options}
        insights={insights}
        sourceStats={manifest?.sourceStats ?? latest?.sourceStats}
      />
    </div>
  );
}

export default function SettingsPage() {
  return (
    <Suspense fallback={<Loading />}>
      <SettingsInner />
    </Suspense>
  );
}
