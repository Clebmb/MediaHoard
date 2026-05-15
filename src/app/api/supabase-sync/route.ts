import {
  createAuthSession,
  fetchAllRemoteStorage,
  isSyncKey,
  parseSupabaseConfig,
  parseSupabaseSession,
  readStorage,
  SUPABASE_CONFIG_KEY,
  SUPABASE_SESSION_KEY,
  type SupabaseConfig,
  type SupabaseSession,
  upsertRemoteStorageValue,
  writeStorage,
} from "@/lib/supabase-sync-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const publicSession = (session: SupabaseSession | null) => session
  ? { userId: session.userId, email: session.email || null, expiresAt: session.expiresAt || null }
  : null;

const publicConfig = (config: SupabaseConfig | null) => config
  ? { url: config.url, table: config.table, configured: true }
  : { url: "", table: "mediahoard_app_storage", configured: false };

const authRequest = async (
  config: SupabaseConfig,
  mode: "signup" | "login",
  email: string,
  password: string,
) => {
  const endpoint = mode === "signup" ? "/auth/v1/signup" : "/auth/v1/token?grant_type=password";
  const response = await fetch(`${config.url}${endpoint}`, {
    method: "POST",
    headers: {
      apikey: config.anonKey,
      "content-type": "application/json",
    },
    body: JSON.stringify({ email, password }),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(payload?.msg || payload?.error_description || payload?.message || "Supabase authentication failed.");
  }
  return createAuthSession(payload);
};

export async function GET() {
  const storage = await readStorage();
  const config = parseSupabaseConfig(storage);
  const session = parseSupabaseSession(storage);
  return Response.json({
    config: publicConfig(config),
    session: publicSession(session),
  });
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => null) as {
    action?: string;
    url?: string;
    anonKey?: string;
    table?: string;
    email?: string;
    password?: string;
  } | null;

  if (!body?.action) {
    return Response.json({ error: "Missing Supabase sync action." }, { status: 400 });
  }

  const storage = await readStorage();
  let config = parseSupabaseConfig(storage);
  let session = parseSupabaseSession(storage);

  try {
    if (body.action === "save-config") {
      if (!body.url || !body.anonKey) {
        return Response.json({ error: "Supabase URL and anon key are required." }, { status: 400 });
      }
      config = {
        url: body.url.replace(/\/+$/, ""),
        anonKey: body.anonKey,
        table: body.table || "mediahoard_app_storage",
      };
      storage[SUPABASE_CONFIG_KEY] = JSON.stringify(config);
      await writeStorage(storage);
      return Response.json({ config: publicConfig(config), session: publicSession(session) });
    }

    if (body.action === "logout") {
      delete storage[SUPABASE_SESSION_KEY];
      await writeStorage(storage);
      return Response.json({ config: publicConfig(config), session: null });
    }

    if (!config) {
      return Response.json({ error: "Configure Supabase before using sync." }, { status: 400 });
    }

    if (body.action === "signup" || body.action === "login") {
      if (!body.email || !body.password) {
        return Response.json({ error: "Email and password are required." }, { status: 400 });
      }
      session = await authRequest(config, body.action, body.email, body.password);
      storage[SUPABASE_SESSION_KEY] = JSON.stringify(session);
      await writeStorage(storage);
      return Response.json({ config: publicConfig(config), session: publicSession(session) });
    }

    if (!session) {
      return Response.json({ error: "Log in before syncing." }, { status: 400 });
    }

    if (body.action === "push-local") {
      const syncEntries = Object.entries(storage).filter(([key]) => isSyncKey(key));
      for (const [key, value] of syncEntries) {
        await upsertRemoteStorageValue(config, session, key, value);
      }
      return Response.json({ ok: true, pushed: syncEntries.length });
    }

    if (body.action === "pull-cloud") {
      const rows = await fetchAllRemoteStorage(config, session);
      for (const row of rows) {
        if (isSyncKey(row.key) && typeof row.value === "string") {
          storage[row.key] = row.value;
        }
      }
      await writeStorage(storage);
      return Response.json({ ok: true, pulled: rows.length });
    }

    return Response.json({ error: "Unknown Supabase sync action." }, { status: 400 });
  } catch (error) {
    return Response.json({
      error: error instanceof Error ? error.message : "Supabase sync failed.",
    }, { status: 500 });
  }
}
