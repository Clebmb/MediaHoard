import { NextResponse } from "next/server";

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
    
    const catalogUrl = manifestUrl.replace("manifest.json", `${catalogPath}.json`);

    const response = await fetch(catalogUrl, {
      headers: {
        "Accept": "application/json",
      },
    });

    if (!response.ok) {
      return NextResponse.json(
        { error: `Failed to fetch catalog: ${response.statusText}` },
        { status: response.status }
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
