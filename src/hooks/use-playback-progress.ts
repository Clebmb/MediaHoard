"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { getAppStorageItem, setAppStorageItem } from "@/lib/app-storage";
import { useProfiles } from "@/providers/ProfileProvider";
import type { PlayerProgressPayload, PlayerSubtitlePayload } from "@player/types";

export type PlaybackProgressEntry = PlayerProgressPayload & {
  time: number;
  duration: number;
  updatedAt: number;
};

export const PLAYBACK_PROGRESS_STORAGE_KEY = "mediahoard_playback_progress";

export const buildPlaybackProgressItemKey = (type: string, id: string, episodeId?: string | null) =>
  `${type}:${id}:${episodeId || "main"}`;

const normalizeEntry = (value: unknown): PlaybackProgressEntry | null => {
  if (!value || typeof value !== "object") return null;
  const entry = value as Partial<PlaybackProgressEntry>;
  if (!entry.itemKey || !entry.type || !entry.id || !entry.title) return null;
  const time = typeof entry.time === "number" && Number.isFinite(entry.time) ? entry.time : 0;
  const duration = typeof entry.duration === "number" && Number.isFinite(entry.duration) ? entry.duration : 0;
  if (time < 20 || (duration > 0 && time / duration >= 0.92)) return null;

  return {
    ...entry,
    storageKey: entry.storageKey || PLAYBACK_PROGRESS_STORAGE_KEY,
    itemKey: entry.itemKey,
    type: entry.type,
    id: entry.id,
    title: entry.title,
    time,
    duration,
    updatedAt: typeof entry.updatedAt === "number" ? entry.updatedAt : Date.now(),
    subtitles: (entry.subtitles || []) as PlayerSubtitlePayload[],
  };
};

export function usePlaybackProgress() {
  const { getStorageKey, isLoaded: profilesLoaded } = useProfiles();
  const storageKey = useMemo(() => getStorageKey(PLAYBACK_PROGRESS_STORAGE_KEY), [getStorageKey]);
  const [entriesByKey, setEntriesByKey] = useState<Record<string, PlaybackProgressEntry>>({});
  const [isLoaded, setIsLoaded] = useState(false);

  const reload = useCallback(async () => {
    if (!profilesLoaded) return;
    const stored = await getAppStorageItem(storageKey);
    const parsed = stored ? JSON.parse(stored) as Record<string, unknown> : {};
    const normalized = Object.fromEntries(
      Object.entries(parsed)
        .map(([key, value]) => [key, normalizeEntry(value)] as const)
        .filter((entry): entry is [string, PlaybackProgressEntry] => Boolean(entry[1])),
    );
    setEntriesByKey(normalized);
    setIsLoaded(true);
  }, [profilesLoaded, storageKey]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        await reload();
      } catch {
        if (!cancelled) {
          setEntriesByKey({});
          setIsLoaded(true);
        }
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [reload]);

  useEffect(() => {
    const onFocus = () => {
      void reload();
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [reload]);

  const entries = useMemo(
    () => Object.values(entriesByKey).sort((a, b) => b.updatedAt - a.updatedAt),
    [entriesByKey],
  );

  const getProgress = useCallback((type: string, id: string, episodeId?: string | null) => {
    return entriesByKey[buildPlaybackProgressItemKey(type, id, episodeId)] || null;
  }, [entriesByKey]);

  const saveProgress = useCallback(async (entry: PlaybackProgressEntry) => {
    const next = { ...entriesByKey, [entry.itemKey]: entry };
    setEntriesByKey(next);
    await setAppStorageItem(storageKey, JSON.stringify(next));
  }, [entriesByKey, storageKey]);

  return {
    entries,
    entriesByKey,
    getProgress,
    isLoaded,
    reload,
    saveProgress,
    storageKey,
  };
}
