export type ParsedCatalogUrl = {
  manifestUrl: string;
  type: string;
  id: string;
};

export type ParsedMDBListUrl = {
  username: string;
  slug: string;
};

export type ParsedTraktListUrl = {
  username: string;
  slug: string;
};

export const normalizeListUrl = (input: string) => {
  let next = input.trim();

  if (next.startsWith("stremio://")) {
    next = next.replace("stremio://", "https://");
  }

  if (next.startsWith("nuvio://")) {
    next = next.replace("nuvio://", "https://");
  }

  return next;
};

export const toManifestCandidates = (input: string) => {
  const normalized = normalizeListUrl(input);
  const candidates = [normalized];

  if (!normalized.endsWith(".json")) {
    candidates.push(`${normalized.replace(/\/$/, "")}/manifest.json`);
  }

  return Array.from(new Set(candidates));
};

export const parseCatalogUrl = (input: string): ParsedCatalogUrl | null => {
  const normalized = normalizeListUrl(input);

  try {
    const url = new URL(normalized);
    const parts = url.pathname.split("/").filter(Boolean);
    const catalogIndex = parts.indexOf("catalog");

    if (catalogIndex < 0 || parts.length < catalogIndex + 3) {
      return null;
    }

    const type = decodeURIComponent(parts[catalogIndex + 1]);
    const id = decodeURIComponent(parts[catalogIndex + 2].replace(/\.json$/, ""));
    const baseParts = parts.slice(0, catalogIndex);
    const manifestPath = `/${[...baseParts, "manifest.json"].join("/")}`;

    return {
      manifestUrl: new URL(manifestPath, url.origin).toString(),
      type,
      id,
    };
  } catch {
    return null;
  }
};

export const parseMDBListUrl = (input: string): ParsedMDBListUrl | null => {
  const normalized = normalizeListUrl(input);

  try {
    const url = new URL(normalized);
    if (url.hostname.replace(/^www\./, "") !== "mdblist.com") {
      return null;
    }

    const parts = url.pathname.split("/").filter(Boolean);
    if (parts[0] !== "lists" || !parts[1] || !parts[2]) {
      return null;
    }

    return {
      username: decodeURIComponent(parts[1]),
      slug: decodeURIComponent(parts[2]),
    };
  } catch {
    return null;
  }
};

export const parseTraktListUrl = (input: string): ParsedTraktListUrl | null => {
  const normalized = normalizeListUrl(input);

  try {
    const url = new URL(normalized);
    if (url.hostname.replace(/^www\./, "") !== "trakt.tv") {
      return null;
    }

    const parts = url.pathname.split("/").filter(Boolean);
    if (parts[0] !== "users" || !parts[1] || parts[2] !== "lists" || !parts[3]) {
      return null;
    }

    return {
      username: decodeURIComponent(parts[1]),
      slug: decodeURIComponent(parts[3]),
    };
  } catch {
    return null;
  }
};

export const createMDBListVirtualManifestUrl = (list: ParsedMDBListUrl) => {
  return `mediahoard://mdblist/${encodeURIComponent(list.username)}/${encodeURIComponent(list.slug)}`;
};

export const createTraktVirtualManifestUrl = (list: ParsedTraktListUrl) => {
  return `mediahoard://trakt/${encodeURIComponent(list.username)}/${encodeURIComponent(list.slug)}`;
};
