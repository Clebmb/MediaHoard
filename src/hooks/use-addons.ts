"use client";

import { useState, useEffect } from "react";
import { Addon, AddonCatalog } from "@/components/addons/addon-card";
import { useProfiles } from "@/providers/ProfileProvider";
import { getAppStorageItem, setAppStorageItem } from "@/lib/app-storage";
import { normalizeListUrl, toManifestCandidates } from "@/lib/list-url";

interface AddonManifest {
  id?: string;
  name?: string;
  description?: string;
  version?: string;
  author?: string;
  logo?: string;
  icon?: string;
  catalogs?: AddonCatalog[];
  resources?: Array<string | { name: string; types?: string[]; idPrefixes?: string[] }>;
  types?: string[];
  idPrefixes?: string[];
}

const addonsChangedEventName = "mediahoard:addons-changed";

type AddonsChangedEvent = CustomEvent<{ storageKey: string; addons: Addon[] }>;

const inferAddonType = (originalUrl: string, formattedUrl: string, manifest: AddonManifest): Addon["type"] => {
  const source = `${originalUrl} ${formattedUrl} ${manifest.id || ""} ${manifest.name || ""}`.toLowerCase();
  return source.includes("nuvio") ? "nuvio" : "stremio";
};

export function useAddons() {
  const [installedAddons, setInstalledAddons] = useState<Addon[]>([]);
  const { getStorageKey, isLoaded: profilesLoaded } = useProfiles();
  const [isLoaded, setIsLoaded] = useState(false);
  const storageKey = getStorageKey("mediahoard_addons");

  // Load from localStorage on mount
  useEffect(() => {
    if (!profilesLoaded) return;

    let isCancelled = false;
    setIsLoaded(false);

    const loadInstalledAddons = async () => {
      try {
        const stored = await getAppStorageItem(storageKey);
        const parsedAddons = stored ? JSON.parse(stored) : [];
        await Promise.resolve();

        if (!isCancelled) {
          setInstalledAddons(parsedAddons);
        }
      } catch (e) {
        console.error("Failed to load addons from local storage", e);
      } finally {
        if (!isCancelled) {
          setIsLoaded(true);
        }
      }
    };

    void loadInstalledAddons();

    return () => {
      isCancelled = true;
    };
  }, [profilesLoaded, storageKey]);

  useEffect(() => {
    if (!profilesLoaded) return;

    const handleAddonsChanged = (event: Event) => {
      const { addons, storageKey: changedStorageKey } = (event as AddonsChangedEvent).detail;
      if (changedStorageKey === storageKey) {
        setInstalledAddons(addons);
      }
    };

    window.addEventListener(addonsChangedEventName, handleAddonsChanged);
    return () => window.removeEventListener(addonsChangedEventName, handleAddonsChanged);
  }, [profilesLoaded, storageKey]);

  // Save to localStorage whenever installedAddons changes
  useEffect(() => {
    if (isLoaded && profilesLoaded) {
      void setAppStorageItem(storageKey, JSON.stringify(installedAddons));
    }
  }, [installedAddons, isLoaded, profilesLoaded, storageKey]);

  const updateInstalledAddons = (nextAddons: Addon[]) => {
    setInstalledAddons(nextAddons);
    void setAppStorageItem(storageKey, JSON.stringify(nextAddons));
    window.dispatchEvent(new CustomEvent(addonsChangedEventName, {
      detail: { storageKey, addons: nextAddons },
    }));
  };

  const installAddon = async (url: string) => {
    const manifestCandidates = toManifestCandidates(url);
    let lastError = "Failed to fetch manifest";

    try {
      let formattedUrl = normalizeListUrl(url);
      let manifest: AddonManifest | null = null;

      for (const candidate of manifestCandidates) {
        const res = await fetch(`/api/addon/manifest?url=${encodeURIComponent(candidate)}`);

        if (!res.ok) {
          const errorData = await res.json().catch(() => null) as { error?: string; details?: string } | null;
          lastError = errorData?.error || errorData?.details || "Failed to fetch manifest";
          continue;
        }

        manifest = await res.json() as AddonManifest;
        formattedUrl = candidate;
        break;
      }

      if (!manifest) {
        throw new Error(lastError);
      }

      if (!manifest.id || !manifest.name || !manifest.version) {
        throw new Error("Invalid Stremio/Nuvio-compatible manifest format");
      }

      // Convert Stremio manifest to our Addon format
      const newAddon: Addon = {
        id: manifest.id,
        name: manifest.name,
        description: manifest.description || "No description provided.",
        version: manifest.version,
        author: manifest.author || "Unknown",
        icon: manifest.logo || manifest.icon || undefined,
        isInstalled: true,
        type: inferAddonType(url, formattedUrl, manifest),
        manifestUrl: formattedUrl,
        catalogs: manifest.catalogs || [],
        resources: manifest.resources || [],
        types: manifest.types || [],
        idPrefixes: manifest.idPrefixes || [],
      };

      const existingIndex = installedAddons.findIndex((a) => a.id === newAddon.id);
      const nextAddons = existingIndex >= 0
        ? installedAddons.map((addon, index) => index === existingIndex ? newAddon : addon)
        : [...installedAddons, newAddon];

      setInstalledAddons(nextAddons);
      await setAppStorageItem(storageKey, JSON.stringify(nextAddons));
      window.dispatchEvent(new CustomEvent(addonsChangedEventName, {
        detail: { storageKey, addons: nextAddons },
      }));

      return { success: true, addon: newAddon };
    } catch (error: unknown) {
      console.error("Install addon error:", error);
      return { success: false, error: error instanceof Error ? error.message : "Failed to install addon" };
    }
  };

  const uninstallAddon = (id: string) => {
    updateInstalledAddons(installedAddons.filter((a) => a.id !== id));
  };

  return {
    installedAddons,
    isLoaded,
    installAddon,
    uninstallAddon,
    setAddons: updateInstalledAddons,
  };
}
