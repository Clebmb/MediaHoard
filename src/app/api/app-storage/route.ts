import {
    deleteRemoteStorageValue,
    fetchRemoteStorageValue,
    isSyncKey,
    parseSupabaseConfig,
    parseSupabaseSession,
    readStorage,
    upsertRemoteStorageValue,
    writeStorage,
} from "@/lib/supabase-sync-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
    const { searchParams } = new URL(request.url);
    const key = searchParams.get("key");

    if (!key) {
        return Response.json({ error: "Missing storage key" }, { status: 400 });
    }

    const storage = await readStorage();
    const config = parseSupabaseConfig(storage);
    const session = parseSupabaseSession(storage);

    if (config && session && isSyncKey(key)) {
        const remoteValue = await fetchRemoteStorageValue(config, session, key).catch(() => null);
        if (remoteValue !== null) {
            storage[key] = remoteValue;
            await writeStorage(storage);
            return Response.json({ value: remoteValue, source: "supabase" });
        }
    }

    return Response.json({ value: storage[key] ?? null, source: "local" });
}

export async function POST(request: Request) {
    const body = await request.json().catch(() => null) as {
        key?: string;
        value?: string;
    } | null;

    if (!body?.key || typeof body.value !== "string") {
        return Response.json({ error: "Missing storage payload" }, { status: 400 });
    }

    const storage = await readStorage();
    storage[body.key] = body.value;
    await writeStorage(storage);

    const config = parseSupabaseConfig(storage);
    const session = parseSupabaseSession(storage);
    if (config && session) {
        await upsertRemoteStorageValue(config, session, body.key, body.value).catch((error) => {
            console.warn("[supabase-sync] failed to write remote storage", error);
        });
    }

    return Response.json({ ok: true });
}

export async function DELETE(request: Request) {
    const { searchParams } = new URL(request.url);
    const key = searchParams.get("key");

    if (!key) {
        return Response.json({ error: "Missing storage key" }, { status: 400 });
    }

    const storage = await readStorage();
    delete storage[key];
    await writeStorage(storage);

    const config = parseSupabaseConfig(storage);
    const session = parseSupabaseSession(storage);
    if (config && session) {
        await deleteRemoteStorageValue(config, session, key);
    }

    return Response.json({ ok: true });
}
