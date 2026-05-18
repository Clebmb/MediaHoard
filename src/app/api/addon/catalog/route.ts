import { NextResponse } from "next/server";

type MDBListItem = {
  imdb_id?: string;
  imdbid?: string;
  mediatype?: string;
  media_type?: string;
  type?: string;
  title?: string;
  name?: string;
  release_year?: string | number;
  year?: string | number;
  poster?: string;
  description?: string;
};

type TraktListItem = {
  type?: string;
  movie?: {
    title?: string;
    year?: number;
    overview?: string;
    ids?: { imdb?: string };
    images?: { poster?: string[] };
  };
  show?: {
    title?: string;
    year?: number;
    overview?: string;
    ids?: { imdb?: string };
    images?: { poster?: string[] };
  };
};

const traktClientId = "490414ec03fe9a33b2d0c16d58261ebbbd9cf0eee23f213fa0e3eb1d6126d05c";

const buildCatalogUrlCandidates = (manifestUrl: string, catalogPath: string) => {
  const candidates: string[] = [];
  const standardUrl = manifestUrl.replace(/manifest\.json(?:\?.*)?$/, `${catalogPath}.json`);
  if (standardUrl !== manifestUrl) {
    candidates.push(standardUrl);
  }

  try {
    const url = new URL(manifestUrl);
    const pathWithoutJson = url.pathname.replace(/\.json$/, "");
    const directoryPath = url.pathname.replace(/\/[^/]*$/, "");

    candidates.push(new URL(`${pathWithoutJson}/${catalogPath}.json`, url.origin).toString());
    candidates.push(new URL(`${directoryPath}/${catalogPath}.json`, url.origin).toString());
  } catch {}

  return Array.from(new Set(candidates));
};

const fetchMediaHoardListCatalog = async (manifestUrl: string, type: string, skip: string | null) => {
  const url = new URL(manifestUrl);
  if (url.protocol !== "mediahoard:") {
    return null;
  }

  const [, username, slug] = url.pathname.split("/");
  if (!username || !slug) {
    return NextResponse.json({ error: "Invalid URL list source" }, { status: 400 });
  }

  if (url.hostname === "trakt") {
    const endpointType = type === "movie" ? "movies" : "shows";
    const page = Math.floor(Number(skip || "0") / 20) + 1;
    const publicTraktUrl = `https://api.trakt.tv/users/${encodeURIComponent(decodeURIComponent(username))}/lists/${encodeURIComponent(decodeURIComponent(slug))}/items/${endpointType}?limit=20&page=${page}&extended=full`;
    const response = await fetch(publicTraktUrl, {
      headers: {
        "Accept": "application/json",
        "content-type": "application/json",
        "trakt-api-version": "2",
        "trakt-api-key": traktClientId,
      },
    });

    if (!response.ok) {
      return NextResponse.json(
        { error: `Failed to fetch Trakt list: ${response.statusText}` },
        { status: response.status }
      );
    }

    const data = await response.json() as unknown;
    if (!Array.isArray(data)) {
      return NextResponse.json({ error: "Invalid Trakt response format" }, { status: 400 });
    }

    const metas = data
      .map((item: TraktListItem) => {
        const itemData = item.type === "movie" ? item.movie : item.show;
        const itemType = item.type === "movie" ? "movie" : "series";

        return {
          id: itemData?.ids?.imdb,
          type: itemType,
          name: itemData?.title || "Untitled",
          poster: itemData?.images?.poster?.[0] ? `https://${itemData.images.poster[0]}` : undefined,
          description: itemData?.overview,
          releaseInfo: itemData?.year?.toString(),
        };
      })
      .filter((item) => item.id);

    return NextResponse.json({ metas });
  }

  if (url.hostname !== "mdblist") {
    return null;
  }

  const params = new URLSearchParams({
    limit: "20",
    offset: skip || "0",
    unified: "true",
    append_to_response: "ratings",
  });
  const publicJsonUrl = `https://mdblist.com/lists/${encodeURIComponent(decodeURIComponent(username))}/${encodeURIComponent(decodeURIComponent(slug))}/json/?${params.toString()}`;
  const response = await fetch(publicJsonUrl, {
    headers: {
      "Accept": "application/json",
      "User-Agent": "MediaHoard/0.1",
    },
  });

  if (!response.ok) {
    return NextResponse.json(
      { error: `Failed to fetch MDBList list: ${response.statusText}` },
      { status: response.status }
    );
  }

  const data = await response.json() as unknown;
  if (!Array.isArray(data)) {
    return NextResponse.json({ error: "Invalid MDBList response format" }, { status: 400 });
  }

  const metas = data
    .map((item: MDBListItem) => {
      const itemType = item.mediatype === "show" || item.mediatype === "series" || item.media_type === "show" || item.type === "show"
        ? "series"
        : "movie";

      return {
        id: item.imdb_id || item.imdbid,
        type: itemType,
        name: item.title || item.name || "Untitled",
        poster: item.poster,
        description: item.description,
        releaseInfo: item.release_year?.toString() || item.year?.toString(),
      };
    })
    .filter((item) => item.id && (type === "movie" ? item.type === "movie" : item.type === "series"));

  return NextResponse.json({ metas });
};

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const manifestUrl = searchParams.get("manifestUrl");
  const type = searchParams.get("type");
  const id = searchParams.get("id");

  if (!manifestUrl || !type || !id) {
    return NextResponse.json({ error: "Missing required parameters" }, { status: 400 });
  }

  try {
    const skip = searchParams.get("skip");
    const extra = searchParams.get("extra"); // Support for other search params

    // Basic validation
    new URL(manifestUrl);

    const mediaHoardListResponse = await fetchMediaHoardListCatalog(manifestUrl, type, skip);
    if (mediaHoardListResponse) {
      return mediaHoardListResponse;
    }

    // Construct the catalog URL
    // Stremio convention: replace manifest.json with catalog/{type}/{id}.json
    // For pagination: catalog/{type}/{id}/skip={skip}.json
    let catalogPath = `catalog/${encodeURIComponent(type)}/${encodeURIComponent(id)}`;
    
    // Add extra params if any (like search=...). Stremio extras are path segments,
    // so encode the value as a path component instead of appending raw query text.
    if (extra) {
      const extraParams = new URLSearchParams(extra);
      const extraPath = Array.from(extraParams.entries())
        .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
        .join("&");
      if (extraPath) {
        catalogPath += `/${extraPath}`;
      }
    }

    if (skip && skip !== "0") {
      catalogPath += `/skip=${skip}`;
    }
    
    let response: Response | null = null;

    for (const candidate of buildCatalogUrlCandidates(manifestUrl, catalogPath)) {
      response = await fetch(candidate, {
        headers: {
          "Accept": "application/json",
        },
      });

      if (response.ok) {
        break;
      }
    }

    if (!response || !response.ok) {
      return NextResponse.json(
        { error: `Failed to fetch catalog: ${response?.statusText || "No response"}` },
        { status: response?.status || 502 }
      );
    }

    const data = await response.json();

    if (!data.metas || !Array.isArray(data.metas)) {
      return NextResponse.json(
        { error: "Invalid catalog format, missing 'metas' array" },
        { status: 400 }
      );
    }

    return NextResponse.json(data);
  } catch (error: unknown) {
    console.error("Error fetching catalog:", error);
    const message = error instanceof Error ? error.message : "Unknown error";
    return NextResponse.json(
      { error: "Failed to fetch catalog", details: message },
      { status: 500 }
    );
  }
}
