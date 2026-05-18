"use client";

import type { Addon } from "@/components/addons/addon-card";
import type { MediaItem } from "@/components/media/media-card";
import { fetchStremioMeta } from "@/hooks/use-details";

export const isSparseCatalogItem = (item: MediaItem) => {
  return !item.poster || !item.name || item.name === "Untitled";
};

export const enrichCatalogItemsWithMetadata = async (
  items: MediaItem[],
  addons: Addon[],
  fallbackType: string,
) => {
  if (items.length === 0) {
    return items;
  }

  return Promise.all(items.map(async (item) => {
    if (!item.id || !isSparseCatalogItem(item)) {
      return item;
    }

    const meta = await fetchStremioMeta(addons, item.type || fallbackType, item.id);
    if (!meta) {
      return item;
    }

    return {
      ...item,
      ...meta,
      id: item.id,
      type: item.type || meta.type || fallbackType,
      name: meta.name || item.name || "Untitled",
      poster: meta.poster || item.poster,
      description: meta.description || item.description,
      releaseInfo: meta.releaseInfo || item.releaseInfo,
      imdbRating: meta.imdbRating?.toString() || item.imdbRating,
    } satisfies MediaItem;
  }));
};
